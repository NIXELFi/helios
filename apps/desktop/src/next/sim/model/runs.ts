/* Runs as a list: filtered, sorted, grouped by day. What is said about each. */
import { deviceClass, hasTrustworthySectors, isRankable, runBest, vehicleModelOf, type SimRun } from "../../../modules/sim/api";
import { buildRecentRecords, lapCounts, lapSectorPieces, type RecordEvent } from "../../../modules/sim/lib/leaderboard";
import { courseLabel } from "./boards";

export type RunSort = "when" | "best" | "driver" | "course";
export interface RunFilter { query: string; mine: boolean; ranked: boolean; track: string | null; driverId: string | null }

export function filterRuns(runs: readonly SimRun[], f: RunFilter): SimRun[] {
  const words = f.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return runs.filter((r) => {
    if (f.mine && (!f.driverId || r.driverId !== f.driverId)) return false;
    if (f.ranked && !isRankable(r)) return false;
    if (f.track && r.track !== f.track) return false;
    if (!words.length) return true;
    const hay = `${r.driver} ${courseLabel(r.track)} ${r.trackName} ${r.session ?? ""} ${r.runId}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}
const when = (r: SimRun) => (r.startedAt && !Number.isNaN(Date.parse(r.startedAt)) ? Date.parse(r.startedAt) : -Infinity);
export function sortRuns(runs: readonly SimRun[], sort: RunSort): SimRun[] {
  // A run with no lap goes last; it is not the quickest.
  const t = (r: SimRun) => runBest(r) ?? Infinity;
  const newest = (a: SimRun, b: SimRun) => when(b) - when(a) || a.runId.localeCompare(b.runId);
  const byTime = (a: SimRun, b: SimRun) => (t(a) === t(b) ? newest(a, b) : t(a) - t(b));
  const cmp = sort === "best" ? byTime : sort === "driver" ? (a: SimRun, b: SimRun) => a.driver.localeCompare(b.driver) || byTime(a, b) : sort === "course" ? (a: SimRun, b: SimRun) => courseLabel(a.track).localeCompare(courseLabel(b.track)) || byTime(a, b) : (a: SimRun, b: SimRun) => { const x = when(a); const y = when(b); return x === y ? a.runId.localeCompare(b.runId) : y > x ? 1 : -1; };
  return [...runs].sort(cmp);
}
export interface Day { id: string; at: number | null; runs: SimRun[] }
/** By the day it was driven here, not in UTC. */
export function byDay(runs: readonly SimRun[]): Day[] {
  const out = new Map<string, Day>();
  for (const r of runs) {
    const t = when(r);
    const d = Number.isFinite(t) ? new Date(t) : null;
    const id = d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` : "none";
    const g = out.get(id);
    if (g) g.runs.push(r);
    else out.set(id, { id, at: d ? new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() : null, runs: [r] });
  }
  return [...out.values()];
}
/** Every record and personal best, by run. */
export function moments(runs: readonly SimRun[]): Map<string, RecordEvent> {
  return new Map(buildRecentRecords([...runs], Infinity).map((e) => [e.runId, e]));
}
export interface LapBar { lap: number; h: number; best: boolean; off: boolean }
/** Quicker is taller, as a share of this run's own spread. */
export function lapBars(r: SimRun, max = 14): LapBar[] {
  const laps = r.laps.length > max ? r.laps.slice(-max) : r.laps;
  const ok = r.laps.filter((l) => lapCounts(l) && Number.isFinite(l.total)).map((l) => l.total);
  if (!laps.length) return [];
  const lo = Math.min(...ok);
  const hi = Math.max(...ok);
  return laps.map((l) => ({ lap: l.lap, off: !lapCounts(l), best: l.lap === (r.stats.bestLapNumber ?? null), h: !lapCounts(l) ? 0.2 : hi - lo < 1e-6 ? 1 : 0.3 + 0.7 * ((hi - l.total) / (hi - lo)) }));
}
export const courseExtra = (r: SimRun): string => [vehicleModelOf(r) === 3 ? "4-wheel" : "", deviceClass(r) === "controller" ? "controller" : deviceClass(r) === "keyboard" ? "keyboard" : ""].filter(Boolean).join(", ");
export interface LapLoss { lap: number; total: number; loss: number; off: boolean; best: boolean; sectors: { time: number; loss: number; best: boolean }[] }
/** Each lap's sectors against the best of this run. Nothing is said about a lap without sector times. */
export function lapLoss(r: SimRun): LapLoss[] {
  const ok = r.laps.filter(lapCounts);
  const n = Math.max(0, ...r.laps.map((l) => l.sectors.length));
  const bestS = Array.from({ length: n }, (_, i) => Math.min(...ok.map((l) => lapSectorPieces(l)[i]?.time ?? Infinity)));
  // Purple is said once a sector: the lap that set it first. A tie after it is even, not best.
  const firstS = bestS.map((b, i) => ok.find((l) => lapSectorPieces(l)[i]?.time === b)?.lap ?? null);
  const top = Math.min(...ok.map((l) => l.total));
  return r.laps.map((l) => ({ lap: l.lap, total: l.total, loss: Number.isFinite(top) ? l.total - top : 0, off: !lapCounts(l), best: l.lap === (r.stats.bestLapNumber ?? null), sectors: hasTrustworthySectors(r) && l.sectors.length && l.sectors.every((s) => s !== null && s !== undefined) ? l.sectors.map((s, i) => { const p = lapSectorPieces(l)[i]; return { time: p?.time ?? s!, loss: Math.max(0, (p?.time ?? s!) - (Number.isFinite(bestS[i]!) ? bestS[i]! : s!)), best: !!p && p.time === bestS[i] && firstS[i] === l.lap }; }) : [] }));
}
