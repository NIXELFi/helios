/* One lap (or a whole run) and the way along it. */
import type { Lap } from "@helios/lib";
import { speedToMs } from "@helios/lib";
import type { LoadedSession } from "../../../lib/session";
import { pickSpeedChannel } from "../../../lib/lap-config";
import { colOf, indexAt, valueAt, type Col } from "./column";

export interface Dist {
  /** Moments, first is the start, last is the end. */
  us: Float64Array;
  /** Meters since the start, never going back. */
  m: Float64Array;
  /** The channel it was integrated from. */
  from: string;
}

export interface Subject {
  key: string;
  session: LoadedSession;
  /** Null: the whole run. */
  lapIndex: number | null;
  lap: Lap | null;
  startUs: number;
  endUs: number;
  dist: Dist | null;
  /** Meters, or 0. */
  len: number;
}

/** What distance is integrated from: the lap setup's pick, then the first that moves. */
export function speedIdOf(s: LoadedSession): string | undefined {
  const c = s.lapConfig.speedChannelId;
  if (c !== undefined && colOf(s.store, c)) return c;
  return pickSpeedChannel(s.store);
}

const subjects = new WeakMap<LoadedSession, Map<string, Subject>>();

export function subjectOf(session: LoadedSession, lapIndex: number | null): Subject | null {
  const lap = lapIndex === null ? null : (session.laps?.laps[lapIndex] ?? null);
  if (lapIndex !== null && !lap) return null;
  let map = subjects.get(session);
  if (!map) subjects.set(session, (map = new Map()));
  const key = `${session.id}:${lapIndex ?? "all"}:${session.store.revision}`;
  const hit = map.get(key);
  if (hit) return hit;
  const ext = session.store.extentUs();
  const startUs = lap ? lap.startUs : ext.startUs;
  const endUs = lap ? lap.endUs : ext.endUs;
  const dist = lap ? distance(session, startUs, endUs) : null;
  const s: Subject = { key, session, lapIndex, lap, startUs, endUs, dist, len: dist ? dist.m[dist.m.length - 1]! : 0 };
  if (map.size > 64) map.clear();
  map.set(key, s);
  return s;
}

function distance(session: LoadedSession, startUs: number, endUs: number): Dist | null {
  const id = speedIdOf(session);
  const c = id ? colOf(session.store, id) : null;
  if (!id || !c || !c.t.length) return null;
  const k = speedToMs(c.unit);
  const i0 = indexAt(c.t, startUs);
  const i1 = indexAt(c.t, endUs);
  const us: number[] = [startUs];
  const sp: number[] = [valueAt(c, startUs) ?? NaN];
  for (let i = Math.max(0, i0 + 1); i <= i1; i++) {
    if (c.t[i]! <= startUs || c.t[i]! >= endUs) continue;
    us.push(c.t[i]!);
    sp.push(c.v[i]!);
  }
  us.push(endUs);
  sp.push(valueAt(c, endUs) ?? sp[sp.length - 1]!);
  const m = new Float64Array(us.length);
  let last = NaN;
  for (let i = 0; i < us.length; i++) {
    const v = Number.isFinite(sp[i]!) ? Math.max(0, sp[i]! * k) : NaN;
    if (i > 0) {
      const a = Number.isFinite(last) ? last : Number.isFinite(v) ? v : 0;
      const b = Number.isFinite(v) ? v : a;
      m[i] = m[i - 1]! + (0.5 * (a + b) * (us[i]! - us[i - 1]!)) / 1e6;
    }
    if (Number.isFinite(v)) last = v;
  }
  return m[m.length - 1]! > 5 ? { us: Float64Array.from(us), m, from: id } : null;
}

const lerpAt = (xs: Float64Array, ys: Float64Array, x: number): number => {
  const n = xs.length;
  if (x <= xs[0]!) return ys[0]!;
  if (x >= xs[n - 1]!) return ys[n - 1]!;
  const i = indexAt(xs, x);
  const d = xs[i + 1]! - xs[i]!;
  return d > 0 ? ys[i]! + ((ys[i + 1]! - ys[i]!) * (x - xs[i]!)) / d : ys[i]!;
};

export const metersAt = (s: Subject, us: number): number => (s.dist ? lerpAt(s.dist.us, s.dist.m, us) : 0);

/** When the car passed this point. Where it stood still, the first moment. */
export function usAtMeters(s: Subject, m: number): number {
  if (!s.dist) return s.startUs;
  const { us, m: ms } = s.dist;
  const n = ms.length;
  if (m <= 0) return us[0]!;
  if (m >= ms[n - 1]!) return us[n - 1]!;
  let lo = 0;
  let hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (ms[mid]! < m) lo = mid + 1;
    else hi = mid;
  }
  const i = Math.max(1, lo);
  const d = ms[i]! - ms[i - 1]!;
  return d > 0 ? us[i - 1]! + ((us[i]! - us[i - 1]!) * (m - ms[i - 1]!)) / d : us[i - 1]!;
}

/** The samples of one channel inside a lap, with points exactly on its edges. */
export function lapTrace(session: LoadedSession, lap: Pick<Lap, "startUs" | "endUs">, channelId: string): { t: Float64Array; v: Float64Array } | null {
  const c = colOf(session.store, channelId);
  if (!c) return null;
  return sliceWithEdges(c, lap.startUs, lap.endUs);
}

export function sliceWithEdges(c: Col, startUs: number, endUs: number): { t: Float64Array; v: Float64Array } {
  const t: number[] = [startUs];
  const v: number[] = [valueAt(c, startUs) ?? NaN];
  const i1 = indexAt(c.t, endUs);
  for (let i = Math.max(0, indexAt(c.t, startUs) + 1); i <= i1; i++) {
    if (c.t[i]! >= endUs || c.t[i]! <= startUs) continue;
    t.push(c.t[i]!);
    v.push(c.v[i]!);
  }
  t.push(endUs);
  v.push(valueAt(c, endUs) ?? NaN);
  return { t: Float64Array.from(t), v: Float64Array.from(v) };
}

/** `Lap 4`, `Out`, `In`. */
export function lapName(laps: readonly Lap[], i: number): string {
  const l = laps[i];
  if (!l) return "";
  if (laps.length === 1 && !l.trusted) return "Whole run";
  if (!l.trusted && i === 0 && l.index === 0) return "Out";
  if (!l.trusted && i === laps.length - 1 && i > 0) return "In";
  return `Lap ${l.index}`;
}
