/* Where a moment is across the plot: meters along the lap, or seconds since it began. */
import { metersAt, usAtMeters, type Subject } from "./lap";
import type { Col } from "./column";
import { indexAt } from "./column";

export type AxisMode = "distance" | "time";

export interface Axis {
  mode: AxisMode;
  main: Subject;
  /** Full width in its own unit. */
  len: number;
  xOf: (us: number) => number;
  usOf: (x: number) => number;
}

export function axisOf(main: Subject, want: AxisMode): Axis {
  const mode: AxisMode = want === "distance" && main.dist ? "distance" : "time";
  return mode === "distance"
    ? { mode, main, len: main.len, xOf: (us) => metersAt(main, us), usOf: (x) => usAtMeters(main, x) }
    : { mode, main, len: Math.max(1e-6, (main.endUs - main.startUs) / 1e6), xOf: (us) => (us - main.startUs) / 1e6, usOf: (x) => main.startUs + x * 1e6 };
}

/** Another lap laid over the main one: the same point of the lap, or the same time since its start. */
export interface Overlay {
  subject: Subject;
  xOf: (us: number) => number;
  usOf: (x: number) => number;
}

export function overlayOn(axis: Axis, subject: Subject): Overlay {
  if (axis.mode === "distance" && subject.dist) {
    const k = axis.len / subject.len;
    return { subject, xOf: (us) => metersAt(subject, us) * k, usOf: (x) => usAtMeters(subject, x / k) };
  }
  return { subject, xOf: (us) => (us - subject.startUs) / 1e6, usOf: (x) => subject.startUs + x * 1e6 };
}

export interface Xs { i0: number; i1: number; xs: Float64Array }
const xsCache = new WeakMap<object, Map<string, Xs>>();

/**
 * The x of every sample of a channel's clock inside a lap, plus one on either
 * side so lines run to the edge. Shared by every channel on that clock.
 */
export function xsFor(place: { xOf: (us: number) => number; subject: Subject; cacheOn: object; key: string }, col: Col): Xs {
  let m = xsCache.get(place.cacheOn);
  if (!m) xsCache.set(place.cacheOn, (m = new Map()));
  const key = `${place.key}|${col.group.id}`;
  const hit = m.get(key);
  if (hit) return hit;
  const { startUs, endUs } = place.subject;
  const i0 = Math.max(0, indexAt(col.t, startUs));
  const i1 = Math.min(col.t.length - 1, indexAt(col.t, endUs) + 1);
  const n = Math.max(0, i1 - i0 + 1);
  const xs = new Float64Array(n);
  for (let j = 0; j < n; j++) {
    const us = col.t[i0 + j]!;
    // Outside the lap the axis is flat; keep those samples outside the plot instead of on its edge.
    xs[j] = us < startUs ? place.xOf(startUs) - ((startUs - us) / 1e6) * 1e-3 - 1e-9 : us > endUs ? place.xOf(endUs) + ((us - endUs) / 1e6) * 1e-3 + 1e-9 : place.xOf(us);
  }
  const r = { i0, i1, xs };
  if (m.size > 60) m.clear();
  m.set(key, r);
  return r;
}
