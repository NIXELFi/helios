import { cyclesToFail } from "./fatigue";

// Load cycles and frequencies of any signal. Rainflow (ASTM E1049) pairs each
// trough with the peak that closes it, the way the metal feels it, and keeps the
// middle of each cycle as well as its size. The spectrum says how fast the load
// moves, by Welch's average of overlapping windows.

/** A load over time. `starts` is where each stretch begins: time jumps there. */
export interface Signal { x: Float32Array; hz: number; starts: readonly number[]; /** Nothing faster than this was really measured. */ top_hz: number }

/** Cycles as columns. A count is 1, or 0.5 for the leftover halves. */
export interface CycleList {
  range: Float32Array; mean: Float32Array; count: Float32Array;
  /** Where in the signal each one's two ends are. */
  from: Uint32Array; to: Uint32Array;
}

/** Peaks and troughs, skipping any move smaller than `gate`. */
export function turningPoints(x: ArrayLike<number>, gate: number): number[] {
  const t: number[] = [];
  const least = Math.max(gate, 1e-9);
  for (let i = 0; i < x.length; i++) {
    const v = x[i]!, n = t.length;
    if (!Number.isFinite(v)) continue;
    if (!n) t.push(i);
    else if (n === 1) { if (Math.abs(v - x[t[0]!]!) >= least) t.push(i); }
    else {
      const last = x[t[n - 1]!]!, up = last > x[t[n - 2]!]!;
      if (v !== last && v > last === up) t[n - 1] = i;
      else if (Math.abs(v - last) >= least) t.push(i);
    }
  }
  return t;
}

export function rainflow(x: ArrayLike<number>, gate: number): CycleList {
  const range: number[] = [], mean: number[] = [], count: number[] = [], from: number[] = [], to: number[] = [];
  const close = (i: number, j: number, n: number) => { const a = x[i]!, b = x[j]!; range.push(Math.abs(b - a)); mean.push((a + b) / 2); count.push(n); from.push(i); to.push(j); };
  const s: number[] = [];
  for (const p of turningPoints(x, gate)) {
    s.push(p);
    while (s.length >= 3) {
      const n = s.length, a = x[s[n - 3]!]!, b = x[s[n - 2]!]!, c = x[s[n - 1]!]!;
      if (Math.abs(c - b) < Math.abs(b - a)) break;
      if (n === 3) { close(s[0]!, s[1]!, 0.5); s.shift(); }
      else { close(s[n - 3]!, s[n - 2]!, 1); s.splice(n - 3, 2); }
    }
  }
  for (let i = 1; i < s.length; i++) close(s[i - 1]!, s[i]!, 0.5);
  return { range: Float32Array.from(range), mean: Float32Array.from(mean), count: Float32Array.from(count), from: Uint32Array.from(from), to: Uint32Array.from(to) };
}

// ── Damage ───────────────────────────────────────────────────────────────────

/** What a steady load on top does. none: only the range counts. */
export type MeanRule = "none" | "goodman" | "swt";
/** From the signal to stress at one place, and what the material stands. */
export interface Stress {
  /** MPa for each unit of the signal, and at zero of it. */
  mpa: number; still_mpa: number;
  rule: MeanRule;
  /** Tensile strength, for Goodman. */
  uts_mpa: number | null;
  curve: readonly (readonly [number, number])[];
}
/** The fully reversed stress that does the same harm as this cycle, MPa. */
export function reversed(half: number, middle: number, rule: MeanRule, uts: number | null): number {
  // Squeezing is given no credit: it might not be there on every car.
  if (rule === "none" || middle <= 0 || half <= 0) return half;
  if (rule === "swt") return Math.sqrt((half + middle) * half);
  return uts == null || uts <= 0 ? half : middle >= uts ? Infinity : half / (1 - middle / uts);
}
/** Share of a life each cycle uses. A half cycle uses half. */
export function damageOf(c: CycleList, s: Stress): Float64Array {
  const out = new Float64Array(c.range.length);
  if (s.curve.length < 2) return out;
  for (let i = 0; i < out.length; i++) {
    const n = cyclesToFail(reversed((Math.abs(s.mpa) * c.range[i]!) / 2, s.still_mpa + s.mpa * c.mean[i]!, s.rule, s.uts_mpa), s.curve);
    out[i] = n > 0 ? c.count[i]! / n : Infinity;
  }
  return out;
}

// ── How it adds up ───────────────────────────────────────────────────────────

/** Rainflow plot: cells of range (rows) against middle (columns). */
export interface Matrix { range_step: number; mean_step: number; mean_from: number; rows: number; cols: number; cells: Float64Array }
/** 1, 2 or 5 times a power of ten that splits `span` into at most `parts`. */
export function tidyStep(span: number, parts: number): number {
  const raw = span / Math.max(1, parts);
  if (!(raw > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(raw));
  return p * ([1, 2, 5, 10].find((k) => raw <= k * p * 1.0001) ?? 10);
}
export function matrixOf(lists: readonly CycleList[], weights?: readonly Float64Array[], parts = 32): Matrix {
  let top = 0, lo = Infinity, hi = -Infinity;
  for (const l of lists) for (let i = 0; i < l.range.length; i++) { top = Math.max(top, l.range[i]!); lo = Math.min(lo, l.mean[i]!); hi = Math.max(hi, l.mean[i]!); }
  if (!(top > 0)) return { range_step: 1, mean_step: 1, mean_from: 0, rows: 0, cols: 0, cells: new Float64Array() };
  const range_step = tidyStep(top, parts), mean_step = tidyStep(Math.max(hi - lo, range_step), parts);
  const mean_from = Math.floor(lo / mean_step) * mean_step;
  const rows = Math.floor(top / range_step) + 1, cols = Math.floor((hi - mean_from) / mean_step) + 1;
  const cells = new Float64Array(rows * cols);
  lists.forEach((l, k) => { for (let i = 0; i < l.range.length; i++) cells[Math.min(rows - 1, Math.floor(l.range[i]! / range_step)) * cols + Math.min(cols - 1, Math.floor((l.mean[i]! - mean_from) / mean_step))]! += (weights ? weights[k]! : l.count)[i]!; });
  return { range_step, mean_step, mean_from, rows, cols, cells };
}

/** How many cycles were at least this big, biggest first: [range, cycles]. */
export function exceedance(lists: readonly CycleList[], parts = 120): [number, number][] {
  let top = 0;
  for (const l of lists) for (const r of l.range) top = Math.max(top, r);
  if (!(top > 0)) return [];
  const bins = new Float64Array(parts + 1);
  for (const l of lists) for (let i = 0; i < l.range.length; i++) bins[Math.min(parts, Math.floor((l.range[i]! / top) * parts))]! += l.count[i]!;
  const out: [number, number][] = [];
  for (let i = parts, sum = 0; i >= 0; i--) { sum += bins[i]!; if (bins[i]! > 0) out.push([(i / parts) * top, sum]); }
  return out;
}

// ── Frequency ────────────────────────────────────────────────────────────────

/** Power per Hz at `df`, `2 df`, ... and the seconds behind it. */
export interface Spectrum { df: number; power: Float64Array; seconds: number }

function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { const a = re[i]!, b = im[i]!; re[i] = re[j]!; im[i] = im[j]!; re[j] = a; im[j] = b; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const w = (-2 * Math.PI) / len;
    for (let k = 0; k < len / 2; k++) {
      const c = Math.cos(w * k), s = Math.sin(w * k);
      for (let i = k; i < n; i += len) {
        const j = i + len / 2, a = re[j]! * c - im[j]! * s, b = re[j]! * s + im[j]! * c;
        re[j] = re[i]! - a; im[j] = im[i]! - b; re[i]! += a; im[i]! += b;
      }
    }
  }
}
/** Windows of about ten seconds, so 0.1 Hz apart. A stretch shorter than one says nothing. */
export function spectrumOf(s: Signal): Spectrum | null {
  const size = 2 ** Math.round(Math.log2(s.hz * 10)), half = size / 2;
  const df = s.hz / size, keep = Math.min(half, Math.floor(s.top_hz / df + 1e-9));
  const win = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
  const scale = 2 / (s.hz * win.reduce((a, w) => a + w * w, 0));
  const power = new Float64Array(keep);
  let windows = 0, seconds = 0;
  const re = new Float64Array(size), im = new Float64Array(size);
  s.starts.forEach((from, k) => {
    const to = s.starts[k + 1] ?? s.x.length;
    if (to - from < size) return;
    seconds += (to - from) / s.hz;
    for (let a = from; a + size <= to; a += half) {
      let mean = 0;
      for (let i = 0; i < size; i++) mean += s.x[a + i]!;
      mean /= size;
      for (let i = 0; i < size; i++) { re[i] = (s.x[a + i]! - mean) * win[i]!; im[i] = 0; }
      fft(re, im);
      for (let i = 0; i < keep; i++) power[i]! += (re[i + 1]! ** 2 + im[i + 1]! ** 2) * scale;
      windows++;
    }
  });
  if (!windows) return null;
  for (let i = 0; i < keep; i++) power[i]! /= windows;
  return { df, power, seconds };
}
/** Several runs' together, each by how long it was. Kept to what all of them can say. */
export function meanSpectrum(v: readonly (Spectrum | null)[]): Spectrum | null {
  const on = v.filter((s): s is Spectrum => !!s && s.power.length > 0);
  if (!on.length) return null;
  const n = Math.min(...on.map((s) => s.power.length)), seconds = on.reduce((a, s) => a + s.seconds, 0);
  const power = new Float64Array(n);
  for (const s of on) for (let i = 0; i < n; i++) power[i]! += (s.power[i]! * s.seconds) / seconds;
  return { df: on[0]!.df, power, seconds };
}
/** The strongest hump past `from` Hz: where the power, smoothed, stands furthest above both sides of it. Null when it only falls away. */
export function humpOf(s: Spectrum, from = 0.8): number | null {
  const n = s.power.length, f = (i: number) => (i + 1) * s.df;
  // Even steps on a log axis, or the top octave would outvote the rest.
  const v: { hz: number; db: number }[] = [];
  for (let hz = s.df * 2; hz * 1.06 < n * s.df; hz *= 1.06) {
    let sum = 0, k = 0;
    for (let i = Math.max(0, Math.floor(hz / 1.09 / s.df) - 1); i < n && f(i) <= hz * 1.09; i++) if (f(i) >= hz / 1.09) { sum += s.power[i]!; k++; }
    if (k && sum > 0) v.push({ hz, db: Math.log10(sum / k) });
  }
  let best: { hz: number; up: number } | null = null;
  for (let i = 1; i + 1 < v.length; i++) {
    const p = v[i]!;
    if (p.hz < from || p.db < v[i - 1]!.db || p.db < v[i + 1]!.db) continue;
    // Down to the dip before anything higher, on each side.
    let l = p.db, r = p.db;
    for (let j = i - 1; j >= 0 && v[j]!.db <= p.db; j--) l = Math.min(l, v[j]!.db);
    for (let j = i + 1; j < v.length && v[j]!.db <= p.db; j++) r = Math.min(r, v[j]!.db);
    const up = Math.min(p.db - l, p.db - r);
    if (up > 0.08 && (!best || up > best.up)) best = { hz: p.hz, up };
  }
  return best?.hz ?? null;
}
/** Share of the movement's power below a frequency, 0-1. */
export function shareBelow(s: Spectrum, hz: number): number {
  let a = 0, b = 0;
  s.power.forEach((p, i) => { b += p; if ((i + 1) * s.df <= hz) a += p; });
  return b > 0 ? a / b : 0;
}
