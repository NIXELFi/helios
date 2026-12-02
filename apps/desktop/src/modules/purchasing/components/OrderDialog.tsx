import type { SupabaseClient } from "@helios/auth";
import type { Item } from "../lib/api";
import { fmtCents, parseCents } from "../lib/money";
import { MONEY_FIELDS, useOrderSplit } from "../lib/orderSplit";
import { Button } from "./ui";

const input = "rounded-md border border-helios-line bg-helios-strip px-2 py-1 text-sm";

/**
 * Spread one cart's shipping, tax and fees over the parts in it. Paste the
 * order confirmation (or the cart page) or drop its PDF, and the figures are
 * read off it; anything can be typed over. Two ways to save:
 *  - as estimates: each part's Tax/ship becomes its share (members, for their
 *    own parts still in planning; execs, any);
 *  - as the order (execs): marks the parts ordered with what each really cost.
 */
export function OrderDialog({ client, items, canOrder, canOverride = false, vendorNames, reload, flash, onClose }: {
  client: SupabaseClient; items: Item[]; canOrder: boolean; vendorNames: string[];
  /** The CFO: parts not yet approved can be marked ordered too (approved in person on the way). */
  canOverride?: boolean;
  reload: () => Promise<void>; flash: (msg: string, error?: boolean) => void; onClose: () => void;
}) {
  const {
    text, read, readPdf, note, f, setF, mode, setMode, asOrder, setAsOrder, payment, setPayment, paidBy, setPaidBy, busy,
    totals, sumPrices, mismatch, partOfCart, shares, save, allApproved, canMarkOrdered, waitingForApproval,
  } = useOrderSplit({ client, items, canOrder, canOverride, vendorNames, reload, say: flash, onClose });

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-6" role="dialog" aria-modal="true">
      <div className="flex max-h-[calc(100vh-3rem)] w-[min(1000px,94vw)] flex-col gap-3 overflow-auto rounded-xl border border-helios-line bg-helios-panel p-5 shadow-2xl">
        <div>
          <h2 className="text-base font-semibold">Split a cart's shipping and tax over {items.length} part{items.length === 1 ? "" : "s"}</h2>
          <p className="text-xs text-helios-dim">Each part gets a share in proportion to its price, so the shares add up to the cent.</p>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <div className="flex flex-col gap-2">
            <textarea className={`${input} h-40 font-mono text-xs`} value={text} onChange={(e) => read(e.target.value)}
              placeholder={"Paste the order confirmation email or the vendor's order page here (Ctrl+A, Ctrl+C on the page, then Ctrl+V here).\n\nOr drop the order PDF below."} />
            <label className="cursor-pointer rounded-md border border-dashed border-helios-line px-3 py-2 text-center text-sm text-helios-dim hover:bg-helios-strip"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => { e.preventDefault(); const file = e.dataTransfer.files[0]; if (file) void readPdf(file); }}>
              Drop the order PDF here, or click to pick it
              <input type="file" accept="application/pdf,.pdf" className="hidden" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void readPdf(file); }} />
            </label>
            {note && <p className="text-xs text-asu-gold">{note}</p>}
          </div>
          <div className="grid grid-cols-2 gap-2 self-start">
            <label className="flex flex-col gap-1 text-xs text-helios-dim">Order #<input className={input} value={f.orderId} onChange={(e) => setF({ ...f, orderId: e.target.value })} /></label>
            <label className="flex flex-col gap-1 text-xs text-helios-dim">Ordered on<input type="date" className={input} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></label>
            {MONEY_FIELDS.map(([k, label]) => (
              <label key={k} className="flex flex-col gap-1 text-xs text-helios-dim">{label}
                <input className={`${input} text-right ${f[k].trim() && parseCents(f[k]) === null ? "border-helios-danger" : ""}`} placeholder="$0.00"
                  value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>
            ))}
          </div>
        </div>

        {mismatch && (
          <div className="rounded-md border border-asu-gold/50 bg-asu-gold/10 p-2 text-xs">
            These parts add up to <b>{fmtCents(sumPrices)}</b> but the order's subtotal is <b>{fmtCents(totals.subtotal)}</b>.
            {!partOfCart ? <> That's more than the order: check these are the right parts. Prices may have changed since the estimate; {asOrder
              ? "the order total is spread over them by price." : "the shipping and tax are spread over them by price."}</>
            : asOrder ? (
              <div className="mt-1 flex flex-wrap gap-4">
                <label className="flex items-center gap-1"><input type="radio" checked={mode === "whole"} onChange={() => setMode("whole")} />These are everything in the order (prices changed): spread the whole total</label>
                <label className="flex items-center gap-1"><input type="radio" checked={mode === "share"} onChange={() => setMode("share")} />The order had other things too: give these parts only their share</label>
              </div>
            ) : <> Each part keeps its price and gets its fraction of the shipping and tax (its price over the order's subtotal).</>}
          </div>
        )}

        <div className="overflow-auto rounded-md border border-helios-line">
          <table className="w-full text-xs">
            <thead className="bg-helios-strip text-[11px] uppercase tracking-wider text-helios-dim">
              <tr><th className="p-1.5 text-left">Part</th><th className="p-1.5 text-right">Price</th><th className="p-1.5 text-right">Its tax/ship</th><th className="p-1.5 text-right">{asOrder ? "Cost" : "New estimate"}</th></tr>
            </thead>
            <tbody>
              {shares.map((s) => {
                const i = items.find((x) => x.id === s.id)!;
                return (
                  <tr key={s.id} className="border-t border-helios-line">
                    <td className="p-1.5"><span className="font-mono text-helios-dim">{i.code}</span> {i.title}</td>
                    <td className="p-1.5 text-right tabular-nums">{fmtCents(s.price)}</td>
                    <td className="p-1.5 text-right tabular-nums">{fmtCents(s.extra)}</td>
                    <td className="p-1.5 text-right font-semibold tabular-nums">{fmtCents(s.total)}</td>
                  </tr>
                );
              })}
              <tr className="border-t border-helios-line text-helios-dim">
                <td className="p-1.5 text-right">Together</td>
                <td className="p-1.5 text-right tabular-nums">{fmtCents(shares.reduce((t, s) => t + s.price, 0))}</td>
                <td className="p-1.5 text-right tabular-nums">{fmtCents(shares.reduce((t, s) => t + s.extra, 0))}</td>
                <td className="p-1.5 text-right font-semibold tabular-nums text-helios-text">{fmtCents(shares.reduce((t, s) => t + s.total, 0))}</td>
              </tr>
            </tbody>
          </table>
        </div>

        {canOrder && (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <label className="flex items-center gap-1"><input type="radio" checked={!asOrder} onChange={() => setAsOrder(false)} />Save as estimates (not bought yet)</label>
            <label className={`flex items-center gap-1 ${canMarkOrdered ? "" : "opacity-50"}`} title={canMarkOrdered ? "" : "Only approved parts can be marked ordered"}>
              <input type="radio" checked={asOrder} disabled={!canMarkOrdered} onChange={() => setAsOrder(true)} />This is the order: mark them ordered with these costs{!allApproved && canOverride ? " (approves the rest in person)" : ""}
            </label>
            {asOrder && <>
              <input className={`${input} w-36`} placeholder="Paid with" value={payment} onChange={(e) => setPayment(e.target.value)} />
              <input className={`${input} w-48`} placeholder="Member who paid (if any)" value={paidBy} onChange={(e) => setPaidBy(e.target.value)} />
            </>}
          </div>
        )}
        {!asOrder && waitingForApproval > 0 && (
          <p className="text-xs text-helios-dim">{waitingForApproval} of these {waitingForApproval === 1 ? "is" : "are"} waiting for approval. A new cost restarts {waitingForApproval === 1 ? "its" : "their"} approvals, so execs approve the real price.</p>
        )}

        <div className="flex justify-end gap-2">
          <Button kind="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={() => void save()} disabled={busy}>{busy ? "Saving..." : asOrder ? "Mark ordered" : "Save estimates"}</Button>
        </div>
      </div>
    </div>
  );
}

export { partPrice } from "../lib/orderSplit";
