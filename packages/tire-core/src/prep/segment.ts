// Condition-level detection and sweep classification for tire test runs.
//
// A TTC run holds the load, camber, pressure and speed at a handful of set
// points while slip angle (cornering) or slip ratio (drive/brake) is swept.
// `clusterLevels` finds those set points from a histogram: bins with enough
// samples form plateaus, contiguous plateaus merge into one level, and each
// sample is labelled with the nearest level within a tolerance (samples in
// between — transitions between set points — get −1 and are excluded).

import type { ChannelId, TireDataset } from "../data/dataset";

export interface Levels {
  /** Level centres (canonical units), ascending. */
  levels: number[];
  /** Samples per level. */
  counts: number[];
  /** Level index per sample, −1 = between levels / transient. */
  labels: Int32Array;
}

export interface LevelOptions {
  /** Histogram bin width. */
  binWidth: number;
  /** Minimum spacing between distinct levels (peak suppression radius). */
  tol: number;
  /** Max distance from a level centre for a sample to belong to it
   *  (default 0.6·tol, so ramps between set points stay unlabelled). */
  band?: number;
  /** Minimum fraction of samples in a level (smaller plateaus are noise). */
  minFraction?: number;
}

const DEG = Math.PI / 180;

/** Defaults per channel, in canonical units. */
export const LEVEL_DEFAULTS: Partial<Record<ChannelId, LevelOptions>> = {
  FZ: { binWidth: 40, tol: 160, minFraction: 0.02 },
  IA: { binWidth: 0.2 * DEG, tol: 0.6 * DEG, minFraction: 0.02 },
  P: { binWidth: 2000, tol: 6000, minFraction: 0.02 },
  V: { binWidth: 1 / 3.6, tol: 4 / 3.6, minFraction: 0.02 },
};

export function clusterLevels(values: Float64Array, opts: LevelOptions): Levels {
  const { binWidth, tol, minFraction = 0.02 } = opts;
  const band = opts.band ?? 0.6 * tol;
  const n = values.length;
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < n; i++) {
    const v = values[i];
    if (!Number.isFinite(v)) continue;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  if (!Number.isFinite(lo)) return { levels: [], counts: [], labels: new Int32Array(n).fill(-1) };
  const nb = Math.max(1, Math.min(100000, Math.ceil((hi - lo) / binWidth) + 1));
  const hist = new Float64Array(nb);
  const sum = new Float64Array(nb);
  for (let i = 0; i < n; i++) {
    const v = values[i];
    if (!Number.isFinite(v)) continue;
    const b = Math.min(nb - 1, Math.floor((v - lo) / binWidth));
    hist[b]++;
    sum[b] += v;
  }
  // A bin is part of a plateau when it holds a meaningful share of samples.
  // Peak picking with non-maximum suppression: the tallest bin is a set
  // point; everything within `tol` of it is suppressed; repeat. Set points
  // pile far more samples into a bin than transitions sweeping through it,
  // so this ignores ramps that a plateau/threshold scheme would chain
  // together into one giant level.
  const reach = Math.max(1, Math.round(tol / binWidth));
  const alive = new Uint8Array(nb).fill(1);
  const found: number[] = [];
  for (;;) {
    let peak = -1;
    for (let k = 0; k < nb; k++) if (alive[k] && (peak < 0 || hist[k] > hist[peak])) peak = k;
    if (peak < 0 || hist[peak] < 3) break;
    // Mass within ±tol decides whether this is a real set point.
    let mass = 0;
    let s = 0;
    for (let k = Math.max(0, peak - reach); k <= Math.min(nb - 1, peak + reach); k++) {
      mass += hist[k];
      if (Math.abs(k - peak) <= 1) s += sum[k];
      alive[k] = 0;
    }
    if (mass < minFraction * n) continue;
    const near = hist[peak] + (peak > 0 ? hist[peak - 1] : 0) + (peak < nb - 1 ? hist[peak + 1] : 0);
    found.push(s / near);
  }
  const levels = found.sort((a, c) => a - c);
  const labels = new Int32Array(n).fill(-1);
  const counts = levels.map(() => 0);
  for (let i = 0; i < n; i++) {
    const v = values[i];
    let best = -1;
    let bd = band;
    for (let k = 0; k < levels.length; k++) {
      const dist = Math.abs(v - levels[k]);
      if (dist <= bd) {
        bd = dist;
        best = k;
      }
    }
    labels[i] = best;
    if (best >= 0) counts[best]++;
  }
  // Refine centres as the median of their members (robust to drift).
  for (let k = 0; k < levels.length; k++) {
    const members: number[] = [];
    for (let i = 0; i < n; i++) if (labels[i] === k) members.push(values[i]);
    members.sort((a, c) => a - c);
    if (members.length) levels[k] = members[Math.floor(members.length / 2)];
  }
  return { levels, counts, labels };
}

export type SlipKind = "lateral" | "longitudinal" | "combined";

export interface Conditions {
  fz: Levels;
  ia: Levels | null;
  p: Levels | null;
  v: Levels | null;
  /** Per-sample slip classification. */
  kind: Uint8Array; // 0 lateral (κ≈0), 1 longitudinal (α≈0), 2 combined
  /** Per-sample condition bin key "fz|ia|p" (levels indices), "" if transient. */
  bin: string[];
  bins: { key: string; fz: number; ia: number; p: number; count: number }[];
}

export interface ConditionOptions {
  /** |κ| below this counts as pure lateral (default 0.02). */
  pureKappa?: number;
  /** |α| below this counts as pure longitudinal (default 1°). */
  pureAlpha?: number;
  levels?: Partial<Record<ChannelId, LevelOptions>>;
}

export function detectConditions(ds: TireDataset, opts: ConditionOptions = {}): Conditions {
  const pureKappa = opts.pureKappa ?? 0.02;
  const pureAlpha = opts.pureAlpha ?? 1 * DEG;
  const lv = { ...LEVEL_DEFAULTS, ...opts.levels };
  const fz = clusterLevels(ds.ch.FZ ?? new Float64Array(ds.n), lv.FZ!);
  const ia = ds.ch.IA ? clusterLevels(ds.ch.IA, lv.IA!) : null;
  const p = ds.ch.P ? clusterLevels(ds.ch.P, lv.P!) : null;
  const v = ds.ch.V ? clusterLevels(ds.ch.V, lv.V!) : null;

  const kind = new Uint8Array(ds.n);
  const SA = ds.ch.SA;
  const SL = ds.ch.SL;
  for (let i = 0; i < ds.n; i++) {
    const k = SL ? Math.abs(SL[i]) : 0;
    const a = SA ? Math.abs(SA[i]) : 0;
    kind[i] = k <= pureKappa ? 0 : a <= pureAlpha ? 1 : 2;
  }

  const bin: string[] = new Array(ds.n);
  const map = new Map<string, { key: string; fz: number; ia: number; p: number; count: number }>();
  for (let i = 0; i < ds.n; i++) {
    const f = fz.labels[i];
    const g = ia ? ia.labels[i] : 0;
    const q = p ? p.labels[i] : 0;
    if (f < 0 || g < 0 || q < 0) {
      bin[i] = "";
      continue;
    }
    const key = `${f}|${g}|${q}`;
    bin[i] = key;
    const e = map.get(key);
    if (e) e.count++;
    else
      map.set(key, {
        key,
        fz: fz.levels[f],
        ia: ia ? ia.levels[g] : 0,
        p: p ? p.levels[q] : NaN,
        count: 1,
      });
  }
  const bins = [...map.values()].sort((a, b) => a.p - b.p || a.ia - b.ia || a.fz - b.fz);
  return { fz, ia, p, v, kind, bin, bins };
}

// ---- User-defined bins (histogram) ----

export interface Bin {
  lo: number;
  hi: number;
}

export interface BinStat extends Bin {
  count: number;
  /** count / finite samples. */
  frac: number;
  /** NaN when count = 0. */
  mean: number;
  median: number;
  std: number;
  min: number;
  max: number;
  /** Seconds spent in the bin (needs t), null without t. */
  time: number | null;
  /** Runs of consecutive samples inside the bin. */
  visits: number;
}

/** Quantile range of the finite values; [0, 0] if there are none. */
export function robustRange(x: ArrayLike<number>, qLo = 0.005, qHi = 0.995): [number, number] {
  const v: number[] = [];
  for (let i = 0; i < x.length; i++) if (Number.isFinite(x[i])) v.push(x[i]);
  if (!v.length) return [0, 0];
  v.sort((a, b) => a - b);
  const q = (p: number) => v[Math.max(0, Math.min(v.length - 1, Math.round(p * (v.length - 1))))];
  return [q(qLo), q(qHi)];
}

const MAX_BINS = 2000;

/** Contiguous bins over [from, to]; `width` wins over `count`; the last bin ends exactly at `to`. */
export function makeBins(from: number, to: number, opts: { width?: number; count?: number }): Bin[] {
  if (!Number.isFinite(from) || !Number.isFinite(to) || !(to > from)) return [];
  let nb: number;
  if (opts.width !== undefined && opts.width > 0) nb = Math.ceil((to - from) / opts.width - 1e-9);
  else nb = Math.round(opts.count ?? 0);
  nb = Math.min(MAX_BINS, nb);
  if (!(nb >= 1)) return [];
  const w = opts.width !== undefined && opts.width > 0 && Math.ceil((to - from) / opts.width - 1e-9) <= MAX_BINS ? opts.width : (to - from) / nb;
  const out: Bin[] = [];
  for (let k = 0; k < nb; k++) out.push({ lo: k === 0 ? from : from + k * w, hi: k === nb - 1 ? to : from + (k + 1) * w });
  return out;
}

/** Index of the bin holding v, −1 if none. Bins are [lo, hi); a bin whose hi equals the largest hi
 *  of all bins also includes hi. Overlaps: first match in array order. */
export function binIndex(bins: Bin[], v: number): number {
  if (!Number.isFinite(v)) return -1;
  let maxHi = -Infinity;
  for (const b of bins) if (b.hi > maxHi) maxHi = b.hi;
  return binIndexMax(bins, v, maxHi);
}

function binIndexMax(bins: Bin[], v: number, maxHi: number): number {
  for (let k = 0; k < bins.length; k++) {
    const b = bins[k];
    if (v >= b.lo && (v < b.hi || (b.hi === maxHi && v === b.hi))) return k;
  }
  return -1;
}

export function binLabels(x: ArrayLike<number>, bins: Bin[]): Int32Array {
  let maxHi = -Infinity;
  for (const b of bins) if (b.hi > maxHi) maxHi = b.hi;
  const out = new Int32Array(x.length).fill(-1);
  for (let i = 0; i < x.length; i++) if (Number.isFinite(x[i])) out[i] = binIndexMax(bins, x[i], maxHi);
  return out;
}

function median(v: number[]): number {
  if (!v.length) return NaN;
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Per-bin count, share, value statistics, time spent and visits. Time per sample is dt to the
 *  next one (last: the previous dt); a dt over 5x the median dt (a gap) counts as the median. */
export function binStats(x: ArrayLike<number>, bins: Bin[], t?: ArrayLike<number>): BinStat[] {
  const n = x.length;
  const labels = binLabels(x, bins);
  let finite = 0;
  for (let i = 0; i < n; i++) if (Number.isFinite(x[i])) finite++;
  let dt: Float64Array | null = null;
  if (t) {
    const raw: number[] = [];
    for (let i = 0; i + 1 < n; i++) {
      const d = t[i + 1] - t[i];
      if (Number.isFinite(d) && d > 0) raw.push(d);
    }
    const med = raw.length ? median(raw) : 0;
    dt = new Float64Array(n);
    for (let i = 0; i + 1 < n; i++) {
      const d = t[i + 1] - t[i];
      dt[i] = Number.isFinite(d) && d > 0 && d <= 5 * med ? d : med;
    }
    if (n > 1) dt[n - 1] = dt[n - 2];
  }
  const vals: number[][] = bins.map(() => []);
  const time = bins.map(() => 0);
  const visits = bins.map(() => 0);
  for (let i = 0; i < n; i++) {
    const k = labels[i];
    if (k < 0) continue;
    vals[k].push(x[i]);
    if (dt) time[k] += dt[i];
    if (i === 0 || labels[i - 1] !== k) visits[k]++;
  }
  return bins.map((b, k) => {
    const v = vals[k];
    const c = v.length;
    if (!c) return { lo: b.lo, hi: b.hi, count: 0, frac: 0, mean: NaN, median: NaN, std: NaN, min: NaN, max: NaN, time: dt ? 0 : null, visits: 0 };
    let s = 0;
    let mn = Infinity;
    let mx = -Infinity;
    for (const e of v) {
      s += e;
      if (e < mn) mn = e;
      if (e > mx) mx = e;
    }
    const mean = s / c;
    let q = 0;
    for (const e of v) q += (e - mean) * (e - mean);
    return { lo: b.lo, hi: b.hi, count: c, frac: finite ? c / finite : 0, mean, median: median(v), std: Math.sqrt(q / c), min: mn, max: mx, time: dt ? time[k] : null, visits: visits[k] };
  });
}
