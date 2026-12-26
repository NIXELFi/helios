import type { Setup, SimRunLink } from "../model/types";
import type { RideRollResult } from "../model/rideroll";

// Bridge to the driver-in-loop simulator's run archive (upstream Helios' Sim
// module, 5.8+). The desktop backend already exposes the archive as the Tauri
// command `sim_list_runs`; this reads it directly rather than importing the Sim
// module, so @helios/setup stays self-contained. Outside the desktop shell
// (browser-only vite:dev, tests) there is no backend and the archive is simply
// unavailable — every caller treats that as a normal state, not an error.
//
// Each run's `stats.setup` is the run-to-run setup its best lap was set on, by
// sim parameter path. SIM_PARAMS below is the one place those paths are mapped
// onto the Setup Sheet's fields.

/** The slice of the Sim module's `SimRun` this module reads. */
export interface SimRunLite {
  runId: string;
  driver: string;
  driverId: string | null;
  track: string;
  trackName: string;
  startedAt: string | null;
  simVersion: string | null;
  synthetic: boolean;
  stats: {
    laps: number;
    bestLapS: number | null;
    bestLapNumber: number | null;
    peakLatG: number;
    peakSpeedKph: number;
    totalCones: number;
    totalOffCourse: number;
    vehicleModel?: number | null;
    counted?: boolean | null;
    setup?: Record<string, number> | null;
  };
}

export class SimUnavailable extends Error {}

function inDesktopShell(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** Every run on this machine, newest first. Throws SimUnavailable outside the desktop app. */
export async function listSimRuns(): Promise<SimRunLite[]> {
  if (!inDesktopShell()) throw new SimUnavailable("The sim archive is only readable in the Helios desktop app.");
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<SimRunLite[]>("sim_list_runs", { limit: null });
}

export const SIM_MODELS = [
  { id: 2, name: "Bicycle", detail: "the validated model" },
  { id: 3, name: "4-wheel β", detail: "double track with suspension, beta" },
] as const;

/** The model a run was driven on (runs before sim 0.7.2 only drove the bicycle). */
export function modelOf(run: { stats: { vehicleModel?: number | null } }): 2 | 3 {
  return run.stats.vehicleModel === 3 ? 3 : 2;
}
export function modelName(id: number): string {
  return SIM_MODELS.find((m) => m.id === id)?.name ?? `model ${id}`;
}

/** "4.912" or "1:02.345". */
export function fmtLap(s: number | null | undefined): string {
  if (s == null || !Number.isFinite(s)) return "—";
  if (s < 60) return s.toFixed(3);
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(3).padStart(6, "0")}`;
}

export function fmtWhen(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** A link row as the run it snapshots, for runs no longer on this disk. */
export function runFromLink(l: SimRunLink): SimRunLite {
  return {
    runId: l.run_id, driver: l.driver, driverId: null, track: l.track, trackName: l.track_name,
    startedAt: l.started_at, simVersion: null, synthetic: false,
    stats: {
      laps: 0, bestLapS: l.best_lap_s, bestLapNumber: null, peakLatG: 0, peakSpeedKph: 0,
      totalCones: 0, totalOffCourse: 0, vehicleModel: l.vehicle_model, setup: l.sim_setup,
    },
  };
}

export function linkFieldsOf(run: SimRunLite): Omit<SimRunLink, "id" | "created_at" | "updated_at" | "setup_id" | "note"> {
  return {
    run_id: run.runId, driver: run.driver, track: run.track, track_name: run.trackName,
    vehicle_model: modelOf(run), best_lap_s: run.stats.bestLapS, started_at: run.startedAt,
    sim_setup: run.stats.setup ?? null,
  };
}

// ── Sim parameter ↔ Setup Sheet mapping ───────────────────────────────────────

export interface SimParam {
  /** Sim parameter path in `stats.setup`. */
  key: string;
  label: string;
  /** Board-chip label, as the Sim leaderboard prints it. */
  short: string;
  unit: string;
  decimals: number;
  /** Only the 4-wheel model carries alignment. */
  fourWheelOnly?: boolean;
  /** Within this (display units) counts as "the same setting". */
  tol: number;
  toDisplay: (raw: number) => number;
  /** The Setup's value in display units; null when the sheet does not say. */
  fromSetup?: (s: Setup, rr: RideRollResult | undefined) => number | null;
  /** Write a display value onto a setup. Absent = derived / sim-only. */
  apply?: (s: Setup, v: number) => Setup;
  /** Shown when the param can't be written back directly. */
  why?: string;
}

const avg = (a: number | null, b: number | null): number | null =>
  a == null && b == null ? null : a == null ? b : b == null ? a : (a + b) / 2;
const pct = (v: number) => v * 100;
const same = (v: number) => v;
// FSAE static camber is always negative. The sheet stores it signed (−2.6°);
// normalise a sim value given as a magnitude so the two compare like for like.
const negCamber = (v: number) => (v > 0 ? -v : v);

function setAxle(s: Setup, axle: "front" | "rear", field: "toe_deg" | "camber_deg", v: number): Setup {
  const [a, b] = axle === "front" ? (["fl", "fr"] as const) : (["rl", "rr"] as const);
  return { ...s, corners: { ...s.corners, [a]: { ...s.corners[a], [field]: v }, [b]: { ...s.corners[b], [field]: v } } };
}

export const SIM_PARAMS: SimParam[] = [
  {
    key: "roll.rsdFront", label: "Roll stiffness dist. (front)", short: "RSD", unit: "%", decimals: 1, tol: 1,
    toDisplay: pct, fromSetup: (_s, rr) => (rr ? rr.rollStiffDist * 100 : null),
    why: "Derived from springs + ARB — dial it in on Ride & Roll",
  },
  {
    key: "brakeBiasFront", label: "Brake bias (front)", short: "Bias", unit: "%", decimals: 1, tol: 0.5,
    toDisplay: pct, fromSetup: (s) => s.brakes.balance_pct_front,
    apply: (s, v) => ({ ...s, brakes: { ...s.brakes, balance_pct_front: round(v, 1) } }),
  },
  {
    key: "diff.preloadNm", label: "Diff preload", short: "Preload", unit: "N·m", decimals: 0, tol: 1,
    toDisplay: same, fromSetup: (s) => s.drivetrain.diff_preload_nm,
    apply: (s, v) => ({ ...s, drivetrain: { ...s.drivetrain, diff_preload_nm: round(v, 0) } }),
  },
  { key: "diff.powerLock", label: "Diff power lock", short: "Power", unit: "", decimals: 2, tol: 0.01, toDisplay: same, why: "Sim only — the sheet records ramp angles" },
  { key: "diff.coastLock", label: "Diff coast lock", short: "Coast", unit: "", decimals: 2, tol: 0.01, toDisplay: same, why: "Sim only — the sheet records ramp angles" },
  {
    key: "launchRpm", label: "Launch control", short: "LC", unit: "rpm", decimals: 0, tol: 50,
    toDisplay: same,
    fromSetup: (s) => { const n = Number.parseFloat(s.engine.lc); return Number.isFinite(n) ? n : null; },
    apply: (s, v) => ({ ...s, engine: { ...s.engine, lc: String(Math.round(v)) } }),
  },
  {
    key: "finalDrive", label: "Final drive", short: "FD", unit: "", decimals: 3, tol: 0.01,
    toDisplay: same, fromSetup: (s) => s.drivetrain.final_drive,
    apply: (s, v) => ({ ...s, drivetrain: { ...s.drivetrain, final_drive: round(v, 3) } }),
  },
  {
    key: "dt.toeInFrontDeg", label: "Toe front (+ in)", short: "Toe F", unit: "°", decimals: 2, tol: 0.03, fourWheelOnly: true,
    toDisplay: same, fromSetup: (s) => avg(s.corners.fl.toe_deg, s.corners.fr.toe_deg),
    apply: (s, v) => setAxle(s, "front", "toe_deg", round(v, 2)),
  },
  {
    key: "dt.toeInRearDeg", label: "Toe rear (+ in)", short: "Toe R", unit: "°", decimals: 2, tol: 0.03, fourWheelOnly: true,
    toDisplay: same, fromSetup: (s) => avg(s.corners.rl.toe_deg, s.corners.rr.toe_deg),
    apply: (s, v) => setAxle(s, "rear", "toe_deg", round(v, 2)),
  },
  {
    key: "dt.staticCamberFrontDeg", label: "Static camber front", short: "Cam F", unit: "°", decimals: 2, tol: 0.1, fourWheelOnly: true,
    toDisplay: negCamber, fromSetup: (s) => avg(s.corners.fl.camber_deg, s.corners.fr.camber_deg),
    apply: (s, v) => setAxle(s, "front", "camber_deg", round(v, 2)),
  },
  {
    key: "dt.staticCamberRearDeg", label: "Static camber rear", short: "Cam R", unit: "°", decimals: 2, tol: 0.1, fourWheelOnly: true,
    toDisplay: negCamber, fromSetup: (s) => avg(s.corners.rl.camber_deg, s.corners.rr.camber_deg),
    apply: (s, v) => setAxle(s, "rear", "camber_deg", round(v, 2)),
  },
  { key: "dt.ackermann", label: "Ackermann", short: "Ack", unit: "%", decimals: 0, tol: 1, fourWheelOnly: true, toDisplay: pct, why: "Sim only — geometry, not a setup-sheet knob" },
];

function round(v: number, d: number) { const k = 10 ** d; return Math.round(v * k) / k; }

export function fmtParam(p: SimParam, v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const unit = p.unit === "%" || p.unit === "°" ? p.unit : p.unit ? ` ${p.unit}` : "";
  return v.toFixed(p.decimals) + unit;
}

/** The params a run actually carries, in display units. */
export function simValues(simSetup: Record<string, number> | null | undefined, model: number): { p: SimParam; v: number }[] {
  if (!simSetup) return [];
  const out: { p: SimParam; v: number }[] = [];
  for (const p of SIM_PARAMS) {
    if (p.fourWheelOnly && model !== 3) continue;
    const raw = simSetup[p.key];
    if (typeof raw === "number" && Number.isFinite(raw)) out.push({ p, v: p.toDisplay(raw) });
  }
  return out;
}

export interface ParamDiff { p: SimParam; sim: number; setup: number | null; match: boolean | null }

/** Sim vs setup, param by param. `match` null = the sheet has no value to compare. */
export function diffAgainst(
  simSetup: Record<string, number> | null | undefined, model: number, setup: Setup, rr: RideRollResult | undefined,
): ParamDiff[] {
  return simValues(simSetup, model).map(({ p, v }) => {
    const sv = p.fromSetup ? p.fromSetup(setup, rr) : null;
    return { p, sim: v, setup: sv, match: sv == null ? null : Math.abs(sv - v) <= p.tol + 1e-9 };
  });
}

export interface SetupMatch { setup: Setup; matched: number; compared: number; err: number }

/**
 * The setup a run was most likely driven on: most params within tolerance,
 * then smallest tolerance-normalised error. Null when nothing is comparable.
 */
export function bestMatch(
  simSetup: Record<string, number> | null | undefined, model: number,
  setups: Setup[], rr: Map<string, RideRollResult>,
): SetupMatch | null {
  let best: SetupMatch | null = null;
  for (const s of setups) {
    const d = diffAgainst(simSetup, model, s, rr.get(s.id)).filter((x) => x.match != null);
    if (!d.length) continue;
    const matched = d.filter((x) => x.match).length;
    const err = d.reduce((e, x) => e + Math.abs((x.setup! - x.sim) / x.p.tol), 0) / d.length;
    const cand = { setup: s, matched, compared: d.length, err };
    if (!best || matched > best.matched || (matched === best.matched && err < best.err)) best = cand;
  }
  return best;
}

/** Overlay a run's sim setup onto `base`. Returns what was written and what could not be. */
export function applySimSetup(
  base: Setup, simSetup: Record<string, number> | null | undefined, model: number,
): { setup: Setup; applied: SimParam[]; skipped: SimParam[] } {
  let setup = base;
  const applied: SimParam[] = [];
  const skipped: SimParam[] = [];
  for (const { p, v } of simValues(simSetup, model)) {
    if (p.apply) { setup = p.apply(setup, v); applied.push(p); } else skipped.push(p);
  }
  return { setup, applied, skipped };
}
