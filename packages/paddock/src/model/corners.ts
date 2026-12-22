import type { CountedRun } from "./compute";
import type { Corners } from "./types";

// What each corner of the car carried on a test day. The log says how long the
// car spent at each g and speed; the day's setup sheet says what every g and
// that much air do to each tire, damper and drop link. The dampers and the roll
// gyro then say how far the real car was from that.

/** FL, FR, RL, RR. */
export type Four = [number, number, number, number];
/** Front, rear. */
export type Two<T = number> = [T, T];
export interface CarAnswer { load_n: Four; damper_mm: Four; link_n: Two; roll_deg: number }
/** A setup's answer to a g, from @helios/setup's cornerModel. */
export interface CarModel {
  still_n: Four;
  /** One g to the left, one g forward, and the air at 20 m/s. */
  left: CarAnswer; forward: CarAnswer; air: CarAnswer;
  /** N each axle moves across per g, and by what. */
  transfer: Two<{ springs: number; bar: number; links: number; wheels: number; total: number }>;
  bars: Two<{ on: boolean; known: boolean; blades: [number, number]; n_per_mm: number }>;
  held_nm: number;
  spring_nm_per_mm: Two;
  /** Each spring's own rate, and what it carries with the car standing. */
  spring_n_per_mm: Four;
  spring_still_n: Four;
}
export type CarModels = ReadonlyMap<string, CarModel>;

export type CheckKey = "rollFront" | "rollRear" | "dive" | "squat" | "sinkFront" | "sinkRear" | "body";
/** One thing the car's sensors and the setup both say: mm at the damper, or degrees for `body`. */
export interface Check { key: CheckKey; car: number; model: number | null }
export interface CornerSum {
  /** Seconds of driving behind it. */
  seconds: number;
  /** Most and least load on each tire, N. Null without a setup sheet. */
  most_n: Four | null;
  least_n: Four | null;
  /** Hardest drop link force from load transfer, N. Null for a bar that was off. */
  link_n: Two<number | null>;
  /** The same corner, from how far the dampers really moved. */
  link_car_n: Two<number | null>;
  most_left_g: number;
  most_right_g: number;
  most_brake_g: number;
  checks: Check[];
  /** Share of the damper movement that g and speed explain, 0-1. */
  fits: number | null;
  gyro_fits: number | null;
  /** Share of the car's roll moment its springs alone hold, going by the dampers. */
  springs_share: number | null;
}

/** A peak counts once the car spent this long there in all; less is a bump. */
const HELD_S = 0.5;
const held = (v: [number, number][]): number => {
  let t = 0;
  for (const [x, s] of [...v].sort((a, b) => b[0] - a[0])) if ((t += s) >= HELD_S) return x;
  return 0;
};
const four = (f: (k: number) => number): Four => [f(0), f(1), f(2), f(3)];

/** Load on each tire at a g (left and forward positive) and speed squared, N. */
export function loadsAt(m: CarModel, left: number, forward: number, v2: number): Four {
  const w = four((k) => m.still_n[k]! + m.left.load_n[k]! * left + m.forward.load_n[k]! * forward + (m.air.load_n[k]! * v2) / 400);
  // A tire off the ground carries nothing; its partner has the rest.
  for (const a of [0, 2]) for (const [x, y] of [[a, a + 1], [a + 1, a]] as const) if (w[x]! < 0) { w[y]! += w[x]!; w[x] = 0; }
  return w;
}

export function cornersOf(rows: readonly CountedRun[], m: CarModel | null): CornerSum | null {
  const all = rows.flatMap((r): Corners[] => (r.counted && r.km >= 0.05 && r.run.metrics?.corners ? [r.run.metrics.corners] : []));
  const cells = all.flatMap((c) => c.time);
  const seconds = cells.reduce((t, c) => t + c[2], 0);
  if (seconds < 5) return null;
  const at = (f: (left: number, forward: number, v2: number) => number) => held(cells.map((c) => [f(c[0] / 10, c[1] / 10, c[3]), c[2]]));
  let most_n: Four | null = null, least_n: Four | null = null;
  if (m) {
    const w = cells.map((c) => [loadsAt(m, c[0] / 10, c[1] / 10, c[3]), c[2]] as const);
    most_n = four((k) => held(w.map(([l, s]) => [l[k]!, s])));
    least_n = four((k) => -held(w.map(([l, s]) => [-l[k]!, s])));
  }
  const side = at((l) => Math.abs(l));
  const link = (a: 0 | 1) => (m?.bars[a].on ? m.left.link_n[a] * side : null);

  const mean = (v: readonly (readonly [number, number])[]) => { const t = v.reduce((x, y) => x + y[1], 0); return t > 0 ? v.reduce((x, y) => x + y[0] * y[1], 0) / t : null; };
  const pots = all.filter((c) => c.pots), gyros = all.filter((c) => c.gyro);
  const pot = (f: (p: NonNullable<Corners["pots"]>) => number) => mean(pots.map((c) => [f(c.pots!), c.fitS]))!;
  const checks: Check[] = [];
  if (pots.length) {
    const d = (x: CarAnswer | undefined) => x?.damper_mm;
    const l = d(m?.left), f = d(m?.forward), v = d(m?.air);
    checks.push(
      { key: "rollFront", car: pot((p) => p[1].lat - p[0].lat), model: l ? l[1] - l[0] : null },
      { key: "rollRear", car: pot((p) => p[3].lat - p[2].lat), model: l ? l[3] - l[2] : null },
      { key: "dive", car: pot((p) => -(p[0].long + p[1].long) / 2), model: f ? -(f[0] + f[1]) / 2 : null },
      { key: "squat", car: pot((p) => (p[2].long + p[3].long) / 2), model: f ? (f[2] + f[3]) / 2 : null },
      { key: "sinkFront", car: pot((p) => (p[0].aero + p[1].aero) / 2), model: v ? (v[0] + v[1]) / 2 : null },
      { key: "sinkRear", car: pot((p) => (p[2].aero + p[3].aero) / 2), model: v ? (v[2] + v[3]) / 2 : null },
    );
  }
  const body = mean(gyros.map((c) => [c.gyro!.perG, c.fitS]));
  if (body != null) checks.push({ key: "body", car: body, model: m ? Math.abs(m.left.roll_deg) : null });
  const rolled = (a: 0 | 1) => checks.find((c) => c.key === (a ? "rollRear" : "rollFront"));
  const byCar = (a: 0 | 1) => { const n = link(a), r = rolled(a); return n != null && r?.model ? n * (r.car / r.model) : null; };
  return {
    seconds, most_n, least_n,
    link_n: [link(0), link(1)], link_car_n: [byCar(0), byCar(1)],
    most_left_g: at((l) => l), most_right_g: at((l) => -l), most_brake_g: at((_, f) => -f),
    checks,
    fits: pots.length ? pot((p) => p.reduce((t, x) => t + x.fits, 0) / 4) : null,
    gyro_fits: mean(gyros.map((c) => [c.gyro!.fits, c.fitS])),
    springs_share: m && pots.length ? (m.spring_nm_per_mm[0] * rolled(0)!.car + m.spring_nm_per_mm[1] * rolled(1)!.car) / m.held_nm : null,
  };
}
