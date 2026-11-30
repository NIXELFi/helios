import { PART_COLUMNS, cellText, type PartColumn } from "../../../modules/purchasing/lib/partCells";
import type { Item } from "../../../modules/purchasing/lib/api";

/** What the grid is never without: which part, where it stands, what it costs. */
const ALWAYS: ReadonlySet<string> = new Set(["title", "status", "quantity", "unit_price_cents", "total"]);

/** Columns that say nothing about these rows: empty in all, or the same in all. */
export function saysNothing(items: readonly Item[]): string[] {
  if (items.length < 3) return [];
  return PART_COLUMNS.filter((c) => {
    if (ALWAYS.has(c.key)) return false;
    const first = cellText(items[0]!, c.key);
    return items.every((i) => cellText(i, c.key) === first);
  }).map((c) => c.key);
}

/**
 * On screen Status stands next to the item. The sheet's own order is what a block
 * from somewhere else is pasted in, so it does not change with what is drawn.
 */
export function drawnColumns(hidden: readonly string[]): PartColumn[] {
  const on = PART_COLUMNS.filter((c) => c.key === "title" || !hidden.includes(c.key));
  const status = on.find((c) => c.key === "status");
  return status ? on.flatMap((c) => (c.key === "status" ? [] : c.key === "title" ? [c, status] : [c])) : on;
}
export const sheetColumns = (hidden: readonly string[]): PartColumn[] => PART_COLUMNS.filter((c) => c.key === "title" || !hidden.includes(c.key));
