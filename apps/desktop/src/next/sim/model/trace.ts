/* One lap out of a run's telemetry. Only what the file holds; a lap it does not hold is null. */
export interface LapTrace {
  lap: number;
  /** Metres along the course. */
  s: number[];
  /** Seconds since the line. */
  t: number[];
  x: number[];
  y: number[];
  /** km/h */
  v: number[];
  aps: number[];
  brake: number[];
  steer: number[];
  rpm: number[];
  gear: number[];
  latG: number[];
  /** Laps the file holds. */
  laps: number[];
}

const COLS = { time: "time_s", lap: "sim.lap", lt: "sim.lap_time_s", s: "sim.track_s_m", x: "sim.pos_x", y: "sim.pos_y", v: "drivetrain.vehicle_speed", aps: "engine.aps", brake: "brake.driver_load", steer: "chassis.steering_angle", rpm: "engine.rpm", gear: "engine.gear", latG: "imu.lat_g" } as const;

export function lapsIn(csv: string): number[] {
  const t = read(csv);
  return t ? [...new Set(t.lap)].filter((l) => l > 0) : [];
}
type Table = Record<keyof typeof COLS, number[]>;
const cache = new WeakMap<object, Table | null>();
const keys = new Map<string, object>();

function read(csv: string): Table | null {
  const tag = `${csv.length}:${csv.slice(-160)}`;
  let k = keys.get(tag);
  if (!k) {
    k = {};
    keys.set(tag, k);
    if (keys.size > 8) keys.delete(keys.keys().next().value!);
  }
  const hit = cache.get(k);
  if (hit !== undefined) return hit;
  const nl = csv.indexOf("\n");
  const head = (nl < 0 ? csv : csv.slice(0, nl)).replace(/^﻿/, "").trim().split(",").map((h) => h.trim().replace(/^"|"$/g, ""));
  const at = Object.fromEntries(Object.entries(COLS).map(([n, c]) => [n, head.indexOf(c)])) as Record<keyof typeof COLS, number>;
  let out: Table | null = null;
  if (nl > 0 && at.lap >= 0 && at.s >= 0 && at.lt >= 0) {
    out = Object.fromEntries(Object.keys(COLS).map((n) => [n, []])) as unknown as Table;
    let i = nl + 1;
    while (i < csv.length) {
      let e = csv.indexOf("\n", i);
      if (e < 0) e = csv.length;
      if (e > i + 3) {
        const c = csv.slice(i, e).split(",");
        for (const n of Object.keys(COLS) as (keyof typeof COLS)[]) { const v = at[n] >= 0 ? Number(c[at[n]]) : NaN; out[n].push(v); }
      }
      i = e + 1;
    }
  }
  cache.set(k, out);
  return out;
}

export function lapTrace(csv: string, lap: number): LapTrace | null {
  const T = read(csv);
  if (!T) return null;
  const r: LapTrace = { lap, s: [], t: [], x: [], y: [], v: [], aps: [], brake: [], steer: [], rpm: [], gear: [], latG: [], laps: [...new Set(T.lap)].filter((l) => l > 0) };
  let last = -Infinity;
  for (let i = 0; i < T.lap.length; i++) {
    if (T.lap[i] !== lap) continue;
    const s = T.s[i]!;
    // Distance only goes forward. Going back (off, a reset) would draw the lap over itself.
    if (!Number.isFinite(s) || s <= last) continue;
    last = s;
    r.s.push(s);
    r.t.push(T.lt[i]!);
    r.x.push(T.x[i]!);
    r.y.push(T.y[i]!);
    r.v.push(T.v[i]!);
    r.aps.push(T.aps[i]!);
    r.brake.push(T.brake[i]!);
    r.steer.push(T.steer[i]!);
    r.rpm.push(T.rpm[i]!);
    r.gear.push(T.gear[i]!);
    r.latG.push(T.latG[i]!);
  }
  // A handful of rows is the tail of a lap that was never driven.
  return r.s.length > 40 && r.s[r.s.length - 1]! - r.s[0]! > 20 ? r : null;
}

export function at(xs: readonly number[], ys: readonly number[], x: number): number {
  let lo = 0;
  let hi = xs.length - 1;
  if (hi < 0) return NaN;
  if (x <= xs[0]!) return ys[0]!;
  if (x >= xs[hi]!) return ys[hi]!;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m]! <= x) lo = m; else hi = m; }
  return ys[lo]! + ((x - xs[lo]!) / (xs[hi]! - xs[lo]! || 1)) * (ys[hi]! - ys[lo]!);
}

export interface Gap { s: number; gap: number }
/** Seconds behind (plus) or ahead (minus) of the other lap, at the same place. */
export function gapTo(a: LapTrace, b: LapTrace, n = 240): Gap[] {
  const end = Math.min(a.s[a.s.length - 1]!, b.s[b.s.length - 1]!);
  return Array.from({ length: n + 1 }, (_, i) => { const s = (end * i) / n; return { s, gap: at(a.s, a.t, s) - at(b.s, b.t, s) }; });
}
/** Where each stretch gained or lost, smoothed over a few stretches, in seconds a stretch. */
export function slope(g: readonly Gap[], w = 4): number[] {
  return g.map((_, i) => { const a = g[Math.max(0, i - w)]!; const b = g[Math.min(g.length - 1, i + w)]!; return (b.gap - a.gap) / Math.max(1, Math.min(g.length - 1, i + w) - Math.max(0, i - w)); });
}

/** The line of a course as it was driven, thinned. */
export function outline(t: LapTrace, every = 3): [number, number][] {
  const out: [number, number][] = [];
  let last = -Infinity;
  for (let i = 0; i < t.s.length; i++) if (Number.isFinite(t.x[i]!) && Number.isFinite(t.y[i]!) && t.s[i]! - last >= every) { out.push([t.x[i]!, t.y[i]!]); last = t.s[i]!; }
  return out;
}
