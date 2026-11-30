/* Runs and studies of a design, and the numbers read off them. Nothing here is stored. */
import { basename } from "../../../modules/cfd/lib/cfdPath";
import { powerbandWidth } from "../../../modules/cfd/lib/analytics/sweepStats";
import type { CycleStats, OptimizationStudy, SingleRpmStudy, Study, SweepPoint, SweepStudy } from "../../../modules/cfd/state/types";

export type Run = SweepStudy | SingleRpmStudy;

/** `sdm27_intake_b.json` reads `SDM27 intake b`. The file name itself is always one line away. */
export function designName(path: string): string {
  const stem = basename(path).replace(/\.[^.]+$/, "");
  const t = stem.replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
  return (t || stem || "Untitled").replace(/^sdm(\d)/i, "SDM$1");
}

export const runsOf = (studies: readonly Study[], path: string): Run[] =>
  studies.filter((s): s is Run => s.kind !== "optimization" && s.configPath === path).sort((a, b) => a.startedAt - b.startedAt);
export const studiesOf = (studies: readonly Study[], path: string): OptimizationStudy[] =>
  studies.filter((s): s is OptimizationStudy => s.kind === "optimization" && s.configPath === path).sort((a, b) => b.startedAt - a.startedAt);

/** Counted when a run starts. A run from before that takes the next number in order. */
export function runNumbers(runs: readonly Run[]): Map<string, number> {
  const out = new Map<string, number>();
  let n = 0;
  for (const r of runs) {
    n = r.runNo ?? n + 1;
    out.set(r.id, n);
  }
  return out;
}
export const nextRunNo = (runs: readonly Run[]): number => Math.max(0, ...runNumbers(runs).values()) + 1;

export const isLive = (s: Study): boolean => s.status === "running" || s.status === "cancelling";
export const pointsOf = (r: Run): SweepPoint[] => (r.kind === "sweep" ? [...r.points].sort((a, b) => a.rpm - b.rpm) : []);
export const hasCurve = (r: Study): boolean => r.kind === "sweep" && r.points.length > 1;

/** The run to measure against: the one named, else the newest finished sweep before it. */
export function against(runs: readonly Run[], run: Run | null, picked: string | null | undefined): SweepStudy | null {
  if (!run || run.kind !== "sweep" || picked === "none") return null;
  const named = picked ? runs.find((r) => r.id === picked) : null;
  if (named && named.id !== run.id && named.kind === "sweep" && hasCurve(named)) return named;
  for (let i = runs.length - 1; i >= 0; i--) {
    const r = runs[i]!;
    if (r.startedAt < run.startedAt && r.kind === "sweep" && r.status === "done" && hasCurve(r) && covers(r, run)) return r;
  }
  return null;
}

/** A few speeds of a different range are not something to measure a whole curve against. */
export function covers(r: SweepStudy, run: SweepStudy): boolean {
  const a = pointsOf(r);
  const b = pointsOf(run);
  if (a.length < 2) return false;
  if (b.length < 2) return true;
  const lo = b[0]!.rpm;
  const hi = b[b.length - 1]!.rpm;
  const span = Math.min(hi, a[a.length - 1]!.rpm) - Math.max(lo, a[0]!.rpm);
  return span >= 0.75 * (hi - lo);
}

export type Basis = "brake" | "wheel" | "ind";
export const BASIS: Record<Basis, string> = { brake: "At the crank", wheel: "At the wheels", ind: "In the cylinder" };

export type MetricId = "tq" | "kw" | "ve" | "imep" | "bmep" | "fmep" | "egt" | "ki" | "res";
export interface Metric {
  id: MetricId;
  label: string;
  unit: string;
  digits: number;
  /** Trace token. */
  hue: string;
  /** Smaller is the better direction; null when neither is. */
  less: boolean | null;
  get: (c: CycleStats, b: Basis) => number | undefined;
}
export const METRICS: readonly Metric[] = [
  { id: "tq", label: "Torque", unit: "Nm", digits: 1, hue: "tr-rpm", less: false, get: (c, b) => (b === "wheel" ? c.wheelTorqueNm : b === "ind" ? c.indicatedTorqueNm : c.brakeTorqueNm) },
  { id: "kw", label: "Power", unit: "kW", digits: 1, hue: "tr-speed", less: false, get: (c, b) => (b === "wheel" ? c.wheelPowerKW : b === "ind" ? c.indicatedPowerKW : c.brakePowerKW) },
  { id: "ve", label: "VE", unit: "%", digits: 1, hue: "tr-steer", less: false, get: (c) => c.veAtm * 100 },
  { id: "imep", label: "IMEP", unit: "bar", digits: 2, hue: "tr-damper", less: false, get: (c) => c.imepBar },
  { id: "bmep", label: "BMEP", unit: "bar", digits: 2, hue: "tr-aps", less: false, get: (c) => c.bmepBar },
  { id: "fmep", label: "FMEP", unit: "bar", digits: 2, hue: "tr-tps", less: true, get: (c) => c.fmepBar },
  { id: "egt", label: "Exhaust gas", unit: "K", digits: 0, hue: "tr-brake", less: null, get: (c) => c.egtMean },
  { id: "ki", label: "Knock", unit: "", digits: 2, hue: "tr-oil", less: true, get: (c) => c.knockIntegral },
  { id: "res", label: "Residual gas", unit: "%", digits: 1, hue: "tr-lat", less: true, get: (c) => c.fResidual * 100 },
];
export const metric = (id: MetricId): Metric => METRICS.find((m) => m.id === id)!;

export interface Pt { x: number; y: number }
export function series(points: readonly SweepPoint[], m: Metric, b: Basis): Pt[] {
  const out: Pt[] = [];
  for (const p of points) {
    const y = m.get(p.lastCycle, b);
    if (typeof y === "number" && Number.isFinite(y)) out.push({ x: p.rpm, y });
  }
  return out;
}

/** Straight line between the two neighbours, null outside what was run. */
export function valueAt(s: readonly Pt[], x: number): number | null {
  if (!s.length || x < s[0]!.x - 1e-6 || x > s[s.length - 1]!.x + 1e-6) return null;
  for (let i = 1; i < s.length; i++) {
    const a = s[i - 1]!;
    const b = s[i]!;
    if (x <= b.x) return a.y + ((x - a.x) / (b.x - a.x || 1)) * (b.y - a.y);
  }
  return s[s.length - 1]!.y;
}

/** The sampled maximum: never a point between two that were run. */
export function peak(s: readonly Pt[]): Pt | null {
  return s.reduce<Pt | null>((a, p) => (a === null || p.y > a.y ? p : a), null);
}

/** Mean over a band, by area, when the band was run. */
export function meanOver(s: readonly Pt[], lo: number, hi: number): number | null {
  const a = valueAt(s, lo);
  const b = valueAt(s, hi);
  if (a === null || b === null) return null;
  const inside = [{ x: lo, y: a }, ...s.filter((p) => p.x > lo && p.x < hi), { x: hi, y: b }];
  let area = 0;
  for (let i = 1; i < inside.length; i++) area += ((inside[i]!.y + inside[i - 1]!.y) / 2) * (inside[i]!.x - inside[i - 1]!.x);
  return area / (hi - lo);
}
export const BAND: readonly [number, number] = [7000, 11000];

export interface Summary {
  torque: Pt | null;
  power: Pt | null;
  ve: Pt | null;
  mean: number | null;
  band: { fromRpm: number; toRpm: number } | null;
  knock: number | null;
}
export function summary(points: readonly SweepPoint[], b: Basis): Summary {
  const tq = series(points, metric("tq"), b);
  const ki = points.map((p) => p.lastCycle.knockIntegral).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  return {
    torque: peak(tq),
    power: peak(series(points, metric("kw"), b)),
    ve: peak(series(points, metric("ve"), b)),
    mean: meanOver(tq, BAND[0], BAND[1]),
    band: points.length > 2 ? powerbandWidth([...points]) : null,
    knock: ki.length ? Math.max(...ki) : null,
  };
}

export interface Progress { done: number; of: number; now: string | null; unit: string }
export function progress(s: Study): Progress {
  if (s.kind === "single-rpm") return { done: s.cycles.length, of: s.params.nCyclesMax, now: null, unit: "cycles" };
  if (s.kind === "sweep") {
    const open = Object.values(s.inFlight ?? {}).sort((a, b) => a.rpm - b.rpm)[0];
    return { done: s.points.length, of: s.params.rpmList.length, now: open ? `${rpmText(open.rpm)} rpm, cycle ${open.cycles.length}` : null, unit: "speeds" };
  }
  const run = s.trials.find((t) => t.status === "running");
  return { done: s.trials.filter((t) => t.status === "done").length, of: s.params.nTrials, now: run ? `trial ${run.trialIdx + 1}` : null, unit: "trials" };
}

export const rpmText = (n: number): string => Math.round(n).toLocaleString("en-US");
export function spanText(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m} min ${s % 60} s` : `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}
/** What the solver said, without the Rust around it. */
export function errorWords(s: Study): string {
  const head = s.errorReason === "config-load" ? "The config could not be read" : s.errorReason === "solver-diverged" ? "The solver diverged" : s.errorReason === "panic" ? "The solver stopped" : "It failed";
  return s.error ? `${head}. ${s.error}` : `${head}.`;
}
export const statusWord = (s: Study): string => (s.status === "running" ? "Running" : s.status === "cancelling" ? "Stopping" : s.status === "cancelled" ? "Stopped" : s.status === "error" ? "Failed" : "");
