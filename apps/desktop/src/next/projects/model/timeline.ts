import type { TaskDependency, TaskRow } from "@helios/pm-ui";
import { dayIso, dayNumber } from "@pm/lib/taskGraph";
import { goodDate } from "./tasks";

/** Days along the plot. `t0` is the day number at the left edge (it may be a fraction while panning). */
export interface Axis {
  t0: number;
  /** px per day */
  day: number;
  width: number;
}

export interface Span {
  start: number;
  due: number;
  /** Only one of the two dates is real: the other end is not known. */
  open: "start" | "due" | null;
}

/** Where a task sits in time, in day numbers, or null. A task with one date is one day long and says so. */
export function spanOf(t: Pick<TaskRow, "start_date" | "due_date">): Span | null {
  const s = goodDate(t.start_date) ? dayNumber(t.start_date) : null;
  const d = goodDate(t.due_date) ? dayNumber(t.due_date) : null;
  if (s === null && d === null) return null;
  if (s === null) return { start: d!, due: d!, open: "start" };
  if (d === null) return { start: s, due: s, open: "due" };
  return d < s ? null : { start: s, due: d, open: null };
}

export interface Bar {
  x: number;
  w: number;
  /** Entirely left or right of the plot. */
  off: "left" | "right" | null;
}

/** Exactly its dates: `(due - start + 1) x day`. Never widened to fit a name. */
export function barFor(s: Span, a: Axis): Bar {
  const x = (s.start - a.t0) * a.day;
  const w = (s.due - s.start + 1) * a.day;
  return { x, w, off: x + w <= 0 ? "left" : x >= a.width ? "right" : null };
}

/** Day scales, coarse to fine: the whole season, eight weeks, two weeks. */
export const SCALES = [2.4, 3.6, 5.5, 9, 14, 22, 36] as const;
export const EIGHT_WEEKS = 9;
export function stepScale(day: number, dir: 1 | -1): number {
  const list = dir > 0 ? SCALES.find((s) => s > day + 0.01) : [...SCALES].reverse().find((s) => s < day - 0.01);
  return list ?? day;
}

/** Monday on or before. */
export const monday = (n: number): number => n - ((((n + 3) % 7) + 7) % 7);

export interface Tick {
  day: number;
  x: number;
  label: string;
  major: boolean;
}

/** Monday weeks, or months when a week is under 40 px. */
export function ticks(a: Axis, dayText: (iso: string) => string): Tick[] {
  const out: Tick[] = [];
  const end = a.t0 + a.width / a.day;
  if (a.day * 7 < 40) {
    let iso = dayIso(Math.floor(a.t0)).slice(0, 7);
    for (let guard = 0; guard < 60; guard++) {
      const n = dayNumber(iso + "-01");
      if (n > end) break;
      out.push({ day: n, x: (n - a.t0) * a.day, label: MON[Number(iso.slice(5, 7)) - 1]! + (iso.endsWith("-01") ? ` ${iso.slice(0, 4)}` : ""), major: true });
      const y = Number(iso.slice(0, 4));
      const m = Number(iso.slice(5, 7));
      iso = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
    }
    return out;
  }
  const step = a.day >= 34 ? 1 : 7;
  for (let n = step === 7 ? monday(Math.floor(a.t0)) : Math.floor(a.t0); n <= end; n += step) {
    const mon = monday(n) === n;
    const iso = dayIso(n);
    out.push({ day: n, x: (n - a.t0) * a.day, label: step === 7 || mon || iso.endsWith("-01") ? dayText(iso) : String(Number(iso.slice(8))), major: mon });
  }
  return out;
}
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Saturdays, as x and width of the weekend, clipped to the plot. */
export function weekends(a: Axis): { x: number; w: number }[] {
  if (a.day < 5) return [];
  const out: { x: number; w: number }[] = [];
  for (let n = monday(Math.floor(a.t0)) - 2; n <= a.t0 + a.width / a.day; n += 7) {
    const x = (n - a.t0) * a.day;
    if (x + 2 * a.day > 0 && x < a.width) out.push({ x, w: 2 * a.day });
  }
  return out;
}

/* ---------- waiting lines ---------- */

export interface RowBox {
  /** Top of the row, px from the top of the plot. */
  y: number;
  h: number;
  bar: Bar;
}

export interface Route {
  d: string;
  /** Arrow tip and which way it points. */
  tip: { x: number; y: number; down: boolean };
}

const BAR = 16;
const R = 4;

/**
 * Orthogonal, in the 12 px gap between rows, from the end of the first bar to
 * the start of the second. The long vertical runs where no bar in between would
 * be crossed. `blockers` are the bars of the rows between the two.
 */
export function routeEdge(from: RowBox, to: RowBox, blockers: readonly Bar[], width: number): Route {
  const down = to.y > from.y;
  const fy = from.y + from.h / 2;
  const tyEdge = down ? to.y + (to.h - BAR) / 2 : to.y + (to.h + BAR) / 2;
  // In the gap on the near side of the target row.
  const gap = down ? to.y + 1 : to.y + to.h - 1;
  const x1 = from.bar.x + from.bar.w;
  const tipX = to.bar.x + Math.min(6, to.bar.w / 2);
  const free = (x: number) => !blockers.some((b) => b.off === null && x >= b.x - 4 && x <= b.x + b.w + 4);
  // Straight down from the end of the bar when the target starts right there.
  let vx = x1 + 7;
  const tries: number[] = [x1 + 7];
  for (let k = 1; k <= 24; k++) {
    tries.push(x1 + 7 + k * 8);
    if (x1 + 7 - k * 8 > from.bar.x + from.bar.w) tries.push(x1 + 7 - k * 8);
  }
  for (const b of blockers) tries.push(b.x + b.w + 7, b.x - 7);
  const ok = tries.filter((x) => x >= x1 + 3 && free(x)).sort((p, q) => Math.abs(p - x1) + Math.abs(p - tipX) * 0.4 - (Math.abs(q - x1) + Math.abs(q - tipX) * 0.4))[0];
  if (ok !== undefined) vx = ok;
  vx = Math.min(vx, Math.max(x1 + 7, width + 40));
  const v = down ? 1 : -1;
  const dir = tipX >= vx ? 1 : -1;
  const reach = Math.abs(tipX - vx);
  const r = Math.min(R, Math.abs(gap - fy) / 2, reach / 2);
  if (reach < 2) {
    return { d: `M${x1} ${fy}H${vx - R}Q${vx} ${fy} ${vx} ${fy + v * R}V${tyEdge - v * 4}`, tip: { x: vx, y: tyEdge, down } };
  }
  const d =
    `M${x1} ${fy}H${vx - r}Q${vx} ${fy} ${vx} ${fy + v * r}` +
    `V${gap - v * r}Q${vx} ${gap} ${vx + dir * r} ${gap}` +
    `H${tipX - dir * Math.min(2, reach / 2)}Q${tipX} ${gap} ${tipX} ${gap + v * 2}V${tyEdge - v * 4}`;
  return { d, tip: { x: tipX, y: tyEdge, down } };
}

/* ---------- packing (the whole car, the calendar) ---------- */

export interface Packed<T> {
  item: T;
  lane: number;
}

/** Into at most `lanes` lanes, first fit by start. What does not fit is counted, not hidden. */
export function pack<T>(items: readonly T[], span: (t: T) => Span, lanes: number): { placed: Packed<T>[]; left: T[] } {
  const ends: number[] = [];
  const placed: Packed<T>[] = [];
  const left: T[] = [];
  for (const item of [...items].sort((a, b) => span(a).start - span(b).start || span(b).due - span(a).due)) {
    const s = span(item);
    let lane = ends.findIndex((e) => e < s.start);
    if (lane < 0) {
      if (ends.length >= lanes) {
        left.push(item);
        continue;
      }
      lane = ends.length;
      ends.push(0);
    }
    ends[lane] = s.due;
    placed.push({ item, lane });
  }
  return { placed, left };
}

/** Edges with at least one end in `ids` (the rows drawn). */
export const edgesTouching = (deps: readonly TaskDependency[], ids: ReadonlySet<string>): TaskDependency[] => deps.filter((d) => ids.has(d.predecessor_id) && ids.has(d.successor_id));
