import { useCallback, useEffect, useMemo, useState } from "react";
import { useSupabaseClient } from "@helios/auth";
import { usePmStore } from "./pmStore";
import { isPlausibleIsoDate } from "./plausibleDate";
import { fetchTaskHistory, type TaskHistoryFailure, type TaskHistoryRow } from "./taskHistory";
import {
  attentionLists,
  buildProductivity,
  isoWeekStart,
  localDayKey,
  MAX_WEEK_COLUMNS,
  sliceWindow,
  stateCounts,
  subteamSummaries,
  weeklyCompletions,
  windowDeltas,
  workload,
  type AttentionLists,
  type ProductivityMetrics,
  type StateCounts,
  type SubteamSummary,
  type WindowDeltas,
  type Workload,
} from "./productivityMetrics";

// The range, the one history pull and every number derived from it. Used by the
// classic Productivity view and by Projects > Progress in the next UI.

export const PRESETS = [
  { key: "week", label: "This week", weeks: null },
  { key: "4w", label: "4 weeks", weeks: 4 },
  { key: "12w", label: "12 weeks", weeks: 12 },
  { key: "season", label: "Season", weeks: null },
  { key: "custom", label: "Custom", weeks: null },
] as const;

export type PresetKey = (typeof PRESETS)[number]["key"];

export const MS_PER_DAY = 1000 * 60 * 60 * 24;

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

export function toDayInput(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function fromDayInput(s: string): Date | null {
  const [y, m, d] = s.split("-").map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d);
}

/**
 * The competition season starts on JUNE 1 — the design year begins right after
 * competition, not with the academic calendar. (There is no season table in
 * `pm`; this is the window the team plans its car around.)
 */
export function seasonStart(now: Date): Date {
  const june = new Date(now.getFullYear(), 5, 1);
  return now >= june ? june : new Date(now.getFullYear() - 1, 5, 1);
}

export function presetRange(key: PresetKey, now: Date): { from: Date; to: Date } | null {
  const to = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  if (key === "season") return { from: seasonStart(now), to };
  // "This week" is the ISO week so far — Monday to now — because that is the
  // question a lead asks on any given morning, not "the last seven days".
  if (key === "week") return { from: isoWeekStart(now), to };
  const preset = PRESETS.find((p) => p.key === key);
  if (!preset?.weeks) return null;
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - preset.weeks * 7);
  return { from, to };
}

export const OPEN_STATUSES = ["not_started", "in_progress", "blocked", "needs_review"] as const;
export const SPARK_WEEKS = 12;
export const STRIP_MIN_WEEKS = 8;

export interface Range {
  from: Date;
  to: Date;
}

/**
 * The comparison window. Same length, ending the instant before `r` starts —
 * except for "This week", which compares against ALL of last week: on a
 * Monday morning the same-length rule would compare one day against one day
 * and read "0 vs 0", which answers nothing. A partial week against a full one
 * is the comparison a lead actually makes, and the label says so.
 */
export function previousRange(r: Range, key: PresetKey): Range {
  const to = new Date(r.from.getTime() - 1);
  if (key === "week") {
    const from = isoWeekStart(r.from);
    from.setDate(from.getDate() - 7);
    return { from, to };
  }
  const len = r.to.getTime() - r.from.getTime();
  return { from: new Date(to.getTime() - len), to };
}

/**
 * ONE RPC pull feeds three readings: the selected window, the previous window
 * (deltas) and the trailing twelve weeks (sparklines and the Weeks strip's
 * context columns). Fetching the union and slicing client-side is cheaper than
 * three round trips and gives one loading state instead of three.
 */
export function fetchRange(r: Range, key: PresetKey): Range {
  const prev = previousRange(r, key);
  const context = isoWeekStart(r.to);
  context.setDate(context.getDate() - 7 * (SPARK_WEEKS - 1));
  // Never pull more than two max-length windows (current + previous).
  const floor = new Date(r.to.getTime());
  floor.setDate(floor.getDate() - 2 * 7 * MAX_WEEK_COLUMNS);
  const from = new Date(Math.max(floor.getTime(), Math.min(prev.from.getTime(), context.getTime())));
  return { from, to: r.to };
}

export function compareLabel(key: PresetKey, r: Range): string {
  if (key === "week") return "vs all of last week";
  if (key === "4w") return "vs previous 4 weeks";
  if (key === "12w") return "vs previous 12 weeks";
  const days = Math.max(1, Math.round((r.to.getTime() - r.from.getTime()) / MS_PER_DAY));
  return `vs previous ${days} days`;
}

export interface ProductivityQuery {
  /** Null: the whole project. */
  subteamId: string | null;
  preset: PresetKey;
  customFrom: string;
  customTo: string;
}

export function useProductivity({ subteamId, preset, customFrom, customTo }: ProductivityQuery) {
  const client = useSupabaseClient();
  const projectId = usePmStore((s) => s.projectId);
  const [rows, setRows] = useState<TaskHistoryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<TaskHistoryFailure | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  const range = useMemo(() => {
    if (preset === "custom") {
      // A date input reports partial years while one is typed (0202-...);
      // those are no range at all, not a ninety-year one.
      if (!isPlausibleIsoDate(customFrom) || !isPlausibleIsoDate(customTo)) return null;
      const from = fromDayInput(customFrom);
      const to = fromDayInput(customTo);
      if (!from || !to) return null;
      to.setHours(23, 59, 59, 999);
      if (to < from) return null;
      return { from, to };
    }
    return presetRange(preset, new Date());
    // `new Date()` is read once per range recomputation, which is exactly when
    // the user changes the controls — not on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset, customFrom, customTo]);

  const pull = useMemo(() => (range ? fetchRange(range, preset) : null), [range, preset]);

  useEffect(() => {
    if (!projectId || !pull) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setFailure(null);
    void fetchTaskHistory(client, {
      projectId,
      from: pull.from,
      to: pull.to,
      subteamId: subteamId,
    }).then((res) => {
      if (cancelled) return;
      setRows(res.rows);
      setFailure(res.failure);
      setMessage(res.message);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [client, projectId, pull, subteamId, reloadKey]);

  // `rows` is the wide pull; everything below slices it. `now` is read once
  // per pull so every panel agrees on what "today" is.
  const now = useMemo(() => new Date(), [rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const windowRows = useMemo(
    () => (range ? sliceWindow(rows, range.from, range.to) : []),
    [rows, range],
  );
  const metrics = useMemo<ProductivityMetrics>(
    () => buildProductivity(windowRows, { now, from: range?.from, to: range?.to }),
    [windowRows, now, range],
  );
  const previousMetrics = useMemo<ProductivityMetrics | null>(() => {
    if (!range) return null;
    const prev = previousRange(range, preset);
    return buildProductivity(sliceWindow(rows, prev.from, prev.to), { now, from: prev.from, to: prev.to });
  }, [rows, range, preset, now]);
  const deltas = useMemo<WindowDeltas>(() => windowDeltas(metrics, previousMetrics), [metrics, previousMetrics]);
  // The Weeks strip always shows at least STRIP_MIN_WEEKS columns: a one-week
  // window still gets trailing context, drawn faded and excluded from every
  // number on the page.
  const strip = useMemo(() => {
    if (!range) return null;
    const contextFrom = isoWeekStart(range.to);
    contextFrom.setDate(contextFrom.getDate() - 7 * (STRIP_MIN_WEEKS - 1));
    const from = new Date(Math.min(range.from.getTime(), contextFrom.getTime()));
    return {
      metrics: buildProductivity(sliceWindow(rows, from, range.to), { now, from, to: range.to }),
      windowStart: localDayKey(isoWeekStart(range.from)),
    };
  }, [rows, range, now]);
  const state = useMemo<StateCounts>(() => stateCounts(rows, now), [rows, now]);
  // Gate mirror: the server nulls every actor unless the caller holds
  // pm.manage_dashboard in scope. Read off the WIDE pull, so a quiet week does
  // not hide the Person toggle from someone who is allowed to see it.
  const actorsAvailable = useMemo(() => {
    // v3 states the verdict on every row; a v2 server leaves it null and we
    // fall back to "did any actor come back", as before.
    const stated = rows.find((r) => r.may_see_actors !== null)?.may_see_actors;
    return stated ?? rows.some((r) => r.actor_id !== null);
  }, [rows]);
  const attention = useMemo<AttentionLists>(() => attentionLists(rows, now), [rows, now]);
  const teams = useMemo<SubteamSummary[]>(() => subteamSummaries(rows, metrics, now), [rows, metrics, now]);
  const load = useMemo<Workload>(() => workload(rows, windowRows, now), [rows, windowRows, now]);
  const spark = useMemo(
    () => (range ? weeklyCompletions(rows, { weeks: SPARK_WEEKS, endingAt: range.to }) : []),
    [rows, range],
  );

  return {
    rows, loading, failure, message, reload, range, now, windowRows, metrics, deltas, strip, state,
    actorsAvailable, attention, teams, load, spark,
  };
}
