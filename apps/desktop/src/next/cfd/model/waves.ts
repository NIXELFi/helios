/* Saved waves read along one cylinder's gas path, at any crank angle. */
import { PIPE_FIELD_IDX, computeMach } from "../../../modules/cfd/results/wave-viewer/fields";
import type { WaveCapturePacked } from "../../../modules/cfd/state/types";
import type { GasPath, SegId } from "./gaspath";
import { getAt } from "../../../modules/cfd/editor/lib/path-helpers";
import type { Raw } from "./fields";

export type WaveKind = "pressure" | "velocity" | "temperature" | "density" | "mach";
export interface Kind { id: WaveKind; label: string; unit: string; /** Symmetric about the middle, or from low to high. */ diverging: boolean; digits: number }
export const KINDS: readonly Kind[] = [
  { id: "pressure", label: "Pressure", unit: "kPa", diverging: true, digits: 1 },
  { id: "velocity", label: "Velocity", unit: "m/s", diverging: true, digits: 0 },
  { id: "mach", label: "Mach", unit: "", diverging: true, digits: 2 },
  { id: "temperature", label: "Temperature", unit: "K", diverging: false, digits: 0 },
  { id: "density", label: "Density", unit: "kg/m3", diverging: false, digits: 2 },
];
export const kindOf = (id: WaveKind): Kind => KINDS.find((k) => k.id === id)!;

export interface Duct { seg: SegId; pipe: number; nCells: number }

/** Which recorded pipe each part of cylinder `c`'s path is. Cylinders 1 and 4 share a secondary, 2 and 3 the other: that is how the solver joins them. */
export function ductsFor(w: WaveCapturePacked, c: number): Duct[] {
  const of = (role: string) => w.manifest.pipes.filter((p) => p.role === role);
  const out: Duct[] = [];
  const add = (seg: SegId, p: { index: number; nCells: number } | undefined) => p && out.push({ seg, pipe: w.manifest.pipes.findIndex((x) => x === p), nCells: p.nCells });
  add("plenum", of("plenum")[0]);
  add("runner", of("runner")[c]);
  add("primary", of("primary")[c]);
  const sec = of("secondary");
  add("secondary", sec.length === 2 ? sec[w.manifest.nCylinders === 4 && (c === 1 || c === 2) ? 1 : 0] : sec[0]);
  add("collector", of("collector")[0]);
  return out;
}

/** A cell's value in shown units. Pressure is above or below `ambient`. */
export function cell(w: WaveCapturePacked, d: Duct, frame: number, u: number, kind: WaveKind, ambient: number): number {
  const n = d.nCells;
  const at = (field: number) => {
    const a = w.pipeArr[d.pipe]![field]!;
    const x = Math.max(0, Math.min(n - 1, u * n - 0.5));
    const i = Math.floor(x);
    const f = x - i;
    const o = frame * n;
    return a[o + i]! * (1 - f) + a[o + Math.min(n - 1, i + 1)]! * f;
  };
  if (kind === "pressure") return (at(PIPE_FIELD_IDX.p) - ambient) / 1000;
  if (kind === "velocity") return at(PIPE_FIELD_IDX.u);
  if (kind === "temperature") return at(PIPE_FIELD_IDX.T);
  if (kind === "density") return at(PIPE_FIELD_IDX.rho);
  return computeMach(at(PIPE_FIELD_IDX.u), at(PIPE_FIELD_IDX.T));
}

/** Crank angle of cylinder `c` after its own firing, 0 to 720. */
export function localDeg(theta: number, c: number, raw: Raw | null): number {
  const order = (raw?.firing_order as number[] | undefined) ?? [];
  const step = typeof raw?.firing_interval === "number" ? raw.firing_interval : 180;
  const pos = Math.max(0, order.indexOf(c + 1));
  return (((theta - pos * step) % 720) + 720) % 720;
}
export interface ValveSpan { open: number; close: number }
export function valveSpans(raw: Raw | null): { intake: ValveSpan | null; exhaust: ValveSpan | null } {
  const v = (k: string): ValveSpan | null => {
    const a = raw ? getAt(raw, `${k}.open_angle`) : null;
    const b = raw ? getAt(raw, `${k}.close_angle`) : null;
    return typeof a === "number" && typeof b === "number" ? { open: a, close: b } : null;
  };
  return { intake: v("intake_valve"), exhaust: v("exhaust_valve") };
}
export const lift = (s: ValveSpan | null, deg: number): number => (s && deg > s.open && deg < s.close ? Math.sin((Math.PI * (deg - s.open)) / (s.close - s.open)) ** 2 : 0);

/** Frames in the order of the cylinder's own cycle. */
export function frameOrder(w: WaveCapturePacked, c: number, raw: Raw | null): { deg: Float32Array; frame: Int32Array } {
  const n = w.theta.length;
  const idx = Array.from({ length: n }, (_, i) => i);
  const deg = idx.map((i) => localDeg(w.theta[i]!, c, raw));
  idx.sort((a, b) => deg[a]! - deg[b]!);
  return { deg: Float32Array.from(idx.map((i) => deg[i]!)), frame: Int32Array.from(idx) };
}
/** Nearest recorded frame to a local crank angle. */
export function frameAt(o: { deg: Float32Array; frame: Int32Array }, deg: number): number {
  let lo = 0;
  let hi = o.deg.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (o.deg[m]! <= deg) lo = m;
    else hi = m;
  }
  return o.frame[Math.abs(o.deg[lo]! - deg) <= Math.abs(o.deg[hi]! - deg) ? lo : hi] ?? 0;
}

/** The scale of a map: shared by every cylinder, and clipped to what most of the path does. */
export function extent(w: WaveCapturePacked, ducts: readonly Duct[], kind: WaveKind, ambient: number): { lo: number; hi: number } {
  const v: number[] = [];
  const stepF = Math.max(1, Math.floor(w.theta.length / 90));
  for (const d of ducts) for (let f = 0; f < w.theta.length; f += stepF) for (let i = 0; i < 6; i++) v.push(cell(w, d, f, (i + 0.5) / 6, kind, ambient));
  v.sort((a, b) => a - b);
  const q = (t: number) => v[Math.min(v.length - 1, Math.max(0, Math.floor(t * v.length)))] ?? 0;
  if (kindOf(kind).diverging) {
    const m = Math.max(Math.abs(q(0.01)), Math.abs(q(0.99))) || 1;
    const r = niceUp(m);
    return { lo: -r, hi: r };
  }
  return { lo: q(0.005), hi: q(0.995) };
}
function niceUp(m: number): number {
  const p = 10 ** Math.floor(Math.log10(m));
  return ([1, 1.5, 2, 3, 4, 5, 6, 8, 10].find((k) => k * p >= m) ?? 10) * p;
}
export type PathRef = GasPath;
