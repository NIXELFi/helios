// Orders: parts on the way, grouped by the vendor's order number. Pure, used by both looks.

import { ON_THE_WAY, STATUS_LABEL, itemCost, type Item, type Status } from "./api";

export interface Order {
  key: string;
  /** The vendor's order number, when there is one. */
  ref: string | null;
  vendor: string | null;
  items: Item[];
  total_cents: number;
  /** One status when every part has it, otherwise null (mixed). */
  status: Status | null;
}

export const orderKey = (i: Item): string => i.vendor_order_id || `(no order #) ${i.vendor ?? ""} ${i.code}`;

export function groupOrders(items: readonly Item[], statuses: ReadonlySet<Status> = ON_THE_WAY): Order[] {
  const groups = new Map<string, Item[]>();
  for (const i of items) if (statuses.has(i.status)) groups.set(orderKey(i), [...(groups.get(orderKey(i)) ?? []), i]);
  return [...groups.entries()].map(([key, xs]) => ({
    key, ref: xs[0]!.vendor_order_id || null, vendor: xs[0]!.vendor, items: xs, total_cents: xs.reduce((s, i) => s + itemCost(i), 0),
    status: xs.every((i) => i.status === xs[0]!.status) ? xs[0]!.status : null,
  }));
}

/** `Shipped`, or `2 ordered, 1 shipped` when the parts differ. */
export function orderStatusText(o: Order): string {
  if (o.status) return STATUS_LABEL[o.status];
  const n = new Map<Status, number>();
  for (const i of o.items) n.set(i.status, (n.get(i.status) ?? 0) + 1);
  return [...n].map(([s, c]) => `${c} ${STATUS_LABEL[s].toLowerCase()}`).join(", ");
}

/** The text that tells requesters an order shipped, to paste in a chat. */
export const shippedMessage = (items: readonly Item[], carrier: string, number: string, url: string, eta: string | null): string =>
  `Shipped: ${items.map((g) => `${g.code} ${g.title}`).join(", ")}. ${carrier || "Tracking"} ${number}${url ? ` ${url}` : ""}${eta ? ` (ETA ${eta})` : ""}`;

/** Parts as spreadsheet rows, with the header. */
export function partsAsRows(items: readonly Item[], money: (c: number | null) => string): string {
  return [["Item", "Qty", "Unit $", "Tax/ship $", "Vendor", "Funding", "Part #", "Link", "Needed by", "Notes"].join("\t")].concat(
    items.map((r) => [r.title, r.quantity ?? "", money(r.unit_price_cents), money(r.tax_shipping_cents), r.vendor ?? "",
      r.funding_source ?? "", r.part_number, r.product_url, r.needed_by ?? "", r.notes].map((v) => String(v).replace(/[\t\n]/g, " ")).join("\t"))).join("\n");
}
