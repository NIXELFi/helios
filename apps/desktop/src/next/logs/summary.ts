/* What another place may show of the last run without reading its file again. This computer only. */
import type { LoadedSession } from "../../lib/session";
import { cleanTrack } from "./compute/geo";
import { findingsOf } from "./compute/findings";
import { lapTime } from "./names";

export interface LastRun {
  id: string;
  path: string;
  label: string;
  /** Best counted lap, as written. */
  best: string | null;
  /** The best lap's path, 0 to 1 across its longer side, north up. Null without a position. */
  track: [number, number][] | null;
  /** The worst limit, in words. */
  finding: { title: string; text: string; red: boolean } | null;
  seen: string;
}

const KEY = "helios.logs.last.v1";

export function summarize(run: LoadedSession): LastRun | null {
  if (!run.sourcePath || run.temporary) return null;
  const i = run.laps?.bestLapIndex ?? -1;
  const lap = i >= 0 ? run.laps!.laps[i]! : null;
  const t = cleanTrack(run, lap?.startUs, lap?.endUs) ?? cleanTrack(run);
  let track: [number, number][] | null = null;
  if (t && t.x.length > 8) {
    const x0 = Math.min(...t.x), x1 = Math.max(...t.x), y0 = Math.min(...t.y), y1 = Math.max(...t.y);
    const k = 1 / Math.max(1, x1 - x0, y1 - y0);
    const st = Math.max(1, Math.floor(t.x.length / 160));
    track = [];
    for (let j = 0; j < t.x.length; j += st) track.push([+((t.x[j]! - x0) * k).toFixed(3), +((y1 - t.y[j]!) * k).toFixed(3)]);
  }
  const f = findingsOf(run).list.find((x) => x.kind === "limit");
  return { id: run.id, path: run.sourcePath, label: run.label, best: lap ? lapTime(lap.durationS) : null, track, finding: f ? { title: f.title, text: f.text, red: f.red } : null, seen: new Date().toISOString() };
}

export function rememberRun(run: LoadedSession): void {
  try {
    const s = summarize(run);
    if (s) localStorage.setItem(KEY, JSON.stringify(s));
  } catch { /* a convenience */ }
}

/** Null when no run was seen on this computer. */
export function lastRunSummary(): LastRun | null {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? "null") as LastRun | null;
    return s && typeof s.id === "string" && typeof s.path === "string" && typeof s.label === "string" ? s : null;
  } catch {
    return null;
  }
}
