// Model sweeps and data selections for plots. All model work is SI/ISO-W;
// plots show degrees, N, N·m.

import { mfEval, resolve, type ChannelId, type Conditions, type MfOutput, type TireDataset, type TireModel } from "@helios/tire-core";
import { DEG } from "./format";

export type Output = "Fy" | "Fx" | "Mz" | "Mx" | "My";

export interface SweepOpts {
  Fz: number;
  gammaDeg: number;
  /** Pressure in Pa (undefined → model INFLPRES). */
  p?: number;
  /** Fixed slip ratio for α sweeps / fixed α (deg) for κ sweeps. */
  other?: number;
  pure?: boolean;
  n?: number;
}

const pick = (o: MfOutput, out: Output, pure: boolean): number => {
  switch (out) {
    case "Fy": return pure ? o.Fy0 : o.Fy;
    case "Fx": return pure ? o.Fx0 : o.Fx;
    case "Mz": return pure ? o.Mz0 : o.Mz;
    case "Mx": return o.Mx;
    case "My": return o.My;
  }
};

export function sweepAlpha(model: TireModel, out: Output, o: SweepOpts, fromDeg = -15, toDeg = 15): { x: number[]; y: number[] } {
  const r = resolve(model);
  const n = o.n ?? 121;
  const x: number[] = [];
  const y: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = fromDeg + ((toDeg - fromDeg) * i) / (n - 1);
    const res = mfEval(r, { Fz: o.Fz, alpha: a * DEG, kappa: o.other ?? 0, gamma: o.gammaDeg * DEG, p: o.p });
    x.push(a);
    y.push(pick(res, out, o.pure ?? true));
  }
  return { x, y };
}

export function sweepKappa(model: TireModel, out: Output, o: SweepOpts, from = -0.25, to = 0.25): { x: number[]; y: number[] } {
  const r = resolve(model);
  const n = o.n ?? 121;
  const x: number[] = [];
  const y: number[] = [];
  for (let i = 0; i < n; i++) {
    const k = from + ((to - from) * i) / (n - 1);
    const res = mfEval(r, { Fz: o.Fz, alpha: (o.other ?? 0) * DEG, kappa: k, gamma: o.gammaDeg * DEG, p: o.p });
    x.push(k);
    y.push(pick(res, out, o.pure ?? true));
  }
  return { x, y };
}

/** Friction-circle family: Fy vs Fx sweeping κ at fixed α. */
export function combinedLoop(model: TireModel, alphaDeg: number, o: SweepOpts): { x: number[]; y: number[] } {
  const r = resolve(model);
  const x: number[] = [];
  const y: number[] = [];
  for (let i = 0; i <= 120; i++) {
    const k = -0.3 + (0.6 * i) / 120;
    const res = mfEval(r, { Fz: o.Fz, alpha: alphaDeg * DEG, kappa: k, gamma: o.gammaDeg * DEG, p: o.p });
    x.push(res.Fx);
    y.push(res.Fy);
  }
  return { x, y };
}

/** Load-dependent characteristics: μ peaks and stiffnesses vs Fz. */
export function vsLoad(model: TireModel, what: "muY" | "muX" | "Kya" | "Kxk" | "Kyg", o: { gammaDeg: number; p?: number }, fzMax: number): { x: number[]; y: number[] } {
  const r = resolve(model);
  const x: number[] = [];
  const y: number[] = [];
  for (let i = 1; i <= 80; i++) {
    const Fz = (fzMax * i) / 80;
    const res = mfEval(r, { Fz, alpha: 0, kappa: 0, gamma: o.gammaDeg * DEG, p: o.p });
    x.push(Fz);
    const v = res[what];
    // Stiffness per degree reads better than per radian for the team.
    y.push(what === "muY" || what === "muX" ? Math.abs(v) : what === "Kya" || what === "Kyg" ? Math.abs(v) * DEG : Math.abs(v));
  }
  return { x, y };
}

export function carpet(model: TireModel, out: Output, o: { gammaDeg: number; p?: number; fzMax: number }): { z: number[][]; xs: number[]; ys: number[] } {
  const r = resolve(model);
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i <= 80; i++) xs.push(-15 + (30 * i) / 80);
  for (let j = 1; j <= 50; j++) ys.push((o.fzMax * j) / 50);
  const z = ys.map((Fz) => xs.map((a) => pick(mfEval(r, { Fz, alpha: a * DEG, kappa: 0, gamma: o.gammaDeg * DEG, p: o.p }), out, true)));
  return { z, xs, ys };
}

// ── data selection ─────────────────────────────────────────────────────────

export interface DataPick {
  fzLevel: number; // index into cond.fz.levels
  iaLevel: number; // −1 = any
  pLevel: number; // −1 = any
  kind: 0 | 1 | 2 | -1; // 0 lateral, 1 longitudinal, 2 combined, −1 any
}

/** Points from the dataset in one condition bin, for overlaying on curves. */
export function dataPoints(ds: TireDataset, cond: Conditions, pickSel: DataPick, xCh: ChannelId, yCh: ChannelId, max = 2500): { x: number[]; y: number[] } {
  const X = ds.ch[xCh];
  const Y = ds.ch[yCh];
  if (!X || !Y) return { x: [], y: [] };
  const idx: number[] = [];
  for (let i = 0; i < ds.n; i++) {
    if (cond.bin[i] === "") continue;
    if (cond.fz.labels[i] !== pickSel.fzLevel) continue;
    if (pickSel.iaLevel >= 0 && cond.ia && cond.ia.labels[i] !== pickSel.iaLevel) continue;
    if (pickSel.pLevel >= 0 && cond.p && cond.p.labels[i] !== pickSel.pLevel) continue;
    if (pickSel.kind >= 0 && cond.kind[i] !== pickSel.kind) continue;
    idx.push(i);
  }
  const step = Math.max(1, Math.ceil(idx.length / max));
  const x: number[] = [];
  const y: number[] = [];
  const xScale = xCh === "SA" || xCh === "IA" ? 1 / DEG : 1;
  for (let j = 0; j < idx.length; j += step) {
    x.push(X[idx[j]] * xScale);
    y.push(Y[idx[j]]);
  }
  return { x, y };
}

export function nearestIndex(levels: number[], v: number): number {
  let best = -1;
  let bd = Infinity;
  levels.forEach((l, k) => {
    if (Math.abs(l - v) < bd) {
      bd = Math.abs(l - v);
      best = k;
    }
  });
  return best;
}
