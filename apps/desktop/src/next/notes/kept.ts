import { readStored, writeStored } from "../kit/store";
import type { NoteSearch } from "./Side";

/** Kept per notes folder: another folder has other folders and other words. */
const OPEN_KEY = "helios.next.notes.open";
const SEARCH_KEY = "helios.next.notes.search";
type ByRoot<T> = Record<string, T>;

const EMPTY: NoteSearch = { text: "", facets: { car: "", subteam: "", type: "" }, phrase: false };
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** A stored search mended into today's shape; anything else is no search. */
export function searchOf(raw: unknown): NoteSearch {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const f = (r.facets && typeof r.facets === "object" ? r.facets : {}) as Record<string, unknown>;
  return { text: str(r.text), facets: { car: str(f.car), subteam: str(f.subteam), type: str(f.type) }, phrase: r.phrase === true };
}

export function readSearch(root: string | null): NoteSearch {
  return root ? searchOf(readStored<ByRoot<unknown>>(SEARCH_KEY, {})[root]) : EMPTY;
}
export function writeSearch(root: string | null, s: NoteSearch): void {
  if (!root) return;
  writeStored(SEARCH_KEY, { ...readStored<ByRoot<unknown>>(SEARCH_KEY, {}), [root]: s });
}

export function readOpen(root: string | null): Set<string> {
  const v = root ? readStored<ByRoot<unknown>>(OPEN_KEY, {})[root] : null;
  return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
}
export function writeOpen(root: string | null, open: ReadonlySet<string>): void {
  if (!root) return;
  writeStored(OPEN_KEY, { ...readStored<ByRoot<unknown>>(OPEN_KEY, {}), [root]: [...open].slice(0, 500) });
}
