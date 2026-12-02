import { recallScopeView, rememberScopeView, rememberViewOrder, resolveViewOrder, type ViewSegment } from "@pm/lib/nav";

/**
  * The views, by their Classic names and in Classic order, with the first new look's Timeline after Gantt. `list`,
 * `progress` and `team` are names the first new look used: other modules,
 * Back entries and saved places may still say them, `normalizeView` maps them.
 */
export const VIEW_IDS = ["dashboard", "table", "board", "calendar", "gantt", "timeline", "graph", "activity", "productivity"] as const;
export type View = (typeof VIEW_IDS)[number];
export type LegacyView = "list" | "progress" | "team";
export type ViewId = View | LegacyView;
export type ScopeKind = "mine" | "subteam" | "car" | "late";

/** Where Projects is. Plain JSON: it is a Back entry and is restored across launches. */
export interface PmPlace {
  /** `car` is "All subteams". */
  scope?: ScopeKind;
  /** With `scope: "subteam"`. */
  subteamId?: string;
  view?: ViewId;
  /** The selected task. */
  task?: string | null;
  /** Asked for by another module: opens the New task sheet, then is dropped. */
  create?: { title?: string; subteamId?: string; due?: string } | null;
  /** Asked for by another module: the list shows only this person's open tasks, then is dropped. */
  who?: string | null;
}

export type Scope = { kind: "mine" } | { kind: "late" } | { kind: "car" } | { kind: "subteam"; id: string };
export const scopeKeyOf = (s: Scope): string => (s.kind === "subteam" ? `subteam:${s.id}` : s.kind);

const LEGACY: Record<LegacyView, View> = { list: "table", progress: "productivity", team: "dashboard" };
export const isView = (v: unknown): v is View => typeof v === "string" && (VIEW_IDS as readonly string[]).includes(v);

/** Any name a place ever carried, as one of today's views. Nothing known gives `null`. */
export function normalizeView(v: unknown): View | null {
  if (isView(v)) return v;
  if (typeof v === "string" && v in LEGACY) return LEGACY[v as LegacyView];
  return null;
}

export const VIEW_WORD: Record<View, string> = {
  dashboard: "Dashboard",
  table: "Table",
  board: "Board",
  calendar: "Calendar",
  gantt: "Gantt",
  timeline: "Timeline",
  graph: "Graph",
  activity: "Activity",
  productivity: "Productivity",
};

/** Views whose body is a list of tasks: they share the filter bar and the New task defaults. */
export const TASK_VIEWS: readonly View[] = ["table", "board", "calendar", "timeline"];
export const isTaskView = (v: View): boolean => TASK_VIEWS.includes(v);
/** Views that keep the details pane (a task can be picked in them). */
export const PANE_VIEWS: readonly View[] = ["dashboard", "table", "board", "calendar", "gantt", "timeline", "graph", "productivity"];
export const hasPane = (v: View): boolean => PANE_VIEWS.includes(v);

/**
 * Classic keeps one remembered view for the project, written on every
 * navigation (`helios:lastView:__project__`). Both looks read and write it, so
 * opening Projects lands where the last visit ended, and Table when there was none.
 */
export function recalledView(): View {
  const v = recallScopeView(null);
  const seen: View = v === "pages" || !v ? "table" : v;
  try {
    return localStorage.getItem(TIMELINE_KEY) === seen ? "timeline" : seen;
  } catch {
    return seen;
  }
}
/** Classic has no Timeline and would forget its own view over it: kept apart, with what Classic's view was then. */
const TIMELINE_KEY = "helios:next:pm:onTimeline";
export function rememberView(v: View): void {
  if (v !== "timeline") rememberScopeView(null, v);
  try {
    if (v !== "timeline") localStorage.removeItem(TIMELINE_KEY);
    else if (recalledView() !== "timeline") localStorage.setItem(TIMELINE_KEY, recalledView());
  } catch {
    /* storage may be off */
  }
}

/** A place restored from storage or a Back entry, with the old view names and unknown scopes mended. */
export function migratePlace(raw: unknown): PmPlace {
  if (!raw || typeof raw !== "object") return {};
  const p = raw as Record<string, unknown>;
  const out: PmPlace = {};
  if (p.scope === "mine" || p.scope === "late" || p.scope === "car" || p.scope === "subteam") out.scope = p.scope;
  if (typeof p.subteamId === "string") out.subteamId = p.subteamId;
  const view = normalizeView(p.view);
  if (view) out.view = view;
  if (typeof p.task === "string" || p.task === null) out.task = p.task;
  if (p.create && typeof p.create === "object") out.create = p.create as PmPlace["create"];
  if (typeof p.who === "string") out.who = p.who;
  return out;
}

/**
 * The order of the Views list. Classic keeps its own in `helios:viewOrder` (it has no Timeline), so
 * the new look keeps a full one beside it and writes Classic's too: moving a view here moves it there.
 */
const ORDER_KEY = "helios:next:pm:viewOrder";
export function loadViewOrder(): View[] {
  let saved: unknown = null;
  try {
    saved = JSON.parse(localStorage.getItem(ORDER_KEY) ?? "null");
  } catch {
    /* damaged: start again */
  }
  const out: View[] = [];
  const add = (v: unknown) => { if (isView(v) && !out.includes(v)) out.push(v); };
  if (Array.isArray(saved)) saved.forEach(add);
  else {
    for (const v of resolveViewOrder()) {
      add(v);
      if (v === "gantt") add("timeline");
    }
  }
  for (const v of VIEW_IDS) add(v);
  return out;
}
export function saveViewOrder(order: readonly View[]): void {
  try {
    localStorage.setItem(ORDER_KEY, JSON.stringify(order));
  } catch {
    /* storage may be off */
  }
  rememberViewOrder(order.filter((v) => v !== "timeline") as ViewSegment[]);
}
