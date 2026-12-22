// Ride/Roll optimization layer — a modular sweep + target engine, in the spirit
// of the CFD module's parameter/objective/sweep model. Pure + dependency-free.
//
// Two levels:
//   1. OUTER sweep over continuous setup params (springs, motion ratios, roll
//      centers, pitch center). These tune pitch gradient (ARB-independent) and
//      set the baseline the ARB adjusts around.
//   2. INNER ARB envelope — for each outer config, enumerate the (fixed) blade
//      table to find the ACHIEVABLE range of roll gradient + RSD + roll stiffness.
//
// Targets are then evaluated against that envelope: "pitch gradient = X",
// "roll-gradient adjustability must cover [a,b]", "RSD reachable in [x,y] while
// roll gradient is in [a,b]", etc. Everything below is data-driven so the UI can
// let the user spec one or many swept params and one or many targets.

import { computeRideRoll, type RideRollInputs } from "./rideroll";
import { minClearanceOverGG } from "./aero";
import type { BladePos } from "./arb";

// ─────────────────────────────────────────────────────────────────────────────
// Swept setup parameters (the OUTER grid)
// ─────────────────────────────────────────────────────────────────────────────

// Only the continuous setup knobs are sweepable here; ARB blades are handled by
// the envelope, weights/track/aero stay fixed on the base input.
export type SweepPath =
  | "frontSpringRate" | "rearSpringRate"
  | "frontMotionRatio" | "rearMotionRatio"
  | "frontRollCenterH" | "rearRollCenterH"
  | "pitchCenterH" | "cgHeight";

export interface SweepParamMeta {
  path: SweepPath;
  label: string;
  unit: string;
  suggestedMin: number;
  suggestedMax: number;
  step: number;
}

// Schema the UI renders (mirrors CFD's ParameterMeta[]). Suggested ranges are
// sensible FSAE bounds around the SDM26 baseline; the user overrides per study.
export const SWEEP_PARAMS: SweepParamMeta[] = [
  { path: "frontSpringRate", label: "Front Spring Rate", unit: "lb/in", suggestedMin: 150, suggestedMax: 300, step: 10 },
  { path: "rearSpringRate", label: "Rear Spring Rate", unit: "lb/in", suggestedMin: 150, suggestedMax: 300, step: 10 },
  { path: "frontMotionRatio", label: "Front Motion Ratio", unit: "", suggestedMin: 1.0, suggestedMax: 1.3, step: 0.02 },
  { path: "rearMotionRatio", label: "Rear Motion Ratio", unit: "", suggestedMin: 1.0, suggestedMax: 1.2, step: 0.02 },
  { path: "frontRollCenterH", label: "Front Roll Center H", unit: "in", suggestedMin: 0.0, suggestedMax: 2.5, step: 0.1 },
  { path: "rearRollCenterH", label: "Rear Roll Center H", unit: "in", suggestedMin: 0.0, suggestedMax: 2.5, step: 0.1 },
  { path: "pitchCenterH", label: "Pitch Center H", unit: "in", suggestedMin: 0.5, suggestedMax: 3.0, step: 0.1 },
  { path: "cgHeight", label: "CG Height", unit: "in", suggestedMin: 9.5, suggestedMax: 13.0, step: 0.25 },
];

// One row of the parameter panel. `enabled` off → param stays at the base value.
// A single value is expressed as min === max (step ignored).
export interface SweepParam {
  path: SweepPath;
  enabled: boolean;
  min: number;
  max: number;
  step: number;
}

/** Discrete values a swept param expands to (inclusive of max, guarded). */
export function expandValues(p: SweepParam): number[] {
  if (p.max <= p.min || p.step <= 0) return [p.min];
  const out: number[] = [];
  const n = Math.floor((p.max - p.min) / p.step + 1e-9);
  for (let i = 0; i <= n; i++) out.push(+(p.min + i * p.step).toFixed(6));
  if (out[out.length - 1]! < p.max - 1e-9) out.push(p.max);
  return out;
}

export type ConfigOverride = Partial<Record<SweepPath, number>>;

/** Cartesian product of the enabled sweeps → one override per outer config. */
export function buildConfigs(sweeps: SweepParam[]): ConfigOverride[] {
  const active = sweeps.filter((s) => s.enabled);
  let configs: ConfigOverride[] = [{}];
  for (const s of active) {
    const vals = expandValues(s);
    const next: ConfigOverride[] = [];
    for (const c of configs) for (const v of vals) next.push({ ...c, [s.path]: v });
    configs = next;
  }
  return configs;
}

/** Config count without materializing them — for guarding against explosion. */
export function countConfigs(sweeps: SweepParam[]): number {
  return sweeps.filter((s) => s.enabled).reduce((n, s) => n * expandValues(s).length, 1);
}

// ─────────────────────────────────────────────────────────────────────────────
// ARB adjustability envelope (the INNER enumeration)
// ─────────────────────────────────────────────────────────────────────────────

export interface Range { min: number; max: number }

// Combined ARB stiffness is symmetric in left/right blade, so the canonical
// L ≤ R pairs (28 of them) cover every distinct stiffness state per axle.
const BLADE_PAIRS: [BladePos, BladePos][] = (() => {
  const out: [BladePos, BladePos][] = [];
  for (let l = 1; l <= 7; l++) for (let r = l; r <= 7; r++) out.push([l as BladePos, r as BladePos]);
  return out;
})();

export interface ArbSample {
  front: [BladePos, BladePos];
  rear: [BladePos, BladePos];
  rollGradient: number; // deg/g, with tire
  rsd: number; // 0–1, front share (no tire)
  rsdTire: number; // 0–1, front share (with tire)
  rollStiffness: number; // lb·in/deg, front + rear total
  minAeroClearance: number; // in, worst over friction ellipse (NaN if not computed)
}

export interface ArbEnvelope {
  samples: ArbSample[];
  rollGradient: Range;
  rsd: Range;
  rsdTire: Range;
  rollStiffness: Range;
  minAeroClearance: Range | null; // null when aero wasn't requested
}

const span = (vals: number[]): Range => ({ min: Math.min(...vals), max: Math.max(...vals) });

/**
 * Sweep the ARB blade table for a fixed setup config and return the achievable
 * envelope of roll gradient, RSD (with/without tire), roll stiffness, and —
 * when `opts.aero` — the worst aero clearance over the friction ellipse. 784
 * canonical states. Aero is opt-in because the per-sample g-g sweep adds cost.
 */
export function arbEnvelope(base: RideRollInputs, opts: { aero?: boolean } = {}): ArbEnvelope {
  const samples: ArbSample[] = [];
  for (const front of BLADE_PAIRS) {
    for (const rear of BLADE_PAIRS) {
      const r = computeRideRoll({
        ...base,
        frontArbLeft: front[0], frontArbRight: front[1],
        rearArbLeft: rear[0], rearArbRight: rear[1],
      });
      samples.push({
        front, rear,
        rollGradient: r.rollGradientTire,
        rsd: r.rollStiffDist,
        rsdTire: r.rollStiffDistTire,
        rollStiffness: r.frontRollRate + r.rearRollRate,
        minAeroClearance: opts.aero ? minClearanceOverGG(base, r, base.passFailSpeed) : NaN,
      });
    }
  }
  return {
    samples,
    rollGradient: span(samples.map((s) => s.rollGradient)),
    rsd: span(samples.map((s) => s.rsd)),
    rsdTire: span(samples.map((s) => s.rsdTire)),
    rollStiffness: span(samples.map((s) => s.rollStiffness)),
    minAeroClearance: opts.aero ? span(samples.map((s) => s.minAeroClearance)) : null,
  };
}

/** RSD (or any metric) reachable while roll gradient sits inside a band. */
export function metricRangeWhileRollGradientIn(
  env: ArbEnvelope,
  band: [number, number],
  metric: (s: ArbSample) => number,
): Range | null {
  const inBand = env.samples.filter((s) => s.rollGradient >= band[0] && s.rollGradient <= band[1]);
  if (inBand.length === 0) return null;
  return span(inBand.map(metric));
}

// ─────────────────────────────────────────────────────────────────────────────
// Targets (modular: any metric × constraint × scope)
// ─────────────────────────────────────────────────────────────────────────────

export type Metric =
  | "rollGradient" | "rsd" | "rsdTire" | "pitchGradient" | "rollStiffness" | "minAeroClearance";

export type TargetKind =
  | { kind: "range"; min: number; max: number } // achievable value lands inside [min,max]
  | { kind: "value"; value: number; tol: number } // value reachable within ±tol
  | { kind: "cover"; min: number; max: number } // adjustability SPANS [min,max]
  | { kind: "atLeast"; value: number }
  | { kind: "atMost"; value: number };

export type TargetScope =
  | { over: "config" } // ARB-independent scalar (pitch gradient)
  | { over: "arbRange" } // across the full ARB envelope (min/max)
  | { over: "arbBand"; rollGradient: [number, number] }; // metric reachable while RG ∈ band

export interface Target {
  id: string;
  metric: Metric;
  kind: TargetKind;
  scope: TargetScope;
  weight: number;
}

export interface TargetResult {
  target: Target;
  achieved: number | Range | null; // scalar (config scope) or reachable range
  pass: boolean;
  margin: number; // raw signed distance (≥0 slack when passing, <0 when failing)
  normMargin: number; // margin ÷ metric scale — comparable across metrics
  note: string;
}

// Characteristic scale per metric (≈ "one meaningful step"), used to normalize
// margins so a roll-stiffness target (thousands of lb·in/deg) and a roll-gradient
// target (hundredths of deg/g) contribute comparably to the weighted score.
export const METRIC_SCALE: Record<Metric, number> = {
  rollGradient: 0.1, // deg/g
  rsd: 0.05, // 5 % distribution
  rsdTire: 0.05,
  pitchGradient: 0.1, // deg/g
  rollStiffness: 2000, // lb·in/deg
  minAeroClearance: 0.25, // in
};

const metricOfSample = (m: Metric) => (s: ArbSample): number =>
  m === "rollGradient" ? s.rollGradient
    : m === "rsd" ? s.rsd
    : m === "rsdTire" ? s.rsdTire
    : m === "minAeroClearance" ? s.minAeroClearance
    : s.rollStiffness;

// Distance-to-satisfaction for a constraint applied to a scalar value.
function scoreScalar(kind: TargetKind, v: number): { pass: boolean; margin: number } {
  switch (kind.kind) {
    case "range": return { pass: v >= kind.min && v <= kind.max, margin: Math.min(v - kind.min, kind.max - v) };
    case "value": return { pass: Math.abs(v - kind.value) <= kind.tol, margin: kind.tol - Math.abs(v - kind.value) };
    case "atLeast": return { pass: v >= kind.value, margin: v - kind.value };
    case "atMost": return { pass: v <= kind.value, margin: kind.value - v };
    case "cover": return { pass: false, margin: -Infinity }; // cover needs a range, not a scalar
  }
}

export function evaluateTarget(
  t: Target,
  env: ArbEnvelope,
  pitchGradient: number,
): TargetResult {
  // Build with the raw margin, then normalize by `scaleMetric` at the single
  // exit so margins are comparable across metrics in the weighted score.
  const done = (
    achieved: number | Range | null,
    pass: boolean,
    margin: number,
    note: string,
    scaleMetric: Metric = t.metric,
  ): TargetResult => ({
    target: t, achieved, pass, margin, note,
    normMargin: margin / METRIC_SCALE[scaleMetric],
  });

  // Config-scope: ARB-independent scalar (pitch gradient).
  if (t.scope.over === "config") {
    const v = pitchGradient; // only pitchGradient is config-scoped today
    const { pass, margin } = scoreScalar(t.kind, v);
    return done(v, pass, margin, `${v.toFixed(3)}`);
  }

  // Otherwise we work over a reachable RANGE of the metric.
  let reach: Range | null;
  if (t.scope.over === "arbRange") {
    reach = t.metric === "rollGradient" ? env.rollGradient
      : t.metric === "rsd" ? env.rsd
      : t.metric === "rsdTire" ? env.rsdTire
      : t.metric === "rollStiffness" ? env.rollStiffness
      : t.metric === "minAeroClearance" ? env.minAeroClearance
      : null;
  } else {
    reach = metricRangeWhileRollGradientIn(env, t.scope.rollGradient, metricOfSample(t.metric));
  }

  if (!reach) {
    if (t.scope.over !== "arbBand") {
      // arbRange metric with no data (e.g. an aero target but aero wasn't
      // computed) — treat as a hard miss without crashing the run.
      return done(null, false, -1, "metric unavailable");
    }
    // arbBand unreachable: the requested roll-gradient band lies outside the ARB
    // envelope. Penalize by the gap to the achievable envelope (finite) so
    // configs still rank by how close they get to making the band reachable.
    // The gap is a roll-gradient distance, so normalize by that metric's scale.
    const band = t.scope.rollGradient;
    const { min: lo, max: hi } = env.rollGradient;
    const gap = band[0] > hi ? band[0] - hi : lo - band[1];
    return done(null, false, -gap, `band outside RG [${lo.toFixed(2)}, ${hi.toFixed(2)}]`, "rollGradient");
  }

  // "cover": the adjustability must span the requested band.
  if (t.kind.kind === "cover") {
    const pass = reach.min <= t.kind.min && reach.max >= t.kind.max;
    const margin = Math.min(t.kind.min - reach.min, reach.max - t.kind.max);
    return done(reach, pass, margin, `[${reach.min.toFixed(3)}, ${reach.max.toFixed(3)}]`);
  }
  // "value"/"range"/"atLeast"/"atMost": satisfiable if SOME reachable point qualifies.
  const lo = scoreScalar(t.kind, reach.min);
  const hi = scoreScalar(t.kind, reach.max);
  // A target is reachable if either endpoint passes, or (for value/range) the
  // window overlaps the reachable interval.
  let pass = lo.pass || hi.pass;
  if (!pass && (t.kind.kind === "value" || t.kind.kind === "range")) {
    const [wMin, wMax] = t.kind.kind === "value"
      ? [t.kind.value - t.kind.tol, t.kind.value + t.kind.tol]
      : [t.kind.min, t.kind.max];
    pass = reach.min <= wMax && reach.max >= wMin;
  }
  const margin = Math.max(lo.margin, hi.margin);
  return done(reach, pass, margin, `[${reach.min.toFixed(3)}, ${reach.max.toFixed(3)}]`);
}

// ─────────────────────────────────────────────────────────────────────────────
// Study runner
// ─────────────────────────────────────────────────────────────────────────────

export interface ConfigResult {
  params: ConfigOverride;
  pitchGradient: number;
  // ARB-independent scalars for the display columns.
  frontRideFreq: number;
  rearRideFreq: number;
  frontWheelRate: number;
  rearWheelRate: number;
  envelope: ArbEnvelope;
  targets: TargetResult[];
  feasible: boolean; // every target passes
  score: number; // Σ weight·normMargin (higher = more robust); always finite
}

export interface StudyResult {
  configs: ConfigResult[]; // sorted: feasible first, then by score
  total: number;
  feasibleCount: number;
}

export interface StudyLimits { maxConfigs: number }
export const DEFAULT_LIMITS: StudyLimits = { maxConfigs: 5000 };

/** One configuration, scored. */
function evaluateConfig(base: RideRollInputs, params: ConfigOverride, targets: Target[], needAero: boolean): ConfigResult {
  const inputs = { ...base, ...params };
  const rr = computeRideRoll(inputs); // ARB-independent scalars + pitch
  const envelope = arbEnvelope(inputs, { aero: needAero });
  const tr = targets.map((t) => evaluateTarget(t, envelope, rr.pitchGradientTire));
  return {
    params,
    pitchGradient: rr.pitchGradientTire,
    frontRideFreq: rr.frontRideFreq, rearRideFreq: rr.rearRideFreq,
    frontWheelRate: rr.frontWheelRate, rearWheelRate: rr.rearWheelRate,
    // The samples are only needed for scoring; thousands of configs would hold on to millions of them.
    envelope: { ...envelope, samples: [] }, targets: tr,
    feasible: tr.every((r) => r.pass),
    // Margins are each divided by their METRIC_SCALE, so no metric dominates by having large units.
    score: tr.reduce((a, r) => a + r.target.weight * r.normMargin, 0),
  };
}

/** Sweep, score and rank. Hands the thread back every few milliseconds, and stops when `signal` says so. */
export async function runStudy(
  base: RideRollInputs, sweeps: SweepParam[], targets: Target[],
  o: { limits?: StudyLimits; onProgress?: (done: number, total: number) => void; signal?: AbortSignal } = {},
): Promise<StudyResult> {
  const cap = (o.limits ?? DEFAULT_LIMITS).maxConfigs;
  if (countConfigs(sweeps) > cap) throw new Error(`That is ${countConfigs(sweeps)} combinations. The most is ${cap}.`);
  const overrides = buildConfigs(sweeps);
  // Only pay for the per-sample g-g aero sweep when a target needs it.
  const needAero = targets.some((t) => t.metric === "minAeroClearance");
  const configs: ConfigResult[] = [];
  let last = performance.now();
  for (const params of overrides) {
    configs.push(evaluateConfig(base, params, targets, needAero));
    if (performance.now() - last > 24) {
      o.onProgress?.(configs.length, overrides.length);
      await new Promise((r) => setTimeout(r, 0));
      if (o.signal?.aborted) throw new DOMException("Stopped", "AbortError");
      last = performance.now();
    }
  }
  configs.sort((a, b) => (a.feasible !== b.feasible ? (a.feasible ? -1 : 1) : b.score - a.score));
  return { configs, total: configs.length, feasibleCount: configs.filter((c) => c.feasible).length };
}

// ─────────────────────────────────────────────────────────────────────────────
// Display columns — what the user can surface in the results grid
// ─────────────────────────────────────────────────────────────────────────────

export interface DisplayColumn {
  key: string;
  label: string;
  unit: string;
  kind: "scalar" | "range";
  digits: number;
  pct?: boolean; // render as percentage (×100)
  get: (c: ConfigResult) => number | Range | null;
}

export const DISPLAY_COLUMNS: DisplayColumn[] = [
  { key: "frontRideFreq", label: "Front ride freq", unit: "Hz", kind: "scalar", digits: 2, get: (c) => c.frontRideFreq },
  { key: "rearRideFreq", label: "Rear ride freq", unit: "Hz", kind: "scalar", digits: 2, get: (c) => c.rearRideFreq },
  { key: "pitchGradient", label: "Pitch gradient", unit: "deg/g", kind: "scalar", digits: 3, get: (c) => c.pitchGradient },
  { key: "frontWheelRate", label: "Front wheel rate", unit: "lb/in", kind: "scalar", digits: 0, get: (c) => c.frontWheelRate },
  { key: "rearWheelRate", label: "Rear wheel rate", unit: "lb/in", kind: "scalar", digits: 0, get: (c) => c.rearWheelRate },
  { key: "rollGradient", label: "Roll gradient", unit: "deg/g", kind: "range", digits: 3, get: (c) => c.envelope.rollGradient },
  { key: "rsd", label: "RSD (no tire)", unit: "%", kind: "range", digits: 1, pct: true, get: (c) => c.envelope.rsd },
  { key: "rsdTire", label: "RSD (w/ tire)", unit: "%", kind: "range", digits: 1, pct: true, get: (c) => c.envelope.rsdTire },
  { key: "rollStiffness", label: "Roll stiffness", unit: "lb·in/°", kind: "range", digits: 0, get: (c) => c.envelope.rollStiffness },
  { key: "minAeroClearance", label: "Min aero clr", unit: "in", kind: "range", digits: 2, get: (c) => c.envelope.minAeroClearance },
];
