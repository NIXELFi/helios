import type { LapRef, LapSelection, LapSet } from "@helios/lib";
import type { SavedLapSelection } from "../app-state";

/** As much of a run as picking laps needs. */
export interface LapRun {
  id: string;
  laps: LapSet | null;
}

/** Positions in `laps` of the counted laps, fastest first. */
export function countedByTime(set: LapSet | null): number[] {
  if (!set) return [];
  return set.laps
    .map((l, i) => ({ l, i }))
    .filter((x) => x.l.trusted)
    .sort((a, b) => a.l.durationS - b.l.durationS || a.i - b.i)
    .map((x) => x.i);
}

/** Best lap against second best. */
export function autoPick(run: LapRun | null | undefined): LapSelection {
  const order = countedByTime(run?.laps ?? null);
  const ref = (i: number | undefined): LapRef | null => (run && i !== undefined ? { sessionId: run.id, lapIndex: i } : null);
  return { main: ref(order[0]), ref: ref(order[1]), overlays: [] };
}

export function validRef(r: LapRef | null | undefined, runs: readonly LapRun[]): LapRef | null {
  if (!r) return null;
  const s = runs.find((x) => x.id === r.sessionId);
  if (!s?.laps) return null;
  return r.lapIndex >= 0 && r.lapIndex < s.laps.laps.length ? r : null;
}

/** The part of a saved selection that the loaded runs can show. */
export function resolveSaved(saved: SavedLapSelection | null, runs: readonly LapRun[]): LapSelection | null {
  if (!saved) return null;
  const main = validRef(saved.main, runs);
  const ref = validRef(saved.ref, runs);
  const overlays = (saved.overlays ?? []).map((r) => validRef(r, runs)).filter((r): r is LapRef => r !== null);
  return main || ref || overlays.length ? { main, ref, overlays } : null;
}

/** Every lap of a saved selection can be shown. */
export function fullyResolved(saved: SavedLapSelection | null, got: LapSelection | null): boolean {
  if (!saved) return true;
  return (!saved.main || !!got?.main) && (!saved.ref || !!got?.ref) && (saved.overlays ?? []).length === (got?.overlays.length ?? 0);
}

/**
 * After a run's laps were cut differently. The same crossings (a lap marked as
 * not counted, a note) keep every pick; other crossings pick that run's best
 * again, and its overlays are dropped.
 */
export function afterLapsChanged(cur: LapSelection, run: LapRun, before: LapSet | null): LapSelection {
  const same = !!before && !!run.laps && before.laps.length === run.laps.laps.length
    && before.laps.every((l, i) => l.startUs === run.laps!.laps[i]!.startUs && l.endUs === run.laps!.laps[i]!.endUs);
  if (same) return cur;
  const mine = (r: LapRef | null) => r?.sessionId === run.id;
  const order = countedByTime(run.laps);
  const at = (i: number | undefined): LapRef | null => (i === undefined ? null : { sessionId: run.id, lapIndex: i });
  const main = mine(cur.main) ? at(order[0]) : cur.main;
  const ref = mine(cur.ref) ? at(mine(cur.main) ? order[1] : order[0]) : cur.ref;
  return { main, ref, overlays: cur.overlays.filter((r) => !mine(r)) };
}

export type LapRole = "main" | "ref" | "overlay" | null;
export function roleOf(r: LapRef, sel: LapSelection): LapRole {
  const eq = (a: LapRef | null) => a?.sessionId === r.sessionId && a.lapIndex === r.lapIndex;
  if (eq(sel.main)) return "main";
  if (eq(sel.ref)) return "ref";
  return sel.overlays.some((o) => eq(o)) ? "overlay" : null;
}
