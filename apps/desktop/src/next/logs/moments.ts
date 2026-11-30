/* Named moments of a run. The marker itself is the shipped one, so the classic view shows the line. */
import { useSyncExternalStore } from "react";

export interface Moment {
  us: number;
  name: string;
  at: string;
  channelIds: string[];
  zoom: { startUs: number; endUs: number } | null;
}
export const MOMENTS_KEY = "helios.logs.moments.v1";
const LIMIT = 200;

type All = Record<string, Moment[]>;
let cache: All | null = null;
const subs = new Set<() => void>();

function valid(m: unknown): m is Moment {
  const x = m as Partial<Moment> | null;
  return !!x && typeof x === "object" && Number.isInteger(x.us) && typeof x.name === "string" && typeof x.at === "string" && Array.isArray(x.channelIds);
}

function read(): All {
  if (cache) return cache;
  cache = {};
  try {
    const raw = JSON.parse(localStorage.getItem(MOMENTS_KEY) ?? "null") as { version?: number; bySession?: Record<string, unknown> } | null;
    if (raw?.version === 1 && raw.bySession) for (const [id, list] of Object.entries(raw.bySession)) if (Array.isArray(list)) cache[id] = list.filter(valid);
  } catch { /* start empty */ }
  return cache;
}

function write(next: All) {
  cache = next;
  try {
    localStorage.setItem(MOMENTS_KEY, JSON.stringify({ version: 1, bySession: next }));
  } catch (e) {
    console.warn("Logs: could not save the moments", e);
  }
  for (const s of [...subs]) s();
}

const NONE: readonly Moment[] = [];
export const momentsOf = (id: string | null): readonly Moment[] => (id ? (read()[id] ?? NONE) : NONE);

export function putMoment(id: string, m: Moment): void {
  const list = momentsOf(id).filter((x) => Math.abs(x.us - m.us) >= 1);
  write({ ...read(), [id]: [...list, m].sort((a, b) => a.us - b.us).slice(-LIMIT) });
}

export function removeMoment(id: string, us: number): Moment | null {
  const gone = momentsOf(id).find((x) => Math.abs(x.us - us) < 1) ?? null;
  if (gone) write({ ...read(), [id]: momentsOf(id).filter((x) => x !== gone) });
  return gone;
}

export function useMoments(id: string | null): readonly Moment[] {
  return useSyncExternalStore((cb) => {
    subs.add(cb);
    return () => void subs.delete(cb);
  }, () => momentsOf(id), () => NONE);
}

/** Tests only. */
export function __resetMoments() {
  cache = null;
}
