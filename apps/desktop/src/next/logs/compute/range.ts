/* The vertical scale of a pane. */
import type { Col } from "./column";
import { indexAt } from "./column";

export interface Range { lo: number; hi: number }
export interface AutoRange extends Range {
  /** Something in view lies beyond the scale (an outlier): draw a mark there. */
  clipLo: boolean;
  clipHi: boolean;
}

interface Stats { min: number; max: number; p1: number; p99: number; n: number }

const cache = new WeakMap<object, Map<string, Stats>>();

/** Extremes and the 1st and 99th percentile inside a window. */
export function stats(c: Col, startUs: number, endUs: number): Stats {
  let m = cache.get(c.v);
  if (!m) cache.set(c.v, (m = new Map()));
  const key = `${startUs}:${endUs}`;
  const hit = m.get(key);
  if (hit) return hit;
  const a = Math.max(0, indexAt(c.t, startUs));
  const b = indexAt(c.t, endUs);
  let min = Infinity, max = -Infinity, n = 0;
  for (let i = a; i <= b; i++) {
    const v = c.v[i]!;
    if (!Number.isFinite(v)) continue;
    n++;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const take: number[] = [];
  const stride = Math.max(1, Math.floor((b - a + 1) / 4096));
  for (let i = a; i <= b; i += stride) if (Number.isFinite(c.v[i]!)) take.push(c.v[i]!);
  take.sort((x, y) => x - y);
  const q = (f: number) => take[Math.max(0, Math.min(take.length - 1, Math.round(f * (take.length - 1))))] ?? NaN;
  const s = { min, max, p1: q(0.01), p99: q(0.99), n };
  if (m.size > 40) m.clear();
  m.set(key, s);
  return s;
}

export interface RangeInput {
  registry?: { min?: number; max?: number; units?: string };
  limits?: readonly number[];
  windows: readonly { col: Col; startUs: number; endUs: number; map?: (v: number) => number }[];
}

/**
 * The registry's range when the data fits it and fills most of it,
 * else the data with air. An outlier is cut off and marked, never by silence.
 */
export function autoRange(inp: RangeInput): AutoRange | null {
  let min = Infinity, max = -Infinity, p1 = Infinity, p99 = -Infinity;
  for (const w of inp.windows) {
    const s = stats(w.col, w.startUs, w.endUs);
    if (!s.n) continue;
    const f = w.map ?? ((v: number) => v);
    const ends = [f(s.min), f(s.max)];
    const ps = [f(s.p1), f(s.p99)];
    min = Math.min(min, ...ends);
    max = Math.max(max, ...ends);
    p1 = Math.min(p1, ...ps);
    p99 = Math.max(p99, ...ps);
  }
  if (!Number.isFinite(min)) return null;
  const span = Math.max(1e-12, p99 - p1);
  const outHi = max - p99 > 4 * span && p99 > p1;
  const outLo = p1 - min > 4 * span && p99 > p1;
  let lo = outLo ? p1 : min;
  let hi = outHi ? p99 : max;
  const r = inp.registry;
  if (r?.min !== undefined && r.max !== undefined && r.max > r.min && lo >= r.min - 1e-9 && hi <= r.max + 1e-9) {
    const full = r.max - r.min;
    const pct = r.units === "%" && r.min === 0 && r.max === 100;
    if (pct || hi - lo >= full * 0.6) return pad({ lo: r.min, hi: r.max }, 0.08, false, false);
    // From zero when the registry starts there and the data comes near it.
    if (r.min === 0 && lo >= 0 && lo < hi * 0.3) lo = 0;
  }
  if (hi - lo < 1e-9) {
    // A flat line: show the limits it could have crossed, else a unit of air.
    const L = (inp.limits ?? []).filter((x) => Number.isFinite(x));
    const a = Math.min(lo, ...L);
    const b = Math.max(hi, ...L);
    if (b - a > 1e-9) return pad({ lo: a, hi: b }, 0.12, false, false);
    const u = Math.max(1, Math.abs(lo) * 0.1);
    return { lo: lo - u, hi: hi + u, clipLo: false, clipHi: false };
  }
  // A limit just outside the data belongs on the pane.
  for (const L of inp.limits ?? []) {
    if (!Number.isFinite(L)) continue;
    if (L < lo && lo - L < (hi - lo) * 0.5) lo = L;
    if (L > hi && L - hi < (hi - lo) * 0.5) hi = L;
  }
  return pad({ lo, hi }, 0.08, outLo, outHi);
}

function pad(r: Range, f: number, clipLo: boolean, clipHi: boolean): AutoRange {
  const p = (r.hi - r.lo) * f;
  return { lo: r.lo - p, hi: r.hi + p, clipLo, clipHi };
}

/** Round gridlines inside a range, at most `max` of them. */
export function gridFor(r: Range, max: number): number[] {
  const span = r.hi - r.lo;
  if (!(span > 0) || max < 1) return [];
  const raw = span / (max + 1.2);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const st = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((s) => span / s <= max + 1.2) ?? 10 * mag;
  const out: number[] = [];
  for (let g = Math.ceil(r.lo / st - 1e-9) * st; g <= r.hi + st * 1e-6; g += st) out.push(Math.abs(g) < st * 1e-6 ? 0 : g);
  return out;
}

export function gridText(g: number, step: number): string {
  const d = step >= 1 ? (step % 1 ? 1 : 0) : Math.min(4, Math.ceil(-Math.log10(step) - 1e-9) + (Math.abs((step * 10 ** Math.ceil(-Math.log10(step))) % 1) > 1e-6 ? 1 : 0));
  return g.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
}
