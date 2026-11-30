/* Corners of one lap, found once and used by every lap, so T3 is always T3. */
import type { Compare } from "./compare";
import { metersAt, speedIdOf, usAtMeters, type Subject } from "./lap";
import { colOf, indexAt, valueAt } from "./column";
import { cleanTrack } from "./geo";
import { speedToMs } from "@helios/lib";

export interface Corner {
  name: string;
  /** Slowest point, as a fraction of the lap. */
  at: number;
  /** Where its run of cornering begins and ends. */
  from: number;
  to: number;
}

const MIN_S = 0.35;
const ON_G = 0.35;
const OFF_G = 0.22;
/** Two runs the same way round this close together are one corner. */
const JOIN_M = 14;

const cache = new WeakMap<Subject, Corner[]>();

export function cornersOf(s: Subject): Corner[] {
  const hit = cache.get(s);
  if (hit) return hit;
  const c = find(s);
  cache.set(s, c);
  return c;
}

/** Sideways acceleration along the lap on a fixed 20 ms grid, signed. Measured, else from the path. */
function lateral(s: Subject): { m: Float64Array; g: Float64Array; v: Float64Array } | null {
  if (!s.dist) return null;
  const dt = 20_000;
  const n = Math.floor((s.endUs - s.startUs) / dt) + 1;
  if (n < 50 || n > 60_000) return null;
  const m = new Float64Array(n);
  const v = new Float64Array(n);
  const g = new Float64Array(n).fill(NaN);
  const spId = speedIdOf(s.session);
  const sp = spId ? colOf(s.session.store, spId) : null;
  const k = sp ? speedToMs(sp.unit) : 1;
  for (let i = 0; i < n; i++) {
    const us = s.startUs + i * dt;
    m[i] = metersAt(s, us);
    v[i] = (sp ? (valueAt(sp, us) ?? 0) : 0) * k;
  }
  const lat = colOf(s.session.store, "imu.lat_g");
  let moved = 0;
  if (lat && lat.unit.trim().toLowerCase() === "g") {
    for (let i = 0; i < n; i++) {
      const x = valueAt(lat, s.startUs + i * dt);
      if (x === null) continue;
      g[i] = x;
      if (Math.abs(x) > 0.1) moved++;
    }
  }
  if (moved < n * 0.05) {
    const track = cleanTrack(s.session, s.startUs, s.endUs);
    if (!track || track.us.length < 20) return null;
    const X = new Float64Array(n);
    const Y = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const us = s.startUs + i * dt;
      const j = Math.max(0, Math.min(track.us.length - 2, indexAt(track.us, us)));
      const d = track.us[j + 1]! - track.us[j]!;
      const f = d > 0 ? Math.max(0, Math.min(1, (us - track.us[j]!) / d)) : 0;
      X[i] = track.x[j]! + (track.x[j + 1]! - track.x[j]!) * f;
      Y[i] = track.y[j]! + (track.y[j + 1]! - track.y[j]!) * f;
    }
    const w = 15;
    for (let i = w; i + w < n; i++) {
      const ax = X[i]! - X[i - w]!, ay = Y[i]! - Y[i - w]!, bx = X[i + w]! - X[i]!, by = Y[i + w]! - Y[i]!;
      const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
      if (la < 0.5 || lb < 0.5) continue;
      const turn = Math.atan2(ax * by - ay * bx, ax * bx + ay * by);
      g[i] = ((turn / ((la + lb) / 2)) * v[i]! * v[i]!) / 9.80665;
    }
  }
  return { m, g: smooth(g, 9), v };
}

function smooth(src: Float64Array, w: number): Float64Array {
  const h = w >> 1;
  const out = new Float64Array(src.length);
  let sum = 0;
  let cnt = 0;
  for (let i = -h; i < src.length; i++) {
    const add = src[i + h];
    if (add !== undefined && Number.isFinite(add)) { sum += add; cnt++; }
    const drop = src[i - h - 1];
    if (drop !== undefined && Number.isFinite(drop)) { sum -= drop; cnt--; }
    if (i >= 0) out[i] = cnt ? sum / cnt : NaN;
  }
  return out;
}

function find(s: Subject): Corner[] {
  const L = lateral(s);
  if (!L) return [];
  const { m, g, v } = L;
  const runs: { a: number; b: number; sign: number }[] = [];
  let cur: { a: number; b: number; sign: number } | null = null;
  for (let i = 0; i < g.length; i++) {
    const x = g[i]!;
    const sign = x > 0 ? 1 : -1;
    if (cur && Number.isFinite(x) && sign === cur.sign && Math.abs(x) >= OFF_G) cur.b = i;
    else {
      if (cur) runs.push(cur);
      cur = Number.isFinite(x) && Math.abs(x) >= ON_G ? { a: i, b: i, sign } : null;
    }
  }
  if (cur) runs.push(cur);
  const joined: typeof runs = [];
  for (const r of runs) {
    const p = joined[joined.length - 1];
    if (p && p.sign === r.sign && m[r.a]! - m[p.b]! < JOIN_M) p.b = r.b;
    else joined.push({ ...r });
  }
  const real = joined.filter((r) => (r.b - r.a) * 0.02 >= MIN_S);
  const slow = slowPoints(v);
  // A corner is where the car turns and slows for it. A bend with no slow point
  // of its own belongs to the corner it runs into.
  const held = real.map((r) => ({ ...r, at: -1 }));
  for (const i of slow) {
    let best = -1;
    let bd = Infinity;
    held.forEach((r, k) => {
      const d = i < r.a ? m[r.a]! - m[i]! : i > r.b ? m[i]! - m[r.b]! : 0;
      if (d < bd) { bd = d; best = k; }
    });
    const r = held[best];
    if (!r || bd > 15) continue;
    if (r.at < 0 || v[i]! < v[r.at]!) r.at = i;
  }
  const out: { a: number; b: number; at: number }[] = [];
  let before: { a: number; b: number } | null = null;
  for (const r of held) {
    if (r.at < 0) {
      const p = out[out.length - 1];
      if (p && m[r.a]! - m[p.b]! < JOIN_M) p.b = r.b;
      else before = r;
      continue;
    }
    const a0: number = before && m[r.a]! - m[before.b]! < JOIN_M ? before.a : r.a;
    out.push({ a: a0, b: r.b, at: r.at });
    before = null;
  }
  // Nothing slows (a skidpad, no speed): the bends themselves.
  const list = out.length ? out : real.map((r) => ({ a: r.a, b: r.b, at: (r.a + r.b) >> 1 }));
  return list.map((r, i) => ({ name: `T${i + 1}`, at: m[r.at]! / s.len, from: m[Math.min(r.a, r.at)]! / s.len, to: m[Math.max(r.b, r.at)]! / s.len }));
}

/** Slowest points that stand out: the car was this much faster on both sides. */
const SLOWS = 0.12;

function slowPoints(v: Float64Array): number[] {
  const n = v.length;
  const out: number[] = [];
  let lo = 0;
  let top = v[0] ?? 0;
  let seeking = false;
  let i = 0;
  // Walk between peaks and valleys that differ by more than the threshold.
  let peak = v[0] ?? 0;
  for (; i < n; i++) {
    const x = v[i]!;
    if (!seeking) {
      if (x > peak) peak = x;
      else if (x < peak * (1 - SLOWS)) { seeking = true; lo = i; top = peak; }
    } else {
      if (x < v[lo]!) lo = i;
      else if (x > v[lo]! * (1 + SLOWS) && x - v[lo]! > top * SLOWS * 0.5) { out.push(lo); seeking = false; peak = x; }
    }
  }
  return out;
}

/** The stretch that belongs to each corner: midpoint to midpoint, the whole lap between them. */
export function cornerWindows(corners: readonly Corner[]): { a: number; b: number }[] {
  return corners.map((c, i) => ({
    a: i === 0 ? 0 : (corners[i - 1]!.at + c.at) / 2,
    b: i === corners.length - 1 ? 1 : (c.at + corners[i + 1]!.at) / 2,
  }));
}

/** Gap made in each corner, 3 decimals, summing to the gap. The rounding is carried by the largest. */
export function cornerTimes(c: Compare, corners: readonly Corner[]): number[] {
  if (!corners.length) return [];
  const L = c.main.len;
  const raw = cornerWindows(corners).map((w) => c.deltaAt(w.b * L) - c.deltaAt(w.a * L));
  const ms = raw.map((x) => Math.round(x * 1000));
  const off = Math.round(c.gap * 1000) - ms.reduce((a, b) => a + b, 0);
  if (off) {
    let k = 0;
    raw.forEach((x, i) => { if (Math.abs(x) > Math.abs(raw[k]!)) k = i; });
    ms[k] = ms[k]! + off;
  }
  return ms.map((x) => x / 1000);
}

export interface Slowest { corner: Corner; main: number | null; ref: number | null; us: number }

/** Slowest speed in each corner, in the channel's own unit. */
export function slowestPerCorner(main: Subject, ref: Subject | null, corners: readonly Corner[], speedId: string): Slowest[] {
  const min = (s: Subject, a: number, b: number): { v: number; us: number } | null => {
    const c = colOf(s.session.store, speedId);
    if (!c || !s.dist) return null;
    const u0 = usAtMeters(s, a * s.len);
    const u1 = usAtMeters(s, b * s.len);
    let best: { v: number; us: number } | null = null;
    for (let i = Math.max(0, indexAt(c.t, u0)); i < c.t.length && c.t[i]! <= u1; i++) {
      const v = c.v[i]!;
      if (c.t[i]! >= u0 && Number.isFinite(v) && (!best || v < best.v)) best = { v, us: c.t[i]! };
    }
    return best;
  };
  return corners.map((c) => {
    const pad = 12 / Math.max(1, main.len);
    const a = min(main, Math.max(0, c.from - pad), Math.min(1, c.to + pad));
    const b = ref ? min(ref, Math.max(0, c.from - pad), Math.min(1, c.to + pad)) : null;
    return { corner: c, main: a?.v ?? null, ref: b?.v ?? null, us: Math.round(a?.us ?? usAtMeters(main, c.at * main.len)) };
  });
}

/** The corner whose stretch of cornering holds this point, if any. */
export function cornerNear(corners: readonly Corner[], f: number, len: number): Corner | null {
  const pad = 10 / Math.max(1, len);
  return corners.find((c) => f >= c.from - pad && f <= c.to + pad) ?? null;
}
