// What each corner of the car carries, worked out from a setup.
//
// Weight moves across the car three ways: straight through the links (roll
// centers), with the wheels themselves, and through the springs and roll bars.
// The last share depends on all of them at once: a stiffer rear blade takes load
// off the front bar, the front springs and both front tires. So the body (up,
// roll, pitch) and the four tires are solved together, with each corner's own
// spring and each bar as left blade, tube and right blade in series.
//
// Everything is a straight line in g and in speed squared, so three answers say
// it all: one g to the left, one g forward, and the air at 20 m/s.
// Left out: chassis flex, damper forces, play in the joints, and lift-off.

import { arbCombinedLinearNmm, TORSION_BAR, type BladePos } from "./arb";
import { SDM26_BASELINE, type RideRollInputs } from "./rideroll";
import { setupToRideRollInputs } from "./setupCalc";
import type { Setup } from "./types";

/** FL, FR, RL, RR. */
export type Four = [number, number, number, number];
/** Front, rear. */
export type Two = [number, number];

export interface CornerAnswer {
  /** Change in the load on each tire, N. */
  load_n: Four;
  /** How far each damper goes in, mm. */
  damper_mm: Four;
  /** Force in each drop link of a bar, N. The two ends pull equally and opposite. */
  link_n: Two;
  /** Body roll against the ground, tires included. Left side up is positive. */
  roll_deg: number;
}
/** N moved from the inside tire to the outside one, per g. They add up to the total. */
export interface Transfer { springs: number; bar: number; links: number; wheels: number; total: number }
export interface BarModel {
  on: boolean;
  /** The sheet says it is connected, and at which settings. */
  known: boolean;
  blades: [BladePos, BladePos];
  /** Drop link force for each mm the left damper goes in more than the right. */
  n_per_mm: number;
}
export interface CornerModel {
  still_n: Four;
  left: CornerAnswer;
  forward: CornerAnswer;
  /** At 20 m/s. */
  air: CornerAnswer;
  transfer: [Transfer, Transfer];
  bars: [BarModel, BarModel];
  /** Roll moment the springs and bars hold together, N·m per g. */
  held_nm: number;
  /** Roll moment the springs alone hold for each mm between the dampers, N·m. */
  spring_nm_per_mm: Two;
  /** Each spring's own rate, and what it carries with the car standing. */
  spring_n_per_mm: Four;
  spring_still_n: Four;
}

const IN = 0.0254, LB_N = 4.4482216, LB_KG = 0.45359237, G = 9.80665;
const FT = 0.3048;
/** The wheels' own weight sits at axle height: half a 16 in tire. */
const AXLE_H = 7.96 * IN;

function solve(m: number[][], b: number[]): number[] {
  const n = b.length, a = m.map((r, i) => [...r, b[i]!]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(a[r]![i]!) > Math.abs(a[p]![i]!)) p = r;
    [a[i], a[p]] = [a[p]!, a[i]!];
    for (let r = 0; r < n; r++) if (r !== i) { const k = a[r]![i]! / a[i]![i]!; for (let c = i; c <= n; c++) a[r]![c]! -= k * a[i]![c]!; }
  }
  return a.map((r, i) => r[n]! / r[i]!);
}

export interface CornerOptions {
  /** Settings to use where the sheet leaves them open: [left, right]. */
  front?: [BladePos, BladePos];
  rear?: [BladePos, BladePos];
}
/** The car as this setup has it, over the car model's fixed numbers. */
export function cornerModel(s: Setup, base: RideRollInputs = SDM26_BASELINE, o: CornerOptions = {}): CornerModel {
  const i = setupToRideRollInputs(s, base), c = s.corners;
  const four = <T,>(f: (k: 0 | 1 | 2 | 3) => T): [T, T, T, T] => [f(0), f(1), f(2), f(3)];
  const both = <T,>(f: (axle: 0 | 1) => T): [T, T] => [f(0), f(1)];
  const corner = [c.fl, c.fr, c.rl, c.rr] as const;

  const mass = (i.carWeight + i.driverWeight) * LB_KG;
  const share = [i.frontWeightDist, 1 - i.frontWeightDist] as const;
  const wheels = [i.frontUnsprung * LB_KG, (i.totalUnsprung - i.frontUnsprung) * LB_KG] as const;
  const body = mass - wheels[0] - wheels[1];
  // The measured height is the whole car's. Without its wheels the rest sits higher.
  const bodyH = (mass * i.cgHeight * IN - (wheels[0] + wheels[1]) * AXLE_H) / body;
  const track = [i.frontTrack * IN, i.rearTrack * IN] as const, base_m = i.wheelbase * IN;
  const rc = [i.frontRollCenterH * IN, i.rearRollCenterH * IN] as const;
  const mr = [i.frontMotionRatio, i.rearMotionRatio] as const;
  const x = [base_m * share[1], -base_m * share[0]] as const;
  const rate = four((k) => { const a = k >> 1 as 0 | 1; return ((corner[k].spring_lbs_in ?? (a ? i.rearSpringRate : i.frontSpringRate)) * LB_N / IN) * mr[a] ** 2; });
  const tire = i.tireStiffness * LB_N / IN;

  const bars = both((a): BarModel => {
    const l = a ? c.rl.arb_setting : c.fl.arb_setting, r = a ? c.rr.arb_setting : c.fr.arb_setting;
    const link = a ? s.chassis.arb_rear : s.chassis.arb_front;
    const on = a ? i.rearArbConnected : i.frontArbConnected;
    const said = a ? [i.rearArbLeft, i.rearArbRight] as const : [i.frontArbLeft, i.frontArbRight] as const;
    const open = a ? o.rear : o.front;
    const blades: [BladePos, BladePos] = [l == null && r == null && open ? open[0] : l == null && r != null ? said[1] : said[0], l == null && r == null && open ? open[1] : r == null && l != null ? said[0] : said[1]];
    const axle = a ? "rear" : "front";
    return { on, known: !!link && (!on || l != null || r != null), blades, n_per_mm: on ? arbCombinedLinearNmm(...blades, axle) / TORSION_BAR[axle].motionRatio / mr[a] : 0 };
  });
  const barMr = [TORSION_BAR.front.motionRatio, TORSION_BAR.rear.motionRatio] as const;
  /** N in the link per metre between the two wheels, and what that is at a wheel. */
  const barK = both((a) => bars[a].n_per_mm * 1000 * mr[a]);

  // Unknowns: body up, roll (left up), nose down, then each wheel up, m and rad.
  // How far a corner is squeezed: its wheel's rise less the body's rise there.
  const squeeze = four((k) => {
    const v = Array<number>(7).fill(0), a = k >> 1;
    v[0] = -1; v[1] = (k % 2 ? 1 : -1) * track[a]! / 2; v[2] = x[a]!; v[3 + k] = 1;
    return v;
  });
  const m = Array.from({ length: 7 }, () => Array<number>(7).fill(0));
  const add = (v: number[], k: number) => v.forEach((p, r) => v.forEach((q, col) => { m[r]![col]! += k * p * q; }));
  for (let k = 0; k < 4; k++) { add(squeeze[k]!, rate[k]!); m[3 + k]![3 + k]! += tire; }
  for (const a of [0, 1] as const) add(squeeze[2 * a]!.map((v, n) => v - squeeze[2 * a + 1]![n]!), barK[a] / barMr[a]);

  const answer = (up: number, roll: number, nose: number, direct: Four): CornerAnswer => {
    const q = solve(m, [up, roll, nose, ...direct.map((v) => -v)]);
    const sq = squeeze.map((v) => v.reduce((t, n, j) => t + n * q[j]!, 0));
    return {
      load_n: four((k) => -tire * q[3 + k]!),
      damper_mm: four((k) => sq[k]! * mr[k >> 1 as 0 | 1] * 1000),
      link_n: both((a) => Math.abs(barK[a] * (sq[2 * a]! - sq[2 * a + 1]!))),
      roll_deg: (q[1]! * 180) / Math.PI,
    };
  };
  const linkPart = both((a) => (body * share[a] * G * rc[a]) / track[a]), wheelPart = both((a) => (wheels[a] * G * AXLE_H) / track[a]);
  const across = both((a) => linkPart[a] + wheelPart[a]);
  const axisH = rc[0] * share[0] + rc[1] * share[1];
  const held_nm = body * G * (bodyH - axisH);
  const left = answer(0, held_nm, 0, [-across[0], across[0], -across[1], across[1]]);
  const pitchH = i.pitchCenterH * IN, along = ((body * pitchH + (wheels[0] + wheels[1]) * AXLE_H) * G) / base_m / 2;
  const forward = answer(0, 0, -body * G * (bodyH - pitchH), [-along, -along, along, along]);
  const down = 0.5 * i.coeffLift * i.frontalArea * FT ** 2 * i.airDensity * (LB_KG / FT ** 3) * 400;
  const air = answer(-down, 0, down * (i.frontDownforceDist * x[0] + (1 - i.frontDownforceDist) * x[1]), [0, 0, 0, 0]);

  const w = corner.map((k) => k.corner_weight_lbs);
  const still_n = w.every((v) => v != null && v > 0) ? four((k) => w[k]! * LB_N) : four((k) => (mass * G * share[k >> 1 as 0 | 1]) / 2);
  const transfer = both((a): Transfer => {
    const total = (left.load_n[2 * a + 1 as 1 | 3] - left.load_n[2 * a as 0 | 2]) / 2;
    const bar = left.link_n[a] / barMr[a];
    return { links: linkPart[a], wheels: wheelPart[a], bar, springs: total - bar - linkPart[a] - wheelPart[a], total };
  });
  const spring_nm_per_mm = both((a) => { const k = (rate[2 * a]! + rate[2 * a + 1]!) / 2; return (k * track[a]) / 2 / mr[a] / 1000; });
  const spring_n_per_mm = four((k) => rate[k]! / mr[k >> 1 as 0 | 1] ** 2 / 1000);
  const spring_still_n = four((k) => { const a = k >> 1 as 0 | 1; return Math.max(0, still_n[k]! - (wheels[a] * G) / 2) / mr[a]; });
  return { still_n, left, forward, air, transfer, bars, held_nm, spring_nm_per_mm, spring_n_per_mm, spring_still_n };
}
