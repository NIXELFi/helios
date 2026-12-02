// Pasting a block of cells over rows that exist (Excel style: right and down
// from the cell), and adding the rest as new parts. Pure: the plan says what
// will land and what will not before anything is sent.

import { updateItem, type Item } from "./api";
import type { SupabaseClient } from "@helios/auth";
import { toPatch, type PartColumn } from "./partCells";
import type { NewRow } from "./paste";

export interface PastePatch { item: Item; patch: Record<string, unknown> }
export interface PasteMiss { item: Item | null; column: string; value: string; why: string }
export interface PastePlan {
  patches: PastePatch[];
  /** Values and rows that will not land, each with its reason. */
  misses: PasteMiss[];
  /** Rows past the end of the sheet: new parts. */
  leftover: string[][];
}

/**
 * `cols` are the columns on screen, in order (a hidden one takes no value), and
 * `startKey` is the one pasted into.
 */
export function planPaste(matrix: string[][], startKey: string, cols: readonly PartColumn[], rows: readonly Item[], startRow: number, whyNot: (i: Item) => string | null): PastePlan {
  const plan: PastePlan = { patches: [], misses: [], leftover: [] };
  const first = cols.findIndex((c) => c.key === startKey);
  matrix.forEach((values, n) => {
    const item = rows[startRow + n];
    if (!item) { plan.leftover.push(values); return; }
    const why = whyNot(item);
    if (why) { plan.misses.push({ item, column: "", value: "", why }); return; }
    const patch: Record<string, unknown> = {};
    values.forEach((v, k) => {
      const col = cols[first + k];
      if (!col) { if (v.trim()) plan.misses.push({ item, column: "", value: v, why: "Past the last column" }); return; }
      if (col.key === "status") { if (v.trim()) plan.misses.push({ item, column: col.label, value: v, why: "Status is not pasted" }); return; }
      // the total shown is what was charged; an estimate under it would be a lie
      if (col.key === "total" && item.actual_total_cents !== null) { if (v.trim()) plan.misses.push({ item, column: col.label, value: v, why: "Already charged" }); return; }
      const p = toPatch(col.key, v);
      if (p) Object.assign(patch, p);
      else plan.misses.push({ item, column: col.label, value: v, why: `Not a valid ${col.label.toLowerCase()}` });
    });
    if (Object.keys(patch).length) plan.patches.push({ item, patch });
  });
  return plan;
}

/** One by one, stopping at the first refusal. Says how many landed. */
export async function sendPatches(client: SupabaseClient, patches: readonly { item: { id: string; code: string }; patch: Record<string, unknown> }[]): Promise<{ done: number; error: string | null }> {
  let done = 0;
  for (const { item, patch } of patches) {
    try { await updateItem(client, item.id, patch); done++; }
    catch (e) { return { done, error: `${item.code}: ${e instanceof Error ? e.message : String(e)}` }; }
  }
  return { done, error: null };
}

/** New rows in the order they are sent: one call per status, so each call is one thing to tick off. */
export function groupNewRows(rows: readonly NewRow[], ready: boolean): [status: string, rows: NewRow[]][] {
  const groups = new Map<string, NewRow[]>();
  for (const r of rows) {
    const s = r.status ?? (ready ? "READY" : "PLANNED");
    groups.set(s, [...(groups.get(s) ?? []), r]);
  }
  return [...groups];
}
