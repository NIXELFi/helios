// Custom plot: the quantity catalogue (what can go on an axis), how each one is
// read from a model evaluation or from test data, and the defaults. The series
// builder itself lives in plotSeries.ts. This file depends only on the types
// and unit helpers, so plotSeries can import it without a cycle.

import type { ChannelId, MfInput, MfOutput, ResolvedModel, TireDataset } from "@helios/tire-core";
import type { CustomPlot, InputId } from "../project/types";
import { DEG, toDisplay } from "./format";

export type QuantityGroup = "Inputs" | "Forces & moments" | "Pure slip" | "Characteristics" | "Data only";

export interface Quantity {
  id: string;
  label: string;
  unit: string;
  /** Set for the six model inputs. */
  input?: InputId;
  /** Dataset channel this quantity reads directly. */
  channel?: ChannelId;
  group: QuantityGroup;
}

export const INPUT_IDS: InputId[] = ["SA", "SL", "FZ", "IA", "P", "V"];

export const QUANTITIES: Quantity[] = [
  { id: "SA", label: "slip angle α", unit: "°", input: "SA", channel: "SA", group: "Inputs" },
  { id: "SL", label: "slip ratio κ", unit: "−", input: "SL", channel: "SL", group: "Inputs" },
  { id: "FZ", label: "load Fz", unit: "N", input: "FZ", channel: "FZ", group: "Inputs" },
  { id: "IA", label: "camber γ", unit: "°", input: "IA", channel: "IA", group: "Inputs" },
  { id: "P", label: "pressure", unit: "kPa", input: "P", channel: "P", group: "Inputs" },
  { id: "V", label: "speed", unit: "km/h", input: "V", channel: "V", group: "Inputs" },
  { id: "FX", label: "Fx", unit: "N", channel: "FX", group: "Forces & moments" },
  { id: "FY", label: "Fy", unit: "N", channel: "FY", group: "Forces & moments" },
  { id: "MZ", label: "Mz", unit: "N·m", channel: "MZ", group: "Forces & moments" },
  { id: "MX", label: "Mx", unit: "N·m", channel: "MX", group: "Forces & moments" },
  { id: "MY", label: "My", unit: "N·m", group: "Forces & moments" },
  { id: "FX0", label: "Fx pure slip", unit: "N", channel: "FX", group: "Pure slip" },
  { id: "FY0", label: "Fy pure slip", unit: "N", channel: "FY", group: "Pure slip" },
  { id: "MZ0", label: "Mz pure slip", unit: "N·m", channel: "MZ", group: "Pure slip" },
  { id: "MUX", label: "Fx/Fz", unit: "−", group: "Characteristics" },
  { id: "MUY", label: "Fy/Fz", unit: "−", group: "Characteristics" },
  { id: "KYA", label: "cornering stiffness", unit: "N/°", group: "Characteristics" },
  { id: "KXK", label: "slip stiffness", unit: "N/−", group: "Characteristics" },
  { id: "KYG", label: "camber stiffness", unit: "N/°", group: "Characteristics" },
  { id: "T", label: "pneumatic trail", unit: "mm", group: "Characteristics" },
  { id: "MZR", label: "residual torque", unit: "N·m", group: "Characteristics" },
  { id: "RE", label: "rolling radius", unit: "mm", group: "Characteristics" },
  { id: "ET", label: "elapsed time", unit: "s", channel: "ET", group: "Data only" },
  { id: "RL", label: "loaded radius", unit: "mm", channel: "RL", group: "Data only" },
  { id: "N", label: "wheel speed", unit: "rpm", channel: "N", group: "Data only" },
  { id: "TSTC", label: "tread temperature", unit: "°C", channel: "TSTC", group: "Data only" },
  { id: "AMBTMP", label: "ambient temperature", unit: "°C", channel: "AMBTMP", group: "Data only" },
];

const BY_ID = new Map(QUANTITIES.map((q) => [q.id, q]));
export const quantity = (id: string): Quantity | undefined => BY_ID.get(id);

/** "slip angle α (°)". */
export const quantityAxis = (id: string): string => {
  const q = BY_ID.get(id);
  return q ? `${q.label} (${q.unit})` : id;
};

/** The model can give this quantity. */
export const modelCan = (id: string): boolean => {
  const q = BY_ID.get(id);
  return !!q && q.group !== "Data only";
};

/** Inputs shown in the Curves editor: every input except the swept one(s). */
export function customVarsFor(c: CustomPlot): InputId[] {
  const skip = c.type === "heat" || c.type === "mesh" ? new Set<string>([c.x, c.y]) : new Set<string>([c.sweep.var]);
  return INPUT_IDS.filter((i) => !skip.has(i));
}

export function defaultCustom(): CustomPlot {
  return {
    type: "xy",
    x: "SA",
    y: "FY",
    z: "FY",
    sweep: { var: "SA", from: -15, to: 15 },
    yFrom: 200,
    yTo: 2000,
    vars: {
      FZ: { vary: false, values: [] },
      IA: { vary: false, values: [0] },
      SL: { vary: false, values: [0] },
      P: { vary: false, values: [] },
      V: { vary: false, values: [] },
    },
    contours: 8,
    colormap: "diverging",
  };
}

// ── model side ─────────────────────────────────────────────────────────────

/** Input values in display units (N, °, kPa, km/h); undefined = model default. */
export type InputValues = Partial<Record<InputId, number>>;

/** SI model input from display-unit values. */
export function mfInput(v: InputValues, fzDefault: number, lockPressure: boolean): MfInput {
  return {
    Fz: v.FZ ?? fzDefault,
    kappa: v.SL ?? 0,
    alpha: (v.SA ?? 0) * DEG,
    gamma: (v.IA ?? 0) * DEG,
    Vx: v.V !== undefined ? v.V / 3.6 : undefined,
    p: v.P !== undefined && !lockPressure ? v.P * 1000 : undefined,
  };
}

/** A quantity of one model evaluation, in display units. NaN when the model can't give it. */
export function modelValue(id: string, r: ResolvedModel, inp: MfInput, o: MfOutput): number {
  switch (id) {
    case "SA": return inp.alpha / DEG;
    case "SL": return inp.kappa;
    case "FZ": return inp.Fz;
    case "IA": return inp.gamma / DEG;
    case "P": return (inp.p ?? r.c.INFLPRES) / 1000;
    case "V": return (inp.Vx ?? (r.c.LONGVL > 0 ? r.c.LONGVL : 1)) * 3.6;
    case "FX": return o.Fx;
    case "FY": return o.Fy;
    case "MZ": return o.Mz;
    case "MX": return o.Mx;
    case "MY": return o.My;
    case "FX0": return o.Fx0;
    case "FY0": return o.Fy0;
    case "MZ0": return o.Mz0;
    case "MUX": return inp.Fz > 1 ? o.Fx / inp.Fz : NaN;
    case "MUY": return inp.Fz > 1 ? o.Fy / inp.Fz : NaN;
    case "KYA": return Math.abs(o.Kya) * DEG;
    case "KXK": return Math.abs(o.Kxk);
    case "KYG": return Math.abs(o.Kyg) * DEG;
    case "T": return o.t * 1000;
    case "MZR": return o.Mzr;
    case "RE": return o.Re * 1000;
    default: return NaN;
  }
}

// ── data side ──────────────────────────────────────────────────────────────

/** Reader of one quantity from a dataset (display units), or null when the data can't give it. */
export function dataReader(id: string, ds: TireDataset): ((i: number) => number) | null {
  const q = BY_ID.get(id);
  if (!q) return null;
  if (id === "MUX" || id === "MUY") {
    const F = ds.ch[id === "MUX" ? "FX" : "FY"];
    const Z = ds.ch.FZ;
    return F && Z ? (i) => (Z[i] > 1 ? F[i] / Z[i] : NaN) : null;
  }
  if (!q.channel) return null;
  const A = ds.ch[q.channel];
  const ch = q.channel;
  return A ? (i) => toDisplay(ch, A[i]) : null;
}

/** Whether any dataset-independent mapping exists for this quantity. */
export const hasDataMapping = (id: string): boolean => {
  const q = BY_ID.get(id);
  return !!q && (!!q.channel || id === "MUX" || id === "MUY");
};

/** A sensible sweep range (display units) when an input becomes an axis. */
export function defaultRange(v: InputId): [number, number] {
  switch (v) {
    case "SA": return [-15, 15];
    case "SL": return [-0.25, 0.25];
    case "FZ": return [200, 2000];
    case "IA": return [-4, 4];
    case "P": return [50, 250];
    case "V": return [20, 120];
  }
}
