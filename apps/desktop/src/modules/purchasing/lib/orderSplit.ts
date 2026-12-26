import { useMemo, useState } from "react";
import type { SupabaseClient } from "@helios/auth";
import { APPROVED_OR_LATER, recordOrderLines, updateItem, type Item } from "./api";
import { centsToInput, typedCents } from "./money";
import { extrasOf, orderTotal, parseOrderText, splitOrder, type OrderTotals } from "./orderText";
import { pdfWords, rows } from "../finance/statementPdf";
import { today } from "./dates";

export const MONEY_FIELDS = [
  ["subtotal", "Subtotal"], ["shipping", "Shipping"], ["tax", "Tax"], ["fees", "Fees / tariffs"], ["discount", "Discount"], ["total", "Order total"],
] as const;
export type MoneyField = (typeof MONEY_FIELDS)[number][0];

/** A part's price before shipping and tax: qty x unit, else the estimate without its tax/shipping. */
export function partPrice(i: Item): number {
  if (i.quantity !== null && i.unit_price_cents !== null) return Math.round(i.quantity * i.unit_price_cents);
  if (i.total_estimate_cents !== null) return i.total_estimate_cents - (i.tax_shipping_cents ?? 0);
  return i.actual_total_cents ?? 0;
}

/**
 * One cart's shipping, tax and fees spread over the parts in it: the figures
 * read off a pasted confirmation or its PDF, each part's share, and the save
 * (as estimates, or as the order). `say` gets results and problems.
 */
export function useOrderSplit({ client, items, canOrder, canOverride = false, vendorNames, reload, say, onClose }: {
  client: SupabaseClient; items: Item[]; canOrder: boolean; canOverride?: boolean; vendorNames: string[];
  reload: () => Promise<void>; say: (msg: string, error?: boolean) => void; onClose: () => void;
}) {
  const allApproved = items.every((i) => APPROVED_OR_LATER.has(i.status));
  const canMarkOrdered = allApproved || canOverride;
  const [text, setText] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [f, setF] = useState<Record<MoneyField, string> & { orderId: string; date: string }>(() => ({
    subtotal: centsToInput(items.reduce((s, i) => s + partPrice(i), 0)), shipping: "", tax: "", fees: "", discount: "", total: "",
    orderId: items.find((i) => i.vendor_order_id)?.vendor_order_id ?? "",
    // an order already placed keeps its date (charges are matched to parts by it); blank keeps each part's own
    date: items.some((i) => i.ordered_at) ? (new Set(items.map((i) => i.ordered_at)).size === 1 ? items[0]!.ordered_at! : "") : today(),
  }));
  const [mode, setMode] = useState<"whole" | "share">("whole");
  const [asOrder, setAsOrder] = useState(canOrder && allApproved);
  const [payment, setPayment] = useState(items.find((i) => i.payment_method)?.payment_method || "SAE card");
  const [paidBy, setPaidBy] = useState("");
  const [busy, setBusy] = useState(false);

  function read(t: string) {
    setText(t);
    const o = parseOrderText(t, vendorNames);
    setF((x) => ({
      ...x,
      orderId: o.orderId ?? x.orderId, date: o.date ?? x.date,
      ...Object.fromEntries(MONEY_FIELDS.map(([k]) => [k, o[k] !== null ? centsToInput(o[k]) : (k === "subtotal" ? x.subtotal : "")])),
    }));
    // a cart with more in it than these parts: give them their fraction, not the whole total
    const sum = items.reduce((s, i) => s + partPrice(i), 0);
    if (o.subtotal !== null && o.subtotal > sum + items.length) setMode("share");
    const got = MONEY_FIELDS.filter(([k]) => o[k] !== null).map(([, l]) => l.toLowerCase());
    setNote(got.length ? `Read ${got.join(", ")}${o.orderId ? `, order ${o.orderId}` : ""}. Check them against the order.` : "Couldn't find any totals in that. Type them in below.");
  }
  async function readPdf(file: File) {
    try {
      const pages = await pdfWords(await file.arrayBuffer());
      const t = pages.map((p) => rows(p).map((r) => r.map((w) => w.text).join(" ")).join("\n")).join("\n");
      if (!t.trim()) {
        setNote("That PDF is a picture of the page, with no text in it to read. Open the order in your browser or email, press Ctrl+A then Ctrl+C, and paste it here. Or type the numbers in.");
        return;
      }
      read(t);
    } catch (e) { setNote(`Couldn't read that PDF: ${e instanceof Error ? e.message : String(e)}`); }
  }

  const totals: OrderTotals = useMemo(() => {
    const c = (k: MoneyField) => (f[k].trim() ? typedCents(f[k]) : null);
    return { orderId: f.orderId || null, date: f.date || null, vendor: null, subtotal: c("subtotal"), shipping: c("shipping"),
      tax: c("tax"), fees: c("fees"), discount: c("discount") === null ? null : -Math.abs(c("discount")!), total: c("total") };
  }, [f]);
  const parts = items.map((i) => ({ id: i.id, price: partPrice(i) }));
  const sumPrices = parts.reduce((s, p) => s + p.price, 0);
  const mismatch = totals.subtotal !== null && Math.abs(totals.subtotal - sumPrices) > items.length;
  // only a cart with more in it than these parts can give them "their fraction"
  const partOfCart = mismatch && sumPrices < totals.subtotal!;
  // estimates keep each part's price and add its share of the extras (all of
  // them, unless the cart clearly had other things in it too)
  const shares = asOrder ? splitOrder(parts, totals, partOfCart ? mode : "whole")
    : splitOrder(parts, { ...totals, total: null, subtotal: partOfCart ? totals.subtotal : null }, partOfCart ? "share" : "whole");
  const bad = MONEY_FIELDS.find(([k]) => f[k].trim() && typedCents(f[k]) === null);

  async function save() {
    if (bad) { say(`"${f[bad[0]]}" isn't an amount.`, true); return; }
    if (!extrasOf(totals) && !asOrder) { say("Enter the shipping, tax or fees to spread.", true); return; }
    setBusy(true);
    try {
      if (asOrder) {
        if (!f.orderId.trim()) throw new Error("Enter the vendor's order number.");
        await recordOrderLines(client, shares.map((s) => ({ id: s.id, actual_total_cents: s.total, tax_shipping_cents: s.extra })),
          f.orderId.trim(), payment, f.date || null, mode === "whole" ? orderTotal(totals) : null, paidBy);
        say(`${items.length} part${items.length === 1 ? "" : "s"} marked ordered, each with its share of the order.`);
      } else {
        // one save per part: if one fails, say which saved, so it's clear what to redo
        const failed: string[] = [];
        let saved = 0;
        for (const s of shares) {
          try { await updateItem(client, s.id, { tax_shipping_cents: s.extra, total_estimate_cents: s.total }); saved++; }
          catch (e) { failed.push(`${items.find((i) => i.id === s.id)?.code}: ${e instanceof Error ? e.message : String(e)}`); }
        }
        if (failed.length) {
          await reload();
          throw new Error(`Saved ${saved} of ${shares.length}. Not saved: ${failed.join("; ")}`);
        }
        say(`Tax and shipping spread over ${items.length} part${items.length === 1 ? "" : "s"}.`);
      }
      await reload();
      onClose();
    } catch (e) { say(e instanceof Error ? e.message : String(e), true); setBusy(false); }
  }

  const waitingForApproval = items.filter((i) => i.status === "READY").length;
  return {
    text, read, readPdf, note, f, setF, mode, setMode, asOrder, setAsOrder, payment, setPayment, paidBy, setPaidBy, busy,
    totals, sumPrices, mismatch, partOfCart, shares, bad, save, allApproved, canMarkOrdered, waitingForApproval,
  };
}
