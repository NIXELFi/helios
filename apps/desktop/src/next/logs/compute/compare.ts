/* Two laps against each other. Every number here adds up to the gap in the toolbar. */
import { metersAt, usAtMeters, type Subject } from "./lap";

export interface Compare {
  main: Subject;
  ref: Subject;
  /** Main lap time minus reference lap time, s. Negative is faster. */
  gap: number;
  /** Their lengths agree well enough to compare corner by corner. */
  fair: boolean;
  /** Reference length over main length. */
  scale: number;
  /** Where the reference was at the same point of the lap. */
  refUsAt: (m: number) => number;
  /** Gap so far at a point of the lap. */
  deltaAt: (m: number) => number;
}

/** Beyond this the two distances are not the same lap. */
export const FAIR = 0.02;

const cache = new WeakMap<Subject, WeakMap<Subject, Compare | null>>();

export function compareLaps(main: Subject, ref: Subject): Compare | null {
  let m = cache.get(main);
  if (!m) cache.set(main, (m = new WeakMap()));
  const hit = m.get(ref);
  if (hit !== undefined) return hit;
  const c = make(main, ref);
  m.set(ref, c);
  return c;
}

function make(main: Subject, ref: Subject): Compare | null {
  if (!main.lap || !ref.lap) return null;
  const gap = (main.endUs - main.startUs - (ref.endUs - ref.startUs)) / 1e6;
  if (!main.dist || !ref.dist) return null;
  const k = ref.len / main.len;
  const refUsAt = (x: number) => (x >= main.len ? ref.endUs : usAtMeters(ref, x * k));
  return {
    main, ref, gap,
    scale: k,
    fair: Math.abs(k - 1) <= FAIR,
    refUsAt,
    deltaAt: (x) => (x >= main.len ? gap : (usAtMeters(main, x) - main.startUs - (refUsAt(x) - ref.startUs)) / 1e6),
  };
}

/** `Distances differ by 3 percent` */
export const differWords = (c: Compare): string | null => (c.fair ? null : `Distances differ by ${Math.max(1, Math.round(Math.abs(c.scale - 1) * 100))} percent`);

/** Equal parts of the lap, or the edges somebody set, as fractions. */
export const evenEdges = (n: number): number[] => Array.from({ length: n + 1 }, (_, i) => i / n);

/** Seconds in each sector. They sum to the lap. */
export function sectorTimes(s: Subject, edges: readonly number[]): number[] | null {
  if (!s.lap || !s.dist) return null;
  const at = (f: number) => (f <= 0 ? s.startUs : f >= 1 ? s.endUs : usAtMeters(s, f * s.len));
  const out: number[] = [];
  for (let i = 0; i + 1 < edges.length; i++) out.push((at(edges[i + 1]!) - at(edges[i]!)) / 1e6);
  return out;
}

/** Best of each sector over counted laps, together. Null with fewer than two laps. */
export function bestTogether(all: readonly (readonly number[] | null)[]): { best: number[]; total: number } | null {
  const rows = all.filter((r): r is number[] => !!r);
  if (rows.length < 2) return null;
  const best = rows[0]!.map((_, i) => Math.min(...rows.map((r) => r[i]!)));
  return { best, total: best.reduce((a, b) => a + b, 0) };
}

/** Seconds gained (negative) or lost per meter, averaged over a car length or three. */
export function gapRate(c: Compare, half = 14): (m: number) => number {
  return (m) => {
    const a = Math.max(0, m - half);
    const b = Math.min(c.main.len, m + half);
    return b > a ? (c.deltaAt(b) - c.deltaAt(a)) / (b - a) : 0;
  };
}

/** Within this the car is neither gaining nor losing, s per m. */
export const NEUTRAL = 0.0003;

/** Seconds after the main lap's start at a point of it. */
export const timeAt = (s: Subject, m: number): number => (usAtMeters(s, m) - s.startUs) / 1e6;
export { metersAt };
