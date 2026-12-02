import { hash } from "./cx";
import { readStored, writeStored } from "./store";

/** Muted fills with white initials at 5.4 to 1 or better. Not a status color. */
export const FACE_FILLS = [
  "#8A4B3C", "#3F6A8C", "#3E7358", "#735A97", "#8A6420",
  "#2F747C", "#8B4770", "#5E6F36", "#505C93", "#7A5360",
] as const;

export function initials(name: string): string {
  const words = name.trim().split(/[\s]+/).filter(Boolean);
  const first = words[0] ?? "";
  const last = words.length > 1 ? words[words.length - 1]! : "";
  return ((first[0] ?? "?") + (last[0] ?? "")).toUpperCase();
}

export const firstName = (name: string): string => name.trim().split(/\s+/)[0] ?? name;

const KEPT = "helios.next.faces";
/** What this computer gave people last time, so the first paint already has it. */
function keptFaces(): Map<string, number> {
  const raw = readStored<unknown>(KEPT, null);
  if (!raw || typeof raw !== "object") return new Map();
  return new Map(Object.entries(raw as Record<string, unknown>).filter((e): e is [string, number] => typeof e[1] === "number" && e[1] >= 0 && e[1] < FACE_FILLS.length));
}
let assigned = keptFaces();
/** Before the first answer nobody has a color: a guess would be somebody else's. */
let known = assigned.size > 0;
const NEUTRAL = "#6E6660";
let version = 0;
const subs = new Set<() => void>();
/** Faces drawn before the directory came follow it when it does. */
export function subscribeFaces(cb: () => void): () => void {
  subs.add(cb);
  return () => void subs.delete(cb);
}
export const facesVersion = (): number => version;

/**
 * Tell the kit who sits together so neighbours never share a fill. A person who
 * has one keeps it, whatever screen asks and in whatever order: a color that
 * changes is not a person. New names are placed in alphabetical order: nobody's
 * fill in their subteams, then the fill the fewest people have, then the first one
 * from their own hash on. The whole directory is placed in one pass, so the same
 * people give the same answer on every computer and no screen gives a second one.
 * No names at all forgets them.
 */
export function assignFaces(teams: readonly (readonly string[])[]): void {
  const any = teams.some((t) => t.length);
  const wasKnown = known;
  known = any;
  const next = new Map(any ? assigned : []);
  // The list of everybody is not people who sit together.
  const small = teams.filter((t) => t.length <= FACE_FILLS.length * 2);
  const N = FACE_FILLS.length;
  for (const n of [...new Set(teams.flat())].sort()) {
    if (next.has(n)) continue;
    const beside = new Set<number>();
    for (const t of small) if (t.includes(n)) for (const o of t) if (next.has(o)) beside.add(next.get(o)!);
    const count = new Array<number>(N).fill(0);
    for (const i of next.values()) count[i]!++;
    const from = hash(n) % N;
    let best = from;
    let cost = Infinity;
    for (let k = 0; k < N; k++) {
      const i = (from + k) % N;
      const c = (beside.has(i) ? 1000 : 0) + count[i]!;
      if (c < cost) {
        cost = c;
        best = i;
      }
    }
    next.set(n, best);
  }
  if (wasKnown === known && next.size === assigned.size && [...next].every(([n, i]) => assigned.get(n) === i)) return;
  put(next);
}
function put(next: Map<string, number>): void {
  assigned = next;
  writeStored(KEPT, Object.fromEntries(next));
  version++;
  for (const s of subs) s();
}

/** Somebody the directory does not have keeps the fill of their own name. */
export const faceFill = (name: string): string => (assigned.has(name) ? FACE_FILLS[assigned.get(name)!]! : known ? FACE_FILLS[hash(name) % FACE_FILLS.length]! : NEUTRAL);
