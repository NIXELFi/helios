import { useSyncExternalStore } from "react";
import type { Status } from "../../modules/purchasing/lib/api";
import type { NewRow } from "../../modules/purchasing/lib/paste";

/** The one line, sheet or dialog that is open. Acting on parts by id: one or several. */
export type Line =
  | { kind: "send" | "takeback" | "cancel" | "have" | "alone" | "tracking" | "move" | "delete" | "undoOrder" | "put"; ids: string[]; to?: Status }
  | { kind: "payback"; id: number };

export interface Ui {
  line: Line | null;
  /** Record an order, or spread a cart's shipping and tax, over these parts. */
  order: { ids: string[]; asOrder: boolean } | null;
  /** Rows to check before they become parts. */
  paste: { matrix: string[][]; fields: (string | null)[]; car: string | null; team: string | null; source: string } | null;
  /** The part whose fields are open in the details. */
  edit: string | null;
  /** An undo that drops votes: said first, in a line of its own. */
  back: { rows: string[]; drops: { title: string; votes: number }[]; left: string; run: () => void } | null;
  /** A new request that starts with these fields. */
  seed: Partial<NewRow> & { project?: string; subteam?: string } | null;
}
const EMPTY: Ui = { line: null, order: null, paste: null, edit: null, back: null, seed: null };
let state = EMPTY;
const subs = new Set<() => void>();
export function setUi(p: Partial<Ui>): void {
  state = { ...state, ...p };
  for (const s of subs) s();
}
export const closeUi = (): void => setUi(EMPTY);
const sub = (cb: () => void) => {
  subs.add(cb);
  return () => void subs.delete(cb);
};
export const useUi = (): Ui => useSyncExternalStore(sub, () => state, () => state);
export const openLine = (line: Line): void => setUi({ line });
