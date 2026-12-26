// Bridge between a Setup (sheet) and the ride/roll calculator. A Setup only
// stores tuning knobs (per-corner spring rate + ARB setting, front weight %,
// total weight); the fixed vehicle geometry (motion ratios, roll centers, pitch
// center, CG, tire stiffness, track, wheelbase, unsprung, aero) comes from a
// BASE ride/roll config. Today that base is SDM26_BASELINE; it will become a
// per-vehicle / ARB configuration created in the Ride/Roll Calculator.
//
// This keeps the two tools independent: the sheet never gains non-calculated
// ride/roll inputs, and the calculator never gains setup-only fields — they
// meet only here, where setup tunables override the base.

import {
  SDM26_BASELINE,
  computeRideRoll,
  type RideRollInputs,
  type RideRollResult,
} from "./rideroll";
import type { BladePos } from "./arb";
import type { Setup } from "./types";

const clampBlade = (n: number | null | undefined, fallback: BladePos): BladePos => {
  if (n == null || Number.isNaN(n)) return fallback;
  const r = Math.round(n);
  return (r < 1 ? 1 : r > 7 ? 7 : r) as BladePos;
};

const avg = (a: number | null, b: number | null): number | null => {
  if (a == null && b == null) return null;
  if (a == null) return b;
  if (b == null) return a;
  return (a + b) / 2;
};

/** Overlay a Setup's tuning knobs onto a base ride/roll config. */
export function setupToRideRollInputs(setup: Setup, base: RideRollInputs = SDM26_BASELINE): RideRollInputs {
  const c = setup.corners;
  const frontSpring = avg(c.fl.spring_lbs_in, c.fr.spring_lbs_in);
  const rearSpring = avg(c.rl.spring_lbs_in, c.rr.spring_lbs_in);
  const total = setup.chassis.total_weight_lbs;
  const frontPct = setup.chassis.front_pct;
  return {
    ...base,
    frontSpringRate: frontSpring ?? base.frontSpringRate,
    rearSpringRate: rearSpring ?? base.rearSpringRate,
    frontArbLeft: clampBlade(c.fl.arb_setting, base.frontArbLeft),
    frontArbRight: clampBlade(c.fr.arb_setting, base.frontArbRight),
    rearArbLeft: clampBlade(c.rl.arb_setting, base.rearArbLeft),
    rearArbRight: clampBlade(c.rr.arb_setting, base.rearArbRight),
    frontArbConnected: setup.chassis.arb_front ? setup.chassis.arb_front === "connected" : base.frontArbConnected,
    rearArbConnected: setup.chassis.arb_rear ? setup.chassis.arb_rear === "connected" : base.rearArbConnected,
    frontWeightDist: frontPct != null ? frontPct / 100 : base.frontWeightDist,
    // Setup total weight is assumed to be as-weighed WITH driver; keep the base
    // driver weight so the model's car+driver split still sums to the total.
    carWeight: total != null ? total - base.driverWeight : base.carWeight,
  };
}

/** What a setup sheet says about each roll bar; null where it does not say. */
export function barsOf(s: Setup): Record<"front" | "rear", { on: boolean | null; blade: number | null }> {
  const bar = (link: string | undefined, l: number | null, r: number | null) => ({ on: link ? link === "connected" : null, blade: avg(l, r) });
  const c = s.corners;
  return { front: bar(s.chassis.arb_front, c.fl.arb_setting, c.fr.arb_setting), rear: bar(s.chassis.arb_rear, c.rl.arb_setting, c.rr.arb_setting) };
}

/** Ride/roll result for a Setup (tunables over the base config). */
export function setupRideRoll(setup: Setup, base?: RideRollInputs): RideRollResult {
  return computeRideRoll(setupToRideRollInputs(setup, base));
}
