/* What is worth a look in a run, and nothing that the data does not show. */
import type { ChannelMeta } from "@helios/store";
import { lapIndexAt } from "@helios/lib";
import type { LoadedSession } from "../../../lib/session";
import { plainUnit } from "../../../lib/logs/source-units";
import { channelName, fmtValue } from "../names";
import { colOf, indexAt, valueAt, type Col } from "./column";
import { noFixOf } from "./geo";
import { lapName, metersAt, subjectOf } from "./lap";
import type { Corner } from "./corners";
import { cornerNear } from "./corners";

export interface Finding {
  id: string;
  kind: "limit" | "unit" | "flat" | "gps" | "loader" | "math";
  /** Only an alarm limit. Drawn red with a solid mark. */
  red: boolean;
  title: string;
  text: string;
  channelId?: string;
  /** Where it is worst. */
  us?: number;
  lapIndex?: number;
  /** The stretch to draw as evidence. */
  from?: number;
  to?: number;
  limit?: number;
  low?: boolean;
}

export interface LimitState {
  channelId: string;
  name: string;
  warn?: number;
  alarm?: number;
  low: boolean;
  unit: string;
  /** Worst value reached while it counts. */
  worst: number | null;
  worstUs: number | null;
  crossed: "alarm" | "warn" | null;
}

export interface Findings {
  list: Finding[];
  limits: LimitState[];
  /** Channels in the run that have a limit whose unit the file does not say. */
  unconfirmed: string[];
}

/** Warn and alarm on the low side when alarm is under warn. */
export const isLowLimit = (m: Pick<ChannelMeta, "warn" | "alarm">): boolean => m.warn !== undefined && m.alarm !== undefined && m.alarm < m.warn;

const RUNNING_RPM = 1000;
const FLAT_FAMILIES: readonly RegExp[] = [
  /^drivetrain\.wheel_speed_(fl|fr|rl|rr)$/, /^suspension\.travel_(fl|fr|rl|rr)$/, /^tire\.surface_temp_(fl|fr|rl|rr)$/,
  /^brake\.(front|rear)_pressure$/, /^chassis\.strain_(fl|fr|rl|rr)$/, /^tire\.array_temp_.*$/,
];

const memo = new WeakMap<LoadedSession, { revision: number; errors: ReadonlyMap<string, string> | undefined; f: Findings }>();

export function findingsOf(s: LoadedSession, mathErrors?: ReadonlyMap<string, string>, corners?: { list: readonly Corner[] }): Findings {
  const hit = memo.get(s);
  if (hit && hit.revision === s.store.revision && hit.errors === mathErrors) return hit.f;
  const f = make(s, mathErrors, corners?.list ?? []);
  memo.set(s, { revision: s.store.revision, errors: mathErrors, f });
  return f;
}

interface Stretch { a: number; b: number; worst: number; worstUs: number }

/** Every stretch beyond a limit, from samples that count. */
function beyond(c: Col, limit: number, low: boolean, counts: (us: number) => boolean): Stretch[] {
  const out: Stretch[] = [];
  let cur: Stretch | null = null;
  for (let i = 0; i < c.t.length; i++) {
    const v = c.v[i]!;
    const us = c.t[i]!;
    const bad = Number.isFinite(v) && (low ? v < limit : v > limit) && counts(us);
    if (!bad) { cur = null; continue; }
    if (cur && us - cur.b > Math.max(c.gapUs, 0)) cur = null;
    if (!cur) { cur = { a: us, b: us, worst: v, worstUs: us }; out.push(cur); }
    cur.b = us;
    if (low ? v < cur.worst : v > cur.worst) { cur.worst = v; cur.worstUs = us; }
  }
  return out;
}

function whereWords(s: LoadedSession, us: number, corners: readonly Corner[]): { words: string[]; lapIndex?: number } {
  // One piece is not a lap.
  if (!s.laps || s.laps.laps.length < 2) return { words: [] };
  const i = lapIndexAt(s.laps, us);
  if (i < 0) return { words: [] };
  const words: string[] = [];
  const sub = subjectOf(s, i);
  if (sub?.dist && s.laps.laps[i]!.trusted && corners.length) {
    const c = cornerNear(corners, metersAt(sub, us) / sub.len, sub.len);
    if (c) words.push(c.name);
  }
  const n = lapName(s.laps.laps, i);
  words.push(n === "Out" ? "out lap" : n === "In" ? "in lap" : n.toLowerCase());
  return { words, lapIndex: i };
}

const secs = (us: number): string => {
  const x = us / 1e6;
  return x < 10 ? `${x.toFixed(1)} s` : x < 120 ? `${Math.round(x)} s` : `${Math.round(x / 60)} min`;
};

function make(s: LoadedSession, mathErrors: ReadonlyMap<string, string> | undefined, corners: readonly Corner[]): Findings {
  const list: Finding[] = [];
  const limits: LimitState[] = [];
  const unconfirmed: string[] = [];
  const units: Finding[] = [];
  const rpm = colOf(s.store, "engine.rpm");

  for (const m of s.store.list()) {
    if (m.warn === undefined && m.alarm === undefined) continue;
    const c = colOf(s.store, m.id);
    if (!c) continue;
    const src = c.source;
    const name = channelName(m);
    // Remapped onto a channel without limits, or a unit nobody stated.
    if (src.source !== "math" && src.source_units === undefined) {
      unconfirmed.push(m.id);
      units.push({ id: `unit:${m.id}`, kind: "unit", red: false, channelId: m.id, title: `${name}: unit not confirmed`, text: `The file does not say it is in ${plainUnit(m.units) || "any unit"}. Its limit was not checked.` });
      continue;
    }
    if (src.warn === undefined && src.alarm === undefined) continue;
    const low = isLowLimit(src);
    const pressure = low && /pressure/i.test(src.id + src.display_name);
    const counts = pressure && rpm ? (us: number) => (valueAt(rpm, us) ?? 0) > RUNNING_RPM : () => true;
    const st: LimitState = { channelId: m.id, name, warn: src.warn, alarm: src.alarm, low, unit: src.units, worst: null, worstUs: null, crossed: null };
    for (let i = 0; i < c.t.length; i++) {
      const v = c.v[i]!;
      if (!Number.isFinite(v) || (st.worst !== null && (low ? v >= st.worst : v <= st.worst))) continue;
      if (!counts(c.t[i]!)) continue;
      st.worst = v;
      st.worstUs = c.t[i]!;
    }
    limits.push(st);
    for (const which of ["alarm", "warn"] as const) {
      const limit = src[which];
      if (typeof limit !== "number" || !Number.isFinite(limit)) continue;
      const all = beyond(c, limit, low, counts);
      if (!all.length) continue;
      st.crossed ??= which;
      const longest = all.reduce((a, b) => (b.b - b.a > a.b - a.a ? b : a));
      const worst = all.reduce((a, b) => (low ? b.worst < a.worst : b.worst > a.worst) ? b : a);
      const w = whereWords(s, worst.worstUs, corners);
      const unit = plainUnit(src.units);
      list.push({
        id: `${which}:${m.id}`, kind: "limit", red: which === "alarm", channelId: m.id, limit, low,
        title: `${name} ${low ? "under" : "over"} ${limit.toLocaleString("en-US", { maximumFractionDigits: 3 })}${unit ? ` ${unit}` : ""}`,
        text: [
          `${[...w.words.map((x, k) => (k === 0 ? x.replace(/^./, (c) => c.toUpperCase()) : x)), secs(longest.b - longest.a + c.stepUs)].join(", ")}${pressure && rpm ? " while running" : ""}.`,
          `${low ? "Lowest" : "Highest"} ${fmtValue(worst.worst, m)}.`,
          all.length > 1 ? `${all.length} times.` : "",
        ].filter(Boolean).join(" "),
        us: worst.worstUs, lapIndex: w.lapIndex,
        from: worst.worstUs - 6e6, to: worst.worstUs + 6e6,
      });
      break;
    }
  }

  if (units.length === 1) list.push(units[0]!);
  else if (units.length) {
    // One line for all of them: the file either says its units or it does not.
    const names = unconfirmed.map((id) => channelName(s.store.get(id)!));
    list.push({ id: "units", kind: "unit", red: false, title: `${units.length} limits not checked`, text: `The file does not say the units of ${names.slice(0, 3).join(", ")}${names.length > 3 ? ` and ${names.length - 3} more` : ""}.` });
  }

  for (const fam of FLAT_FAMILIES) {
    const ids = s.store.list().filter((m) => fam.test(m.id)).map((m) => m.id);
    if (ids.length < 2) continue;
    const cols = ids.map((id) => colOf(s.store, id)).filter((c): c is Col => !!c);
    const span = cols.map((c) => {
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < c.v.length; i++) { const v = c.v[i]!; if (v < lo) lo = v; if (v > hi) hi = v; }
      return { c, lo, hi };
    });
    if (!span.some((x) => x.hi - x.lo > 1e-6)) continue;
    for (const x of span) {
      if (!Number.isFinite(x.lo) || x.hi - x.lo > 1e-9) continue;
      list.push({
        id: `flat:${x.c.id}`, kind: "flat", red: false, channelId: x.c.id,
        title: `${channelName(x.c.meta)} flat at ${fmtValue(x.lo, x.c.meta)}`, text: "The whole run. The others move.",
        us: x.c.t[0]!, from: x.c.t[0]!, to: x.c.t[x.c.t.length - 1]!,
      });
    }
  }

  const nf = noFixOf(s);
  if (nf) {
    const w = whereWords(s, nf.startUs, []);
    list.push({ id: "gps", kind: "gps", red: false, title: `No GPS fix, first ${secs(nf.endUs - nf.startUs)}`, text: w.words.length ? `${w.words.join(", ").replace(/^./, (c) => c.toUpperCase())}.` : "Start of the run.", us: nf.startUs, lapIndex: w.lapIndex, from: nf.startUs, to: nf.endUs });
  }

  list.push(...loaderFindings(s.warnings ?? []));
  for (const [id, err] of mathErrors ?? []) {
    list.push({ id: `math:${id}`, kind: "math", red: false, channelId: id, title: `${id === "*" ? "Math" : id} could not be computed`, text: ascii(err) });
  }
  const rank = (f: Finding) => (f.red ? 0 : f.kind === "limit" ? 1 : f.kind === "flat" ? 2 : f.kind === "gps" ? 3 : f.kind === "math" ? 4 : f.kind === "unit" ? 5 : 6);
  list.sort((a, b) => rank(a) - rank(b));
  return { list, limits, unconfirmed };
}

const ascii = (s: string) => s.replace(/[\u2013\u2014]/g, ",").replace(/[^\x20-\x7e]/g, "").slice(0, 200);

/** The loader's own words, gathered by kind so 78 of one kind are one line. */
export function loaderFindings(warnings: readonly string[]): Finding[] {
  const out: Finding[] = [];
  const add = (id: string, title: string, text: string) => out.push({ id: `loader:${id}`, kind: "loader", red: false, title, text });
  const semantic = warnings.filter((w) => /semantic-mapped to/.test(w) && !/would have/.test(w)).map((w) => /channel `(.+?)` semantic-mapped to `.+?` \((.+?)\)/.exec(w)).filter((m): m is RegExpExecArray => !!m);
  if (semantic.length) add("named", `${semantic.length === 1 ? "1 column" : `${semantic.length} columns`} matched by name`, semantic.slice(0, 3).map((m) => `${ascii(m[1]!)} as ${ascii(m[2]!)}`).join(". ") + (semantic.length > 3 ? ` and ${semantic.length - 3} more.` : "."));
  for (const w of warnings) {
    const m = /column `(.+?)` has (\d+)\/(\d+) non-empty cells/.exec(w);
    if (m) add(`cells:${m[1]}`, `${ascii(m[1]!)} is not all numbers`, `${Number(m[2]).toLocaleString("en-US")} of ${Number(m[3]).toLocaleString("en-US")} cells are not numbers.`);
  }
  const twice = warnings.filter((w) => /already claimed/.test(w));
  if (twice.length) add("claimed", `${twice.length === 1 ? "1 column" : `${twice.length} columns`} kept their own name`, "Another column already had that channel. Remap in the channel's details.");
  const rate = warnings.filter((w) => /rate group/.test(w));
  if (rate.length) add("rate", "Sample rate differs from the channel list", ascii(rate[0]!).replace(/`/g, ""));
  const units = warnings.filter((w) => / is in .+(, so its limits)/.test(w));
  if (units.length) add("units", "Limits not used", ascii(units[0]!) + (units.length > 1 ? `. ${units.length - 1} more.` : "."));
  return out;
}

/** The value is beyond a limit of its channel. */
export function beyondLimit(m: Pick<ChannelMeta, "warn" | "alarm" | "source_units" | "source">, v: number | null): "alarm" | "warn" | null {
  if (v === null || (m.source !== "math" && m.source_units === undefined)) return null;
  const low = isLowLimit(m);
  const over = (l: number | undefined) => l !== undefined && (low ? v < l : v > l);
  return over(m.alarm) ? "alarm" : over(m.warn) ? "warn" : null;
}

export { indexAt };
