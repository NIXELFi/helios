// The parts sheet's columns and cells: what a cell holds, what it copies as,
// and the update_item patch a typed or filled value makes. Pure, used by both looks.

import { itemCost, type Item } from "./api";
import { centsToInput, typedCents } from "./money";
import type { CellValue } from "./cellRange";
import type { PasteField } from "./paste";

/** Sheet columns, in order. `field` is what a pasted column maps to. */
export interface PartColumn { key: string; label: string; field: PasteField | null }
export const PART_COLUMNS: PartColumn[] = [
  { key: "title", label: "Item", field: "title" },
  { key: "quantity", label: "Qty", field: "quantity" },
  { key: "unit_price_cents", label: "Unit $", field: "unit_price" },
  { key: "tax_shipping_cents", label: "Tax/ship $", field: "tax_shipping" },
  { key: "total", label: "Total", field: "total" },
  { key: "vendor", label: "Vendor", field: "vendor" },
  { key: "funding_source", label: "Funding", field: "funding_source" },
  { key: "part_number", label: "Part #", field: "part_number" },
  { key: "product_url", label: "Link", field: "product_url" },
  { key: "status", label: "Status", field: null },
  { key: "priority", label: "Priority", field: "priority" },
  { key: "needed_by", label: "Needed by", field: "needed_by" },
  { key: "notes", label: "Notes", field: "notes" },
  { key: "justification", label: "Why", field: "justification" },
];
export const MONEY: ReadonlySet<string> = new Set(["unit_price_cents", "tax_shipping_cents"]);
/** Columns lined up on the right: numbers and money. */
export const NUMERIC: ReadonlySet<string> = new Set(["quantity", "unit_price_cents", "tax_shipping_cents", "total"]);

const raw = (i: Item, key: string): unknown => (i as unknown as Record<string, unknown>)[key];

/** What a cell holds, for the status bar's sum, average and count. */
export function cellValue(i: Item, key: string): CellValue {
  // an unpriced part shows a blank Total, so it isn't a $0.00 in the sum, count and average
  if (key === "total") return i.actual_total_cents === null && i.total_estimate_cents === null && (i.quantity === null || i.unit_price_cents === null)
    ? null : { money: itemCost(i) };
  if (MONEY.has(key)) { const v = i[key as "unit_price_cents" | "tax_shipping_cents"]; return v === null ? null : { money: v }; }
  if (key === "quantity") return i.quantity === null ? null : { number: Number(i.quantity) };
  return { text: String(raw(i, key) ?? "") };
}
/** The same cell as text, for copying a range (tab-separated, like Excel). */
export function cellText(i: Item, key: string): string {
  const v = cellValue(i, key);
  return !v ? "" : "money" in v ? centsToInput(v.money) : "number" in v ? String(v.number) : v.text.replace(/[\t\n]/g, " ");
}
/** What an edit field for the cell starts with. */
export function cellInput(i: Item, key: string): string {
  if (key === "quantity") return (i.quantity ?? "").toString();
  if (MONEY.has(key)) return centsToInput(i[key as "unit_price_cents" | "tax_shipping_cents"]);
  if (key === "needed_by") return i.needed_by ?? "";
  return String(raw(i, key) ?? "");
}
/** The update_item patch that copies one cell's value onto another part (the fill handle). null = can't be filled. */
export function fillPatch(from: Item, key: string): Record<string, unknown> | null {
  if (key === "status" || key === "total") return null;
  if (key === "quantity" || MONEY.has(key) || key === "priority" || key === "needed_by") return { [key]: raw(from, key) ?? null };
  return { [key]: String(raw(from, key) ?? "") };
}

/** A typed cell value -> the update_item patch for it. null = not a valid value. */
export function toPatch(key: string, text: string): Record<string, unknown> | null {
  if (key === "total" || MONEY.has(key)) {
    const field = key === "total" ? "total_estimate_cents" : key;
    if (text.trim() === "") return { [field]: null };   // a cleared cell clears the price
    const cents = typedCents(text);
    return cents === null ? null : { [field]: cents };   // a typo is refused, never saved as "no price"
  }
  if (key === "quantity") {
    if (text.trim() === "") return { quantity: null };
    const q = Number(text.replace(/,/g, ""));
    return Number.isFinite(q) ? { quantity: q } : null;
  }
  if (key === "priority") {
    const p = ({ high: "HIGH", medium: "Medium", low: "Low" } as Record<string, string>)[text.trim().toLowerCase()];
    return p ? { priority: p } : null;
  }
  if (key === "needed_by") return { needed_by: text.trim() || null };
  return { [key]: text };
}

/** The fields update_item works the estimate out from, unless the patch sets the estimate itself. */
export const PRICED: readonly string[] = ["quantity", "unit_price_cents", "tax_shipping_cents"];
export const movesTotal = (patch: Record<string, unknown>): boolean => !("total_estimate_cents" in patch) && PRICED.some((k) => k in patch);

/** Quantity x price and the tax, or null when one of the two is missing. */
function workedOut(i: Item): number | null {
  const q = i.quantity ?? null, u = i.unit_price_cents ?? null;
  return q === null || u === null ? null : Math.round(Number(q) * u) + (i.tax_shipping_cents ?? 0);
}
/**
 * The estimate update_item leaves behind after this patch, for when its answer got lost.
 * Without a price there is nothing to work it out from: a total that came from
 * the price goes with it, one that was typed or quoted by hand stays.
 */
export function totalBy(i: Item, patch: Record<string, unknown>): { total_estimate_cents?: number | null } {
  if (!movesTotal(patch)) return {};
  const old = i.total_estimate_cents ?? null, before = workedOut(i);
  return { total_estimate_cents: workedOut({ ...i, ...patch } as Item) ?? (before !== null && before === old ? null : old) };
}
/** The patch as it is sent. A total that goes with a cleared price is cleared in it: a server without 20261222000000 would keep it. */
export function withTotal(i: Item, patch: Record<string, unknown>): Record<string, unknown> {
  const t = totalBy(i, patch).total_estimate_cents;
  return t === null && (i.total_estimate_cents ?? null) !== null ? { ...patch, total_estimate_cents: null } : patch;
}

/** The values a patch is about to replace, as the patch that puts them back. The estimate moves with the price, so it goes back with it. */
export function patchBack(i: Item, patch: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = movesTotal(patch) ? { total_estimate_cents: i.total_estimate_cents ?? null } : {};
  for (const k of Object.keys(patch)) out[k] = raw(i, k) ?? (typeof patch[k] === "string" ? "" : null);
  return out;
}
