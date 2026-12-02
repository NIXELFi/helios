import { readStored, writeStored } from "../kit";

/** Things opened from Search, newest first. A key is `source:id`. */
const KEY = "helios.next.search.recent";
export interface Recent { key: string; title: string; fact?: string; kind: string }
export function readRecent(): Recent[] {
  const v = readStored<unknown>(KEY, []);
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is Recent => !!x && typeof x === "object" && typeof (x as Recent).key === "string" && typeof (x as Recent).title === "string").slice(0, 12);
}
export function pushRecent(r: Recent): void {
  writeStored(KEY, [r, ...readRecent().filter((x) => x.key !== r.key)].slice(0, 12));
}
