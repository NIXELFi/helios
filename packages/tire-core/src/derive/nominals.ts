// Automatic operating-condition values for a model, derived from test data.
// Each value says how it was obtained so the UI can show (and the user can
// judge and override) it.

import type { TireDataset } from "../data/dataset";
import type { Conditions } from "../prep/segment";
import type { MfVariant } from "../model/types";

export interface Derived {
  key: string;
  value: number;
  method: string;
  explanation: string;
}

export interface VehicleHint {
  /** Car + driver mass (kg) and front weight fraction (0–1), for the static
   *  corner-load alternative to FNOMIN. */
  massKg: number;
  frontFraction: number;
  axle: "front" | "rear";
}

function percentile(sorted: number[], q: number): number {
  if (sorted.length === 0) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function finiteSorted(x: Float64Array | undefined, mask?: (i: number) => boolean): number[] {
  if (!x) return [];
  const out: number[] = [];
  for (let i = 0; i < x.length; i++) if (Number.isFinite(x[i]) && (!mask || mask(i))) out.push(x[i]);
  return out.sort((a, b) => a - b);
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Derive FNOMIN, NOMPRES/INFLPRES, LONGVL, UNLOADED_RADIUS, VERTICAL_STIFFNESS
 *  and the validity ranges from a dataset and its detected conditions. */
export function deriveNominals(ds: TireDataset, cond: Conditions, variant: MfVariant, vehicle?: VehicleHint): Derived[] {
  const out: Derived[] = [];
  const inLevel = (i: number) => cond.bin[i] !== "";

  // FNOMIN
  const fzLv = cond.fz.levels;
  if (vehicle && vehicle.massKg > 0) {
    const share = vehicle.axle === "front" ? vehicle.frontFraction : 1 - vehicle.frontFraction;
    const v = (vehicle.massKg * 9.80665 * share) / 2;
    out.push({ key: "FNOMIN", value: Math.round(v), method: "static corner load", explanation: `m·g·(${vehicle.axle} share ${share.toFixed(2)})/2 = ${v.toFixed(0)} N — the load this tire sees parked.` });
  } else if (fzLv.length) {
    const sortedLv = [...fzLv].sort((a, b) => a - b);
    const mid = sortedLv[Math.floor((sortedLv.length - 1) / 2)];
    out.push({
      key: "FNOMIN",
      value: Math.round(mid),
      method: "median tested load level",
      explanation: `Tested load levels: ${sortedLv.map((v) => v.toFixed(0)).join(", ")} N. The middle level keeps dfz small across the data, which makes the load coefficients (PDY2, PKY2, …) better conditioned.`,
    });
  } else {
    const fz = finiteSorted(ds.ch.FZ);
    if (fz.length) out.push({ key: "FNOMIN", value: Math.round(percentile(fz, 0.5)), method: "median load", explanation: "No distinct load levels found; using the median load." });
  }

  // NOMPRES / INFLPRES (MF6.x only)
  if (variant !== "mf52" && cond.p && cond.p.levels.length) {
    let best = 0;
    cond.p.counts.forEach((c, k) => {
      if (c > cond.p!.counts[best]) best = k;
    });
    const v = Math.round(cond.p.levels[best]);
    const list = cond.p.levels.map((l) => (l / 1000).toFixed(1)).join(", ");
    out.push({ key: "NOMPRES", value: v, method: "most-tested pressure", explanation: `Pressure levels: ${list} kPa. The level with the most data becomes p0, so pressure terms (PPX/PPY/PPZ) describe deviations from it.` });
    out.push({ key: "INFLPRES", value: v, method: "= NOMPRES", explanation: "Default evaluation pressure equals the nominal pressure." });
    const pmin = Math.min(...cond.p.levels);
    const pmax = Math.max(...cond.p.levels);
    out.push({ key: "PRESMIN", value: Math.round(pmin), method: "lowest pressure level", explanation: "Validity range from the tested pressures." });
    out.push({ key: "PRESMAX", value: Math.round(pmax), method: "highest pressure level", explanation: "Validity range from the tested pressures." });
  }

  // LONGVL
  if (cond.v && cond.v.levels.length) {
    let best = 0;
    cond.v.counts.forEach((c, k) => {
      if (c > cond.v!.counts[best]) best = k;
    });
    out.push({ key: "LONGVL", value: r3(cond.v.levels[best]), method: "most-tested speed", explanation: `Test speed ${(cond.v.levels[best] * 3.6).toFixed(1)} km/h is the reference velocity V0.` });
  }

  // UNLOADED_RADIUS + VERTICAL_STIFFNESS from loaded radius vs load at free rolling.
  const RL = ds.ch.RL;
  const FZ = ds.ch.FZ;
  if (RL && FZ) {
    const SA = ds.ch.SA;
    const SL = ds.ch.SL;
    const IA = ds.ch.IA;
    let sx = 0, sy = 0, sxx = 0, sxy = 0, n = 0;
    for (let i = 0; i < ds.n; i++) {
      if (!inLevel(i)) continue;
      if (SA && Math.abs(SA[i]) > 0.02) continue;
      if (SL && Math.abs(SL[i]) > 0.02) continue;
      if (IA && Math.abs(IA[i]) > 0.01) continue;
      const x = FZ[i];
      const y = RL[i];
      if (!Number.isFinite(x) || !Number.isFinite(y) || y <= 0) continue;
      sx += x; sy += y; sxx += x * x; sxy += x * y; n++;
    }
    const den = n * sxx - sx * sx;
    if (n > 20 && den > 0) {
      const slope = (n * sxy - sx * sy) / den;
      const icpt = (sy - slope * sx) / n;
      if (slope < 0 && icpt > 0.05 && icpt < 1) {
        out.push({ key: "UNLOADED_RADIUS", value: r3(icpt * 1000) / 1000, method: "RL extrapolated to Fz = 0", explanation: `Straight-line fit of loaded radius vs load at zero slip/camber (${n} points), extrapolated to zero load.` });
        out.push({ key: "VERTICAL_STIFFNESS", value: Math.round(-1 / slope), method: "−1 / slope of RL vs Fz", explanation: `Load per metre of deflection from the same fit: ${(-1 / slope / 1000).toFixed(0)} kN/m.` });
      }
    }
  }

  // Validity ranges (1st–99th percentile of in-level data).
  const range = (id: "FZ" | "SA" | "SL" | "IA", lo: string, hi: string, label: string, round: (v: number) => number) => {
    const s = finiteSorted(ds.ch[id], inLevel);
    if (s.length < 10) return;
    out.push({ key: lo, value: round(percentile(s, 0.01)), method: "1st percentile", explanation: `${label} range covered by the data.` });
    out.push({ key: hi, value: round(percentile(s, 0.99)), method: "99th percentile", explanation: `${label} range covered by the data.` });
  };
  range("FZ", "FZMIN", "FZMAX", "Load", (v) => Math.round(v));
  range("SA", "ALPMIN", "ALPMAX", "Slip angle", (v) => Math.round(v * 1e4) / 1e4);
  range("SL", "KPUMIN", "KPUMAX", "Slip ratio", (v) => Math.round(v * 1e4) / 1e4);
  range("IA", "CAMMIN", "CAMMAX", "Inclination", (v) => Math.round(v * 1e4) / 1e4);
  return out;
}
