// Staged Magic Formula fitting — the standard recipe (as used with MFeval /
// OptimumTire on TTC data): fit each force at nominal conditions first, then
// add load, camber and pressure dependence one layer at a time, each stage
// warm-started from the previous one. Staging keeps every sub-problem small
// and well conditioned; fitting all ~100 coefficients at once rarely works.

import { COEFF_BY_NAME, usedBy } from "../coeffs/registry";
import type { ChannelId, TireDataset } from "../data/dataset";
import { mfEval, resolve } from "../model/mf";
import type { MfVariant, TireModel } from "../model/types";
import { stratifiedSample } from "../prep/filter";
import type { Conditions } from "../prep/segment";
import { levenbergMarquardt, type LmResult } from "./lm";

export type Target = "FY0" | "FX0" | "MZ0" | "FY" | "FX" | "MZ" | "MX";
export type SlipSelect = "lateral" | "longitudinal" | "combined";

export interface StageDef {
  id: string;
  label: string;
  target: Target;
  channel: ChannelId;
  slip: SlipSelect;
  only?: { nominalLoad?: boolean; zeroCamber?: boolean; nominalPressure?: boolean };
  needs?: { loads?: number; cambers?: number; pressures?: number };
  params: string[];
  /** Fill starting values from the data before fitting (shape stages). */
  seed?: "fy" | "fx" | "mz";
  explain: string;
}

// prettier-ignore
export const STAGES: StageDef[] = [
  { id: "fy-shape", label: "Fy · shape at nominal load", target: "FY0", channel: "FY", slip: "lateral", only: { nominalLoad: true, zeroCamber: true, nominalPressure: true },
    params: ["PCY1", "PDY1", "PEY1", "PKY1", "PHY1", "PVY1"], seed: "fy",
    explain: "Pure cornering at FNOMIN, zero camber, nominal pressure. Fixes the basic Fy–α curve: peak friction (PDY1), cornering stiffness (PKY1), shape (PCY1) and fall-off (PEY1), plus small offsets." },
  { id: "fy-load", label: "Fy · load dependence", target: "FY0", channel: "FY", slip: "lateral", only: { zeroCamber: true, nominalPressure: true }, needs: { loads: 2 },
    params: ["PCY1", "PDY1", "PDY2", "PEY1", "PEY2", "PKY1", "PKY2", "PHY1", "PHY2", "PVY1", "PVY2"],
    explain: "All loads at zero camber. Adds load sensitivity: μy falling with load (PDY2), the load where cornering stiffness peaks (PKY2) and how shape and offsets change with load." },
  { id: "fy-camber", label: "Fy · camber", target: "FY0", channel: "FY", slip: "lateral", only: { nominalPressure: true }, needs: { cambers: 2 },
    params: ["PDY3", "PEY3", "PEY4", "PEY5", "PKY3", "PKY6", "PKY7", "PHY3", "PVY3", "PVY4"],
    explain: "All loads and cambers. Camber thrust (PKY6/7 in MF6.x, PVY3/4), camber's effect on peak grip (PDY3) and on stiffness (PKY3), and curve asymmetry (PEY3/4)." },
  { id: "fy-pressure", label: "Fy · pressure", target: "FY0", channel: "FY", slip: "lateral", needs: { pressures: 2 },
    params: ["PPY1", "PPY2", "PPY3", "PPY4", "PPY5"],
    explain: "All pressures. How cornering stiffness (PPY1/2), peak grip (PPY3/4) and camber stiffness (PPY5) change away from NOMPRES. MF6.x only." },
  { id: "mz-pure", label: "Mz · trail and residual torque", target: "MZ0", channel: "MZ", slip: "lateral", only: { zeroCamber: true, nominalPressure: true },
    params: ["QBZ1", "QBZ2", "QBZ3", "QCZ1", "QDZ1", "QDZ2", "QDZ6", "QDZ7", "QEZ1", "QEZ2", "QEZ3", "QEZ4", "QHZ1", "QHZ2", "QBZ9", "QBZ10"], seed: "mz",
    explain: "Aligning moment = −pneumatic trail × Fy + residual torque. Fits how big the trail is (QDZ1/2), how fast it collapses with slip (QBZ*, QCZ1, QEZ*) and offsets. Needs the Fy stages first." },
  { id: "mz-camber", label: "Mz · camber", target: "MZ0", channel: "MZ", slip: "lateral", only: { nominalPressure: true }, needs: { cambers: 2 },
    params: ["QBZ4", "QBZ5", "QBZ6", "QDZ3", "QDZ4", "QDZ8", "QDZ9", "QDZ10", "QDZ11", "QEZ5", "QHZ3", "QHZ4"],
    explain: "Camber effects on trail and the camber-induced residual torque." },
  { id: "mz-pressure", label: "Mz · pressure", target: "MZ0", channel: "MZ", slip: "lateral", needs: { pressures: 2 },
    params: ["PPZ1", "PPZ2"],
    explain: "Pressure effect on trail (PPZ1) and camber torque (PPZ2). MF6.x only." },
  { id: "fx-shape", label: "Fx · shape at nominal load", target: "FX0", channel: "FX", slip: "longitudinal", only: { nominalLoad: true, zeroCamber: true, nominalPressure: true },
    params: ["PCX1", "PDX1", "PEX1", "PEX4", "PKX1", "PHX1", "PVX1"], seed: "fx",
    explain: "Pure drive/brake at FNOMIN, zero slip angle and camber. Fixes the Fx–κ curve: peak μx (PDX1), slip stiffness (PKX1), shape and drive/brake asymmetry (PEX4)." },
  { id: "fx-load", label: "Fx · load dependence", target: "FX0", channel: "FX", slip: "longitudinal", only: { zeroCamber: true, nominalPressure: true }, needs: { loads: 2 },
    params: ["PCX1", "PDX1", "PDX2", "PEX1", "PEX2", "PEX3", "PEX4", "PKX1", "PKX2", "PKX3", "PHX1", "PHX2", "PVX1", "PVX2"],
    explain: "All loads. μx load sensitivity (PDX2) and slip stiffness vs load (PKX2/3)." },
  { id: "fx-camber", label: "Fx · camber", target: "FX0", channel: "FX", slip: "longitudinal", only: { nominalPressure: true }, needs: { cambers: 2 },
    params: ["PDX3"],
    explain: "Camber's effect on peak μx." },
  { id: "fx-pressure", label: "Fx · pressure", target: "FX0", channel: "FX", slip: "longitudinal", needs: { pressures: 2 },
    params: ["PPX1", "PPX2", "PPX3", "PPX4"],
    explain: "Pressure effect on slip stiffness and μx. MF6.x only." },
  { id: "fx-combined", label: "Fx · combined slip", target: "FX", channel: "FX", slip: "combined",
    params: ["RBX1", "RBX2", "RBX3", "RCX1", "REX1", "REX2", "RHX1"],
    explain: "Drive/brake at non-zero slip angle: how much slip angle eats into Fx (the Gxα weighting). Needs the pure Fx stages first." },
  { id: "fy-combined", label: "Fy · combined slip", target: "FY", channel: "FY", slip: "combined",
    params: ["RBY1", "RBY2", "RBY3", "RBY4", "RCY1", "REY1", "REY2", "RHY1", "RHY2", "RVY1", "RVY2", "RVY3", "RVY4", "RVY5", "RVY6"],
    explain: "How much slip ratio eats into Fy (Gyκ) and the κ-induced side force Svyκ." },
  { id: "mz-combined", label: "Mz · combined slip", target: "MZ", channel: "MZ", slip: "combined",
    params: ["SSZ1", "SSZ2", "SSZ3", "SSZ4"],
    explain: "The moment arm of Fx in the aligning moment under combined slip." },
  { id: "mx", label: "Mx · overturning moment", target: "MX", channel: "MX", slip: "lateral",
    params: ["QSX1", "QSX2", "QSX3", "QSX12", "QSX13", "QSX14"],
    explain: "Overturning moment from camber and side force." },
];

export const STAGE_BY_ID: ReadonlyMap<string, StageDef> = new Map(STAGES.map((s) => [s.id, s]));

/** Parameters of a stage that the variant actually uses. */
export function stageParams(def: StageDef, variant: MfVariant): string[] {
  return def.params.filter((p) => {
    const info = COEFF_BY_NAME.get(p);
    return info ? usedBy(info, variant) : false;
  });
}

/** Default fit bounds: hard limits, else the typical band widened 2× on each
 *  side (sign-symmetric for |value|-typed coefficients). */
export function defaultBounds(name: string): [number, number] {
  const info = COEFF_BY_NAME.get(name);
  let lo = -1e6;
  let hi = 1e6;
  if (info?.typical) {
    const [a, b] = info.typical;
    const w = Math.max(b - a, Math.abs(b), 1e-3);
    if (info.absTypical) {
      lo = -(b + 2 * w);
      hi = b + 2 * w;
    } else {
      lo = a - 2 * w;
      hi = b + 2 * w;
    }
  }
  if (info?.hard) {
    lo = Math.max(lo, info.hard[0]);
    hi = Math.min(hi, info.hard[1]);
  }
  return [lo, hi];
}

// ── data selection ─────────────────────────────────────────────────────────

const DEG = Math.PI / 180;

function nearestLevel(levels: number[], target: number): number {
  let best = -1;
  let bd = Infinity;
  levels.forEach((l, k) => {
    const d = Math.abs(l - target);
    if (d < bd) {
      bd = d;
      best = k;
    }
  });
  return best;
}

export interface StagePlan {
  ok: boolean;
  reason?: string;
  /** Usable, but something about the points is worth knowing. */
  note?: string;
  /** Candidate sample indices (before decimation). */
  indices: Int32Array;
  params: string[];
  levels: { loads: number; cambers: number; pressures: number };
}

/** Which points a stage takes from a dataset. `only` overrides the stage's
 *  own restrictions (nominal load / zero camber / nominal pressure), so a fit
 *  step can use exactly the collection the user built. */
export function planStage(def: StageDef, ds: TireDataset, cond: Conditions, model: TireModel, onlyOverride?: StageDef["only"]): StagePlan {
  const only = onlyOverride ?? def.only;
  const params = stageParams(def, model.variant);
  const empty = { ok: false, indices: new Int32Array(), params, levels: { loads: 0, cambers: 0, pressures: 0 } };
  if (params.length === 0) return { ...empty, reason: `Not part of ${model.variant === "mf52" ? "MF5.2" : "MF6.x"}.` };
  const y = ds.ch[def.channel];
  if (!y) return { ...empty, reason: `The data has no ${def.channel} channel.` };
  const kindWanted = def.slip === "lateral" ? 0 : def.slip === "longitudinal" ? 1 : 2;
  const c = model.coeffs;
  const fzK = only?.nominalLoad ? nearestLevel(cond.fz.levels, c.FNOMIN ?? 1100) : -1;
  const iaK = only?.zeroCamber && cond.ia ? nearestLevel(cond.ia.levels, 0) : -1;
  if (iaK >= 0 && cond.ia && Math.abs(cond.ia.levels[iaK]) > 1 * DEG) return { ...empty, reason: "No zero-camber data." };
  const pK = only?.nominalPressure && cond.p && c.NOMPRES ? nearestLevel(cond.p.levels, c.NOMPRES) : -1;

  const idx: number[] = [];
  const seenFz = new Set<number>();
  const seenIa = new Set<number>();
  const seenP = new Set<number>();
  for (let i = 0; i < ds.n; i++) {
    if (cond.bin[i] === "" || cond.kind[i] !== kindWanted || !Number.isFinite(y[i])) continue;
    const f = cond.fz.labels[i];
    const g = cond.ia ? cond.ia.labels[i] : 0;
    const q = cond.p ? cond.p.labels[i] : 0;
    if (fzK >= 0 && f !== fzK) continue;
    if (iaK >= 0 && g !== iaK) continue;
    if (pK >= 0 && q !== pK) continue;
    idx.push(i);
    seenFz.add(f);
    seenIa.add(g);
    seenP.add(q);
  }
  const levels = { loads: seenFz.size, cambers: seenIa.size, pressures: seenP.size };
  const plan: StagePlan = { ok: true, indices: Int32Array.from(idx), params, levels };
  if (model.variant === "mf52" && levels.pressures > 1) plan.note = `MF5.2 has no pressure terms, so ${levels.pressures} pressures are fitted together as if they were one. Keep a single pressure in the processed data to fit just that one.`;
  const need = def.needs ?? {};
  if (idx.length < Math.max(30, 4 * params.length)) return { ...plan, ok: false, reason: `Only ${idx.length} usable ${def.slip} points.` };
  // A channel that's present but flat (e.g. MX logged as zeros) has nothing to fit.
  let lo = Infinity;
  let hi = -Infinity;
  for (const i of idx) {
    if (y[i] < lo) lo = y[i];
    if (y[i] > hi) hi = y[i];
  }
  if (!(hi - lo > 1e-6)) return { ...plan, ok: false, reason: `${def.channel} is constant in this data (not measured?).` };
  if (need.loads && levels.loads < need.loads) return { ...plan, ok: false, reason: `Needs ≥ ${need.loads} load levels (found ${levels.loads}).` };
  if (need.cambers && levels.cambers < need.cambers) return { ...plan, ok: false, reason: `Needs ≥ ${need.cambers} camber levels (found ${levels.cambers}).` };
  if (need.pressures && levels.pressures < need.pressures) return { ...plan, ok: false, reason: `Needs ≥ ${need.pressures} pressure levels (found ${levels.pressures}).` };
  return plan;
}

// ── evaluation ─────────────────────────────────────────────────────────────

export interface FitData {
  n: number;
  Fz: Float64Array;
  kappa: Float64Array;
  alpha: Float64Array;
  gamma: Float64Array;
  p: Float64Array;
  Vx: Float64Array;
  y: Float64Array;
  scale: Float64Array;
  bin: string[];
  /** Original dataset index of each point. */
  src: Int32Array;
}

export function gatherData(def: StageDef, ds: TireDataset, cond: Conditions, idx: ArrayLike<number>, model: TireModel): FitData {
  const n = idx.length;
  const c = model.coeffs;
  const Fz0 = c.FNOMIN ?? 1100;
  const pDefault = c.INFLPRES ?? c.NOMPRES ?? NaN;
  const vDefault = c.LONGVL ?? 11.1;
  const f = (id: ChannelId, i: number, def: number) => {
    const col = ds.ch[id];
    const v = col ? col[i] : NaN;
    return Number.isFinite(v) ? v : def;
  };
  const d: FitData = {
    n,
    Fz: new Float64Array(n), kappa: new Float64Array(n), alpha: new Float64Array(n), gamma: new Float64Array(n),
    p: new Float64Array(n), Vx: new Float64Array(n), y: new Float64Array(n), scale: new Float64Array(n),
    bin: new Array(n), src: Int32Array.from(idx),
  };
  for (let j = 0; j < n; j++) {
    const i = idx[j];
    d.Fz[j] = f("FZ", i, Fz0);
    d.kappa[j] = f("SL", i, 0);
    d.alpha[j] = f("SA", i, 0);
    d.gamma[j] = f("IA", i, 0);
    d.p[j] = f("P", i, pDefault);
    d.Vx[j] = f("V", i, vDefault);
    d.y[j] = ds.ch[def.channel]![i];
    d.scale[j] = Math.max(d.Fz[j], 0.2 * Fz0);
    d.bin[j] = cond.bin[i];
  }
  return d;
}

/** Model prediction of a stage's target for point j. */
export function predictPoint(target: Target, r: ReturnType<typeof resolve>, d: FitData, j: number): number {
  const pure = target === "FY0" || target === "MZ0" ? { kappa: 0, alpha: d.alpha[j] } : target === "FX0" ? { kappa: d.kappa[j], alpha: 0 } : { kappa: d.kappa[j], alpha: d.alpha[j] };
  const p = Number.isFinite(d.p[j]) ? d.p[j] : undefined;
  const o = mfEval(r, { Fz: d.Fz[j], gamma: d.gamma[j], Vx: d.Vx[j], p, ...pure });
  switch (target) {
    case "FY0": return o.Fy0;
    case "FX0": return o.Fx0;
    case "MZ0": return o.Mz0;
    case "FY": return o.Fy;
    case "FX": return o.Fx;
    case "MZ": return o.Mz;
    case "MX": return o.Mx;
  }
}

export interface Metrics {
  n: number;
  rmse: number;
  /** RMSE as % of the data's |y| 99th percentile. */
  nrmsePct: number;
  r2: number;
  perBin: { key: string; n: number; rmse: number }[];
}

export function metrics(y: Float64Array, yhat: Float64Array, bin?: string[]): Metrics {
  const n = y.length;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += y[i];
  mean /= Math.max(n, 1);
  let ssr = 0;
  let sst = 0;
  const abs: number[] = [];
  const per = new Map<string, { n: number; ss: number }>();
  for (let i = 0; i < n; i++) {
    const e = yhat[i] - y[i];
    ssr += e * e;
    sst += (y[i] - mean) ** 2;
    abs.push(Math.abs(y[i]));
    if (bin) {
      const b = per.get(bin[i]) ?? { n: 0, ss: 0 };
      b.n++;
      b.ss += e * e;
      per.set(bin[i], b);
    }
  }
  abs.sort((a, b) => a - b);
  const ref = abs[Math.floor(0.99 * (abs.length - 1))] || 1;
  const rmse = Math.sqrt(ssr / Math.max(n, 1));
  return {
    n,
    rmse,
    nrmsePct: (100 * rmse) / ref,
    r2: sst > 0 ? 1 - ssr / sst : NaN,
    perBin: [...per.entries()].map(([key, v]) => ({ key, n: v.n, rmse: Math.sqrt(v.ss / v.n) })),
  };
}

// ── starting guesses from data ─────────────────────────────────────────────

function slopeThroughData(x: Float64Array, y: Float64Array, mask: (j: number) => boolean): number {
  let sx = 0, sy = 0, sxx = 0, sxy = 0, n = 0;
  for (let j = 0; j < x.length; j++) {
    if (!mask(j)) continue;
    sx += x[j]; sy += y[j]; sxx += x[j] * x[j]; sxy += x[j] * y[j]; n++;
  }
  const den = n * sxx - sx * sx;
  return n > 5 && den > 0 ? (n * sxy - sx * sy) / den : NaN;
}

function pctAbsRatio(y: Float64Array, fz: Float64Array, q: number): number {
  const v: number[] = [];
  for (let j = 0; j < y.length; j++) if (fz[j] > 0) v.push(Math.abs(y[j]) / fz[j]);
  v.sort((a, b) => a - b);
  return v.length ? v[Math.floor(q * (v.length - 1))] : NaN;
}

/** Data-driven starting values for a shape stage (returns only the
 *  coefficients it could estimate). */
export function seedCoefficients(def: StageDef, d: FitData, model: TireModel): Record<string, number> {
  const c = model.coeffs;
  const out: Record<string, number> = {};
  const Fz0 = (c.FNOMIN ?? 1100) * (c.LFZO ?? 1);
  if (def.seed === "fy") {
    const mu = pctAbsRatio(d.y, d.Fz, 0.97);
    const tanA = d.alpha.map(Math.tan);
    const Kya = slopeThroughData(tanA, d.y, (j) => Math.abs(d.alpha[j]) < 2 * DEG);
    if (Number.isFinite(mu) && mu > 0.1) out.PDY1 = mu;
    if (Number.isFinite(Kya) && Kya !== 0) {
      const pky2 = c.PKY2 ?? 1.8;
      const shape = model.variant === "mf52" ? Math.sin(2 * Math.atan(1 / pky2)) : Math.sin((c.PKY4 ?? 2) * Math.atan(1 / pky2));
      out.PKY1 = Kya / (Fz0 * (shape || 1));
    }
    Object.assign(out, { PCY1: 1.4, PEY1: 0, PHY1: 0, PVY1: 0 });
  } else if (def.seed === "fx") {
    const mu = pctAbsRatio(d.y, d.Fz, 0.97);
    const Kx = slopeThroughData(d.kappa, d.y, (j) => Math.abs(d.kappa[j]) < 0.03);
    if (Number.isFinite(mu) && mu > 0.1) out.PDX1 = mu;
    if (Number.isFinite(Kx) && Kx > 0) out.PKX1 = Kx / Fz0;
    Object.assign(out, { PCX1: 1.6, PEX1: 0, PEX4: 0, PHX1: 0, PVX1: 0 });
  } else if (def.seed === "mz") {
    // Pneumatic trail t ≈ −Mz/Fy at small slip; QDZ1 ≈ t/R0 near FNOMIN.
    const r = resolve(model);
    const trails: number[] = [];
    for (let j = 0; j < d.n; j++) {
      const a = Math.abs(d.alpha[j]);
      if (a < 0.5 * DEG || a > 2.5 * DEG) continue;
      const fy = predictPoint("FY0", r, d, j);
      if (Math.abs(fy) < 0.05 * d.Fz[j]) continue;
      trails.push((-d.y[j] / fy) * (Fz0 / d.Fz[j]));
    }
    trails.sort((a, b) => a - b);
    const R0 = c.UNLOADED_RADIUS ?? 0.26;
    const t = trails[Math.floor(trails.length / 2)];
    if (t !== undefined && Number.isFinite(t) && t > 0) out.QDZ1 = t / R0;
    Object.assign(out, { QBZ1: 10, QCZ1: 1.2, QEZ1: -1, QHZ1: 0 });
  }
  return out;
}

// ── run ────────────────────────────────────────────────────────────────────

export interface StageOptions {
  maxPoints?: number;
  /** Huber threshold as a fraction of the per-point load scale (0 = off). */
  robust?: number;
  bounds?: Record<string, [number, number]>;
  /** Coefficients held at their current value. */
  locked?: Set<string>;
  /** Override the stage's parameter list. */
  params?: string[];
  /** Override the stage's point restrictions. */
  only?: StageDef["only"];
  /** Seed shape stages from the data (default true). */
  seed?: boolean;
  maxIter?: number;
  signal?: { aborted: boolean };
  onIter?: (it: number, cost: number) => void;
}

export interface StageResult {
  stageId: string;
  params: string[];
  before: Record<string, number>;
  after: Record<string, number>;
  stdErr: Record<string, number>;
  atBound: string[];
  lm: Pick<LmResult, "cost" | "initialCost" | "iterations" | "reason">;
  metricsBefore: Metrics;
  metricsAfter: Metrics;
  /** The fit is at least as good as the starting coefficients by the measure it minimises (load-scaled,
   *  robust when asked), or the start broke the bounds. Judging by plain RMS error would throw away good
   *  robust fits, which give up a little RMS to ignore outliers. */
  improved: boolean;
  points: number;
  /** The fitted model (input model with `after` applied). */
  model: TireModel;
}

export async function runStage(def: StageDef, ds: TireDataset, cond: Conditions, model: TireModel, opts: StageOptions = {}): Promise<StageResult> {
  const plan = planStage(def, ds, cond, model, opts.only);
  if (!plan.ok) throw new Error(`${def.label}: ${plan.reason}`);
  const maxPoints = opts.maxPoints ?? 3000;
  const sample = stratifiedSample(plan.indices, (i) => cond.bin[i], maxPoints);
  const data = gatherData(def, ds, cond, sample, model);

  const locked = opts.locked ?? new Set<string>();
  const params = (opts.params ?? plan.params).filter((p) => !locked.has(p));
  if (params.length === 0) throw new Error(`${def.label}: every coefficient is locked.`);

  const work: TireModel = { ...model, coeffs: { ...model.coeffs } };
  const before: Record<string, number> = {};
  const r0 = resolve(work);
  for (const p of params) before[p] = r0.c[p] ?? 0;

  const predictAll = (m: TireModel, out: Float64Array) => {
    const r = resolve(m);
    for (let j = 0; j < data.n; j++) out[j] = predictPoint(def.target, r, data, j);
  };
  const yhat0 = new Float64Array(data.n);
  predictAll(work, yhat0);
  const metricsBefore = metrics(data.y, yhat0, data.bin);

  if (def.seed && opts.seed !== false) {
    const seeded = seedCoefficients(def, data, work);
    for (const [k, v] of Object.entries(seeded)) if (params.includes(k)) work.coeffs[k] = v;
  }

  const lo = new Float64Array(params.length);
  const hi = new Float64Array(params.length);
  const p0 = new Float64Array(params.length);
  const rw = resolve(work);
  params.forEach((name, j) => {
    const [a, b] = opts.bounds?.[name] ?? defaultBounds(name);
    lo[j] = a;
    hi[j] = b;
    p0[j] = rw.c[name] ?? 0;
  });

  // Residuals evaluate on a resolved coefficient table we patch in place.
  const base = resolve(work);
  const prob = {
    m: data.n,
    residuals(p: Float64Array, out: Float64Array) {
      for (let j = 0; j < params.length; j++) base.c[params[j]] = p[j];
      for (let i = 0; i < data.n; i++) out[i] = (predictPoint(def.target, base, data, i) - data.y[i]) / data.scale[i];
    },
  };
  // The same loss at the coefficients the step was given (before any seeding).
  const huber = opts.robust && opts.robust > 0 ? opts.robust : 0;
  let costBefore = 0;
  for (let i = 0; i < data.n; i++) {
    const a = Math.abs((yhat0[i] - data.y[i]) / data.scale[i]);
    costBefore += 0.5 * (huber && a > huber ? huber * (2 * a - huber) : a * a);
  }
  const startOutside = params.some((name, j) => before[name] < lo[j] || before[name] > hi[j]);

  const lm = await levenbergMarquardt(prob, p0, {
    lo,
    hi,
    maxIter: opts.maxIter ?? 80,
    huber,
    signal: opts.signal,
    onIter: (it, cost) => {
      opts.onIter?.(it, cost);
      return opts.signal?.aborted ? false : undefined;
    },
  });

  const after: Record<string, number> = {};
  const stdErr: Record<string, number> = {};
  const atBound: string[] = [];
  params.forEach((name, j) => {
    after[name] = lm.p[j];
    stdErr[name] = lm.stdErr[j];
    if (lm.atBound[j]) atBound.push(name);
  });
  const fitted: TireModel = { ...work, coeffs: { ...work.coeffs, ...after } };
  const yhat1 = new Float64Array(data.n);
  predictAll(fitted, yhat1);
  return {
    stageId: def.id,
    params,
    before,
    after,
    stdErr,
    atBound,
    lm: { cost: lm.cost, initialCost: lm.initialCost, iterations: lm.iterations, reason: lm.reason },
    metricsBefore,
    metricsAfter: metrics(data.y, yhat1, data.bin),
    improved: startOutside || !Number.isFinite(costBefore) || lm.cost <= costBefore * 1.0001,
    points: data.n,
    model: fitted,
  };
}

export interface QuickFitProgress {
  stageId: string;
  index: number;
  total: number;
  iteration: number;
  cost: number;
}

/** Run every applicable stage in order (the "one button" fit). Stages that
 *  don't apply to the data are skipped and reported. */
export async function quickFit(
  ds: TireDataset,
  cond: Conditions,
  model: TireModel,
  opts: StageOptions & { onProgress?: (p: QuickFitProgress) => void; stages?: string[] } = {},
): Promise<{ model: TireModel; results: StageResult[]; skipped: { stageId: string; reason: string }[] }> {
  let current = model;
  const results: StageResult[] = [];
  const skipped: { stageId: string; reason: string }[] = [];
  const list = opts.stages ? STAGES.filter((s) => opts.stages!.includes(s.id)) : STAGES;
  for (let k = 0; k < list.length; k++) {
    const def = list[k];
    if (opts.signal?.aborted) break;
    const plan = planStage(def, ds, cond, current);
    if (!plan.ok) {
      skipped.push({ stageId: def.id, reason: plan.reason ?? "not applicable" });
      continue;
    }
    const res = await runStage(def, ds, cond, current, {
      ...opts,
      onIter: (it, cost) => opts.onProgress?.({ stageId: def.id, index: k, total: list.length, iteration: it, cost }),
    });
    // Keep a stage only if it didn't make things worse.
    if (res.improved) {
      current = res.model;
      results.push(res);
    } else {
      skipped.push({ stageId: def.id, reason: "fit did not improve on the starting values — kept the previous coefficients" });
    }
  }
  return { model: current, results, skipped };
}
