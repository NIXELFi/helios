import type { MenuItem } from "../kit";
import { STATUS_LABEL, type Item, type Status } from "../../modules/purchasing/lib/api";
import { canEditPart, canRequestItem, statusOptions, whyNotDelete, whyNotEdit } from "../../modules/purchasing/lib/partRules";
import { centsToInput } from "../../modules/purchasing/lib/money";
import { partsAsRows } from "../../modules/purchasing/lib/orders";
import { openExternal } from "../../modules/purchasing/finance/api";
import { linkHref } from "../../modules/purchasing/lib/links";
import { setStatus } from "../../modules/purchasing/lib/api";
import { act, say } from "./act";
import type { AgoraServices } from "./services";
import { openLine, setUi } from "./ui";
import { needsLine } from "./model/reach";
import { undoStatusNow } from "./undo";

export const plural1 = (xs: readonly Item[]): string => (xs.length === 1 ? xs[0]!.title : `${xs.length} parts`);

export { needsLine };

export async function putStatus(a: AgoraServices, xs: readonly Item[], to: Status): Promise<void> {
  if (needsLine(a, xs, to)) {
    openLine({ kind: to === "READY" ? "send" : to === "CANCELLED" ? "cancel" : "put", ids: xs.map((i) => i.id), to });
    return;
  }
  const back = undoStatus(a, xs, to);
  await act(xs.map((i) => i.id), () => setStatus(a.client, xs.map((i) => i.id), to), {
    done: `${plural1(xs)}: ${STATUS_LABEL[to].toLowerCase()}.`,
    undo: back ? { label: "Undo", run: () => void undoStatusNow(a, xs, to, back) } : undefined,
  });
}

/**
 * The status an Undo puts back, or null when there is none: they differed, the
 * server would refuse it, or putting it back would itself tell somebody.
 */
export function undoStatus(a: Pick<AgoraServices, "caps">, xs: readonly Item[], to: Status): Status | null {
  const from = xs[0]?.status;
  if (!from || xs.some((i) => i.status !== from)) return null;
  const moved = xs.map((i) => ({ ...i, status: to }));
  if (moved.some((i) => !statusOptions(a.caps, i).includes(from)) || needsLine(a, moved, from)) return null;
  return from;
}

/** The statuses every one of these parts may take, and why the rest of the menu is short. */
export function commonStatuses(a: AgoraServices, xs: readonly Item[]): Status[] {
  if (!xs.length) return [];
  const sets = xs.map((i) => new Set(statusOptions(a.caps, i).filter((s) => s !== i.status)));
  return [...sets[0]!].filter((s) => sets.every((x) => x.has(s)));
}

export async function copyText(text: string, what: string): Promise<void> {
  try { await navigator.clipboard.writeText(text); say(what); }
  catch { say("The clipboard is not available.", "error"); }
}

const why = (xs: readonly Item[], f: (i: Item) => string | null): string | null => {
  for (const i of xs) { const w = f(i); if (w) return xs.length > 1 ? `${i.code}: ${w.charAt(0).toLowerCase()}${w.slice(1)}` : w; }
  return null;
};

/** Every verb for one or several parts. A verb the server would refuse is dimmed with its reason. */
export function partMenu(a: AgoraServices, xs: readonly Item[], go: { showInAll?: (i: Item) => void; openTxn?: (id: number) => void }): MenuItem[] {
  if (!xs.length) return [];
  const one = xs.length === 1 ? xs[0]! : null;
  const ids = xs.map((i) => i.id);
  const off = a.off;
  const statuses = commonStatuses(a, xs);
  const href = one ? linkHref(one.product_url) : null;
  const has = (s: Status) => xs.every((i) => i.status === s);
  const orderable = why(xs, (i) => (i.status === "APPROVED" || a.can.override ? null : i.vendor_order_id || ["ORDERED", "BACKORDERED", "SHIPPED", "DELIVERED"].includes(i.status) ? null : "It is not approved yet"));
  const ordered = why(xs, (i) => (["ORDERED", "BACKORDERED", "SHIPPED", "DELIVERED"].includes(i.status) ? (i.finance_txn_id != null ? "It is matched to a charge" : null) : "It is not ordered"));
  return [
    one && { label: "Edit", run: () => setUi({ edit: one.id }), why: off ?? whyNotEdit(a.caps, one) },
    one && { label: "Copy to a new request", run: () => copyToNew(a, one) },
    !!href && { label: "Open product page", run: () => openExternal(href) },
    "-",
    xs.every((i) => i.status === "PLANNED") && { label: "Send for approval...", run: () => openLine({ kind: "send", ids }), why: off ?? why(xs, (i) => (canRequestItem(a.caps, i) || a.can.approve ? null : "It belongs to another subteam")) },
    has("READY") && { label: "Take it back...", run: () => openLine({ kind: "takeback", ids }), why: off ?? why(xs, (i) => (statusOptions(a.caps, i).includes("PLANNED") ? null : "It belongs to another subteam")) },
    xs.every((i) => statusOptions(a.caps, i).includes("RECEIVED") && i.status !== "RECEIVED") && { label: xs.length > 1 ? "All received" : "I have it", run: () => void putStatus(a, xs, "RECEIVED"), why: off },
    statuses.length > 0 && { label: "Set status", items: statuses.map((s) => ({ label: STATUS_LABEL[s] + (needsLine(a, xs, s) ? "..." : ""), run: () => void putStatus(a, xs, s), why: off })) },
    "-",
    a.can.order && { label: "Record order...", run: () => setUi({ order: { ids, asOrder: true } }), why: off ?? orderable },
    a.can.order && { label: "Add tracking...", run: () => openLine({ kind: "tracking", ids }), why: off ?? why(xs, (i) => (["APPROVED", "ORDERED", "BACKORDERED", "SHIPPED", "DELIVERED"].includes(i.status) || a.can.override ? null : "It is not approved yet")) },
    { label: "Spread shipping and tax...", run: () => setUi({ order: { ids, asOrder: false } }), why: off ?? why(xs, (i) => whyNotEdit(a.caps, i)) },
    a.can.order && !ordered && { label: "Undo the order...", run: () => openLine({ kind: "undoOrder", ids }), why: off },
    "-",
    { label: "Copy as spreadsheet rows", run: () => void copyText(partsAsRows(xs, centsToInput), `Copied ${xs.length === 1 ? "1 row" : `${xs.length} rows`}.`) },
    one && { label: "Copy request number", run: () => void copyText(one.code, `Copied ${one.code}.`) },
    one && go.showInAll && { label: "Show in All parts", run: () => go.showInAll!(one) },
    one && one.finance_txn_id != null && go.openTxn && a.can.books && { label: "Show its ledger line", run: () => go.openTxn!(one.finance_txn_id!) },
    "-",
    a.can.override && { label: "Move to another subteam...", run: () => openLine({ kind: "move", ids }), why: off },
    statuses.includes("CANCELLED") && { label: "Cancel...", run: () => openLine({ kind: "cancel", ids }), why: off },
    (a.can.approve || a.can.override) && { label: "Delete...", run: () => openLine({ kind: "delete", ids }), why: off ?? why(xs, (i) => whyNotDelete(a.caps, i)) },
  ];
}

export function copyToNew(_a: AgoraServices, i: Item): void {
  setUi({
    edit: null, line: null,
    seed: {
      title: i.title, quantity: i.quantity ?? undefined, unit_price_cents: i.unit_price_cents ?? undefined, tax_shipping_cents: i.tax_shipping_cents ?? undefined,
      vendor: i.vendor ?? undefined, part_number: i.part_number || undefined, product_url: i.product_url || undefined, priority: i.priority, notes: i.notes || undefined,
      justification: i.justification || undefined, funding_source: i.funding_source || undefined,
      project: i.item_allocations[0]?.project_id, subteam: i.item_allocations[0]?.subteam_id,
    },
  });
}
export { canEditPart };
