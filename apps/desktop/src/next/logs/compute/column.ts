/* A channel as it is drawn: its clock in plain numbers, its own unit, no copy of its values. */
import type { ChannelMeta, ChannelStore, RateGroup } from "@helios/store";
import { converter, sameUnit } from "../../../lib/logs/source-units";

/** A gap this many times the group's median step is a dropout. Same rule as the loader. */
export const DROPOUT_MEDIANS = 20;

interface Clock { t: Float64Array; gapUs: number; stepUs: number }
const clocks = new WeakMap<RateGroup, Clock>();

export function clockOf(group: RateGroup): Clock {
  const hit = clocks.get(group);
  if (hit) return hit;
  const n = group.time.length;
  const t = new Float64Array(n);
  for (let i = 0; i < n; i++) t[i] = Number(group.time[i]!);
  // The median of a few hundred steps is the median of them all.
  const gaps: number[] = [];
  const stride = Math.max(1, Math.floor(n / 512));
  for (let i = 1; i < n; i += stride) if (t[i]! > t[i - 1]!) gaps.push(t[i]! - t[i - 1]!);
  gaps.sort((a, b) => a - b);
  const median = gaps.length ? gaps[(gaps.length - 1) >> 1]! : 0;
  const c = { t, gapUs: median > 0 ? median * DROPOUT_MEDIANS : Infinity, stepUs: median };
  clocks.set(group, c);
  return c;
}

export interface Col {
  id: string;
  t: Float64Array;
  v: Float64Array;
  gapUs: number;
  stepUs: number;
  /** The requested channel: its name. */
  meta: ChannelMeta;
  /** Where the numbers come from: their unit and limits. */
  source: ChannelMeta;
  unit: string;
  /** Holds its value between samples: a gear, a switch. */
  step: boolean;
  /** Never changes unless the channel does: use it as a cache key. */
  group: RateGroup;
}

const colCache = new WeakMap<ChannelStore, { revision: number; map: Map<string, Col | null> }>();

export function colOf(store: ChannelStore, id: string): Col | null {
  let c = colCache.get(store);
  if (!c || c.revision !== store.revision) colCache.set(store, (c = { revision: store.revision, map: new Map() }));
  const hit = c.map.get(id);
  if (hit !== undefined) return hit;
  const raw = store.column(id);
  const col: Col | null = raw
    ? { id, ...clockOf(raw.group), v: raw.values, meta: raw.meta, source: raw.source, unit: raw.source.units, step: isStep(raw.source), group: raw.group }
    : null;
  c.map.set(id, col);
  return col;
}

export function isStep(m: Pick<ChannelMeta, "id" | "data_type" | "display_name">): boolean {
  return m.data_type === "enum" || m.data_type === "bool" || /\b(gear|status|switch|beacon|lap|sector|count|shifts?|fix_quality|drs|abs)\b/i.test(m.id.replace(/[_.]/g, " "));
}

/** Last index with t[i] <= us, or -1. */
export function indexAt(t: Float64Array, us: number): number {
  let lo = 0;
  let hi = t.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (t[mid]! <= us) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/** Null before the first sample, after the last, in a dropout, and where there is no number. */
export function valueAt(c: Pick<Col, "t" | "v" | "gapUs" | "step">, us: number): number | null {
  const n = c.t.length;
  if (!n || us < c.t[0]! || us > c.t[n - 1]!) return null;
  const i = indexAt(c.t, us);
  const a = c.v[i]!;
  if (!Number.isFinite(a)) return null;
  const t0 = c.t[i]!;
  if (c.step || i === n - 1 || us === t0) return a;
  const t1 = c.t[i + 1]!;
  if (t1 - t0 > c.gapUs) return null;
  const b = c.v[i + 1]!;
  return Number.isFinite(b) && t1 > t0 ? a + ((b - a) * (us - t0)) / (t1 - t0) : a;
}

/** The same channel of another run, in the first run's unit. Null when they cannot be compared. */
export function inUnit(c: Col, unit: string): { col: Col; map: (v: number) => number } | null {
  if (sameUnit(c.unit, unit)) return { col: c, map: (v) => v };
  const f = converter(c.unit, unit);
  return f ? { col: c, map: f } : null;
}
