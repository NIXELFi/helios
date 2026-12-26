import type { ReactNode } from "react";
import type { TaskRow } from "@helios/pm-ui";
import { create } from "zustand";
import { NO_SELECTION, dropNote, readStored, stackNote, writeStored, type NoteSpec, type Selection } from "../kit";
import { NO_FILTER, type GroupBy, type Only, type SortId, type TaskFilter } from "./model/tasks";
import { EIGHT_WEEKS } from "./model/timeline";
import type { View } from "./place";

/** A line that reaches someone. One at a time, under what asked for it. */
export interface ReachSpec {
  id: string;
  where: "foot" | "pane";
  text: ReactNode;
  commit: string;
  commitEmpty?: string;
  field?: { label: string; draftKey: string; required?: string };
  extra?: ReactNode;
  status?: ReactNode;
  /** Returns what went wrong, in words, or nothing. The line stays open while it runs. */
  run: (text: string) => void | string | Promise<void | string>;
  onCancel?: () => void;
}

/** Dates being tried (a drag, Alt arrows) or waiting for a yes. Nothing is written. */
export interface Trial {
  id: string;
  start: string | null;
  due: string | null;
  /** Where what waits on it would have to go. */
  ghosts: { id: string; start: string; due: string | null }[];
  live: boolean;
  /** The task as it was when this was begun: only what differs from it is a change. */
  base?: TaskRow;
}

export interface NewTaskDefaults {
  title?: string;
  subteamId?: string;
  ownerId?: string | null;
  start?: string | null;
  due?: string | null;
  status?: "not_started" | "in_progress" | "needs_review" | "blocked" | "done";
  subsystemId?: string | null;
  parentId?: string | null;
}

export type PaneThing =
  | { kind: "event"; id: string }
  | { kind: "newEvent"; date: string }
  | { kind: "milestone"; id: string }
  | { kind: "newMilestone"; date: string }
  | { kind: "gcal"; uid: string };

export type SheetSpec = { kind: "newTask"; defaults: NewTaskDefaults } | { kind: "season" } | { kind: "renameSeason" } | { kind: "deadlines" } | { kind: "subteam"; edit: string | null } | { kind: "removeSubteam"; id: string } | { kind: "subsystems" };

export interface DeleteSpec {
  ids: string[];
  error?: string | null;
  busy?: boolean;
}

export type GroupView = "table" | "board" | "calendar" | "gantt" | "timeline";
/** What the Table draws, in Classic's order. Title is always there. */
export const TABLE_COLUMNS = ["type", "subteam", "subsystem", "owner", "status", "priority", "start", "due", "days", "estimate"] as const;
/** What a fresh Table shows: Classic's columns. Start and Estimate are there to turn on (the first look's list had them). */
export const DEFAULT_TABLE_COLUMNS: readonly TableColumn[] = ["type", "subteam", "subsystem", "owner", "status", "priority", "due", "days"];
export type TableColumn = (typeof TABLE_COLUMNS)[number];

export interface Prefs {
  group: Record<GroupView, GroupBy>;
  sort: SortId;
  dir: "asc" | "desc";
  /** The season and the chain above the Timeline. */
  chain: boolean;
  ganttPx: number;
  /** The plan view's scale (the first new look's timeline), kept for the Gantt's plan option. */
  dayPx: number;
  /** The details pane opens when something is picked; this is only whether it may. */
  details: boolean;
  others: boolean;
  shut: Record<string, true>;
  /** The Done group at the foot of the flat Table: closed until somebody opens it. */
  doneOpen: boolean;
  kids: Record<string, true>;
  tableColumns: TableColumn[];
  calendarMode: "month" | "week" | "year";
  /** Calendar layers. Google has its own key, shared with Classic. */
  events: boolean;
  milestones: boolean;
  /** Days: a chip on each start and due day (Classic). Spans: one bar per task. */
  calShow: "days" | "spans";
  /** Gantt: milestone cursors turned off, rows (px) and the critical path dim. */
  cursorsOff: Record<string, true>;
  rowPx: number;
  dimOthers: boolean;
  /** Productivity. */
  range: string;
  people: boolean;
}
const PREFS_KEY = "helios:next:pm:view";
const PREFS: Prefs = {
  group: { table: "none", board: "status", calendar: "none", gantt: "none", timeline: "milestone" },
  chain: true,
  sort: "due",
  dir: "asc",
  ganttPx: 14,
  dayPx: EIGHT_WEEKS,
  details: true,
  others: true,
  shut: {},
  doneOpen: false,
  kids: {},
  tableColumns: [...DEFAULT_TABLE_COLUMNS],
  calendarMode: "month",
  events: true,
  milestones: true,
  calShow: "days",
  cursorsOff: {},
  rowPx: 30,
  dimOthers: false,
  range: "week",
  people: false,
};

export interface ProjectsUi {
  prefs: Prefs;
  setPrefs: (p: Partial<Prefs>) => void;
  filter: TaskFilter;
  /** Set by the app (a link, a scope switch): not kept. */
  setFilter: (p: Partial<TaskFilter>) => void;
  clearFilter: () => void;
  /** Picked in the filter bar: kept for this account (keepFilterFor). */
  pickFilter: (p: Partial<TaskFilter>) => void;
  pickClear: () => void;
  selection: Selection;
  select: (s: Selection) => void;
  reach: ReachSpec | null;
  openReach: (r: ReachSpec) => void;
  closeReach: () => void;
  trial: Trial | null;
  setTrial: (t: Trial | null) => void;
  note: (NoteSpec & { id: number }) | null;
  say: (n: NoteSpec | null) => void;
  /** Ticked done a moment ago: the row stays struck for four seconds, then leaves. */
  keepDone: ReadonlySet<string>;
  /** A task just added, until its row was scrolled to. */
  fresh: string | null;
  thing: PaneThing | null;
  showThing: (t: PaneThing | null) => void;
  sheet: SheetSpec | null;
  showSheet: (s: SheetSpec | null) => void;
  deleting: DeleteSpec | null;
  setDeleting: (d: DeleteSpec | null) => void;
  /** Days the plot is moved from its resting place. */
  pan: number;
  setPan: (n: number) => void;
  /** Weeks the calendar is moved (week mode), months (month mode), years (year mode). */
  weeks: number;
  setWeeks: (n: number) => void;
  months: number;
  setMonths: (n: number) => void;
  years: number;
  setYears: (n: number) => void;
  /** The Google layer of the calendar. The classic calendar's key, so both looks agree. */
  gcal: boolean;
  setGcal: (v: boolean) => void;
  /** What the toolbar's filter field holds while Activity is shown. */
  activityQ: string;
  setActivityQ: (q: string) => void;
}

const GCAL_KEY = "helios:pm:calendarShowGcal";

/** What the person picks in the filter bar is kept between visits and launches, per account; the search words are not. */
const filterKey = (uid: string) => `helios:next:pm:filter:${uid}`;
let filterUser: string | null = null;
const ONLY: readonly Only[] = ["late", "week", "blocked", "unowned", "undated", "review", "longest"];
/** A stored filter mended into today's shape; anything unknown falls back to no filter. */
export function migrateFilter(raw: unknown): TaskFilter {
  const p = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const words = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  const day = (v: unknown): string | null => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  return {
    q: "",
    who: typeof p.who === "string" ? p.who : null,
    only: ONLY.includes(p.only as Only) ? (p.only as Only) : null,
    status: words(p.status).filter(s => p.done !== false || s !== "done"),
    priority: words(p.priority),
    type: words(p.type),
    subsystem: words(p.subsystem),
    team: words(p.team),
    done: typeof p.done === "boolean" ? p.done : NO_FILTER.done,
    from: day(p.from),
    to: day(p.to),
    dim: typeof p.dim === "boolean" ? p.dim : NO_FILTER.dim,
  };
}
function updateFilter(current: TaskFilter, patch: Partial<TaskFilter>): TaskFilter {
  const filter = { ...current, ...patch };
  // Keep the Show menu and status ticks consistent whichever was picked last.
  if (patch.done === false) filter.status = filter.status.filter(s => s !== "done");
  else if (patch.status?.includes("done")) filter.done = true;
  return filter;
}
const putFilter = (filter: TaskFilter): TaskFilter => {
  if (filterUser) writeStored(filterKey(filterUser), { ...filter, q: "" });
  return filter;
};
/** Signed in as `uid` (Projects on screen): that account's kept filter, once. */
export function keepFilterFor(uid: string | null): void {
  if (uid === filterUser) return;
  filterUser = uid;
  useUi.setState({ filter: uid ? migrateFilter(readStored<unknown>(filterKey(uid), {})) : NO_FILTER });
}

let noteSeq = 1;
const initial = () => ({
  filter: NO_FILTER,
  selection: NO_SELECTION,
  reach: null,
  trial: null,
  note: null,
  keepDone: new Set<string>() as ReadonlySet<string>,
  fresh: null,
  thing: null,
  sheet: null,
  deleting: null,
  pan: 0,
  weeks: 0,
  months: 0,
  years: 0,
  activityQ: "",
});

export const useUi = create<ProjectsUi>((set, get) => ({
  ...initial(),
  prefs: loadPrefs(),
  setPrefs: (p) => {
    const prefs = { ...get().prefs, ...p };
    set({ prefs });
    writeStored(PREFS_KEY, prefs);
  },
  setFilter: (p) => set({ filter: updateFilter(get().filter, p) }),
  clearFilter: () => set({ filter: { ...NO_FILTER, done: get().filter.done } }),
  pickFilter: (p) => set({ filter: putFilter(updateFilter(get().filter, p)) }),
  pickClear: () => set({ filter: putFilter({ ...NO_FILTER, done: get().filter.done }) }),
  select: (selection) => set({ selection, ...(selection.ids.size > 0 ? { thing: null } : {}) }),
  openReach: (reach) => {
    const old = get().reach;
    if (old && old.id !== reach.id) old.onCancel?.();
    set({ reach });
  },
  closeReach: () => {
    const r = get().reach;
    if (!r) return;
    set({ reach: null });
    r.onCancel?.();
  },
  setTrial: (trial) => set({ trial }),
  say: (n) => {
    const id = noteSeq++;
    // A plain sentence goes on top of an Undo or an error, which stay. `null` clears both.
    set({ note: n ? stackNote(get().note, { ...n, id }) : null });
    // Nothing to undo and nothing wrong: it leaves by itself, as everywhere.
    if (n && !n.action && n.tone !== "error") setTimeout(() => get().note?.id === id && set({ note: dropNote(get().note, "top") }), 9000);
  },
  showThing: (thing) => {
    set({ thing, ...(thing ? { selection: NO_SELECTION } : {}) });
    // It is drawn in the details and nowhere else: with them hidden a press on an event did nothing.
    if (thing && !get().prefs.details) get().setPrefs({ details: true });
  },
  showSheet: (sheet) => set({ sheet }),
  setDeleting: (deleting) => set({ deleting }),
  setPan: (pan) => set({ pan }),
  setWeeks: (weeks) => set({ weeks }),
  setMonths: (months) => set({ months }),
  setYears: (years) => set({ years }),
  setActivityQ: (activityQ) => set({ activityQ }),
  gcal: readStored<number>(GCAL_KEY, 1) !== 0,
  setGcal: (gcal) => {
    set({ gcal });
    writeStored(GCAL_KEY, gcal ? 1 : 0);
  },
}));

/**
 * What the first new look saved (`group.timeline|list`, a `columns` list for the
 * old List, `shut.done`, a 9 px/day plot) is mended into today's shape. Unknown
 * or damaged values fall back to the default; nothing here throws.
 */
export function migratePrefs(raw: unknown): Prefs {
  const p = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const old = (p.group && typeof p.group === "object" ? p.group : {}) as Record<string, unknown>;
  const groups: GroupBy[] = ["milestone", "person", "status", "subsystem", "none"];
  const pick = (v: unknown, d: GroupBy): GroupBy => (groups.includes(v as GroupBy) ? (v as GroupBy) : d);
  const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
  const num = (v: unknown, d: number, lo: number, hi: number) => (typeof v === "number" && v >= lo && v <= hi ? v : d);
  const rec = (v: unknown): Record<string, true> => (v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([, x]) => x === true)) as Record<string, true> : {});
  const cols = Array.isArray(p.tableColumns) ? (p.tableColumns as unknown[]).filter((c): c is TableColumn => (TABLE_COLUMNS as readonly unknown[]).includes(c)) : null;
  const shut = rec(p.shut);
  // The old plan folded "done" by default; a table has no such group.
  delete shut.done;
  const sorts: SortId[] = ["due", "start", "priority", "owner", "name", "status", "manual", "subteam", "type", "subsystem"];
  return {
    // Board keeps its own choice. Table, calendar and gantt are flat in Classic.
    // The first look grouped its List by milestone by default and saved that; a Table is flat unless the person chose another grouping.
    group: { table: pick(old.table ?? (old.list !== "milestone" ? old.list : undefined), "none"), board: pick(old.board, "status"), calendar: pick(old.calendar, "none"), gantt: pick(old.gantt, "none"), timeline: pick(old.timeline, "milestone") },
    chain: bool(p.chain, true),
    sort: sorts.includes(p.sort as SortId) ? (p.sort as SortId) : "due",
    dir: p.dir === "desc" ? "desc" : "asc",
    dayPx: num(p.dayPx, EIGHT_WEEKS, 2, 40),
    ganttPx: num(p.ganttPx, PREFS.ganttPx, 4, 40),
    details: bool(p.details, true),
    others: bool(p.others, true),
    shut,
    doneOpen: bool(p.doneOpen, false),
    kids: rec(p.kids),
    tableColumns: cols && cols.length ? cols : [...DEFAULT_TABLE_COLUMNS],
    calendarMode: p.calendarMode === "week" || p.calendarMode === "year" ? p.calendarMode : "month",
    events: bool(p.events, true),
    milestones: bool(p.milestones, true),
    calShow: p.calShow === "spans" ? "spans" : "days",
    cursorsOff: rec(p.cursorsOff),
    rowPx: num(p.rowPx, PREFS.rowPx, 24, 60),
    dimOthers: bool(p.dimOthers, false),
    range: typeof p.range === "string" ? p.range : "week",
    people: bool(p.people, false),
  };
}
function loadPrefs(): Prefs {
  return migratePrefs(readStored<unknown>(PREFS_KEY, {}));
}

const timers = new Map<string, ReturnType<typeof setTimeout>>();
/** Keep a row that was just ticked done where it is for a moment. */
export function keepDone(id: string, on: boolean): void {
  clearTimeout(timers.get(id));
  timers.delete(id);
  const next = new Set(useUi.getState().keepDone);
  if (on) {
    next.add(id);
    timers.set(id, setTimeout(() => keepDone(id, false), 4000));
  } else next.delete(id);
  useUi.setState({ keepDone: next });
}

/* Dates moved with the keys are sent when the keys rest. Until then they wait here, so that whatever comes between can send them first. */
let nudged: { id: string; save: () => void; timer: ReturnType<typeof setTimeout> } | null = null;
export function holdNudge(id: string, save: () => void, ms = 700): void {
  if (nudged?.id === id) dropHeld();
  else flushNudge();
  nudged = { id, save, timer: setTimeout(flushNudge, ms) };
}
function dropHeld(): string | null {
  const id = nudged?.id ?? null;
  clearTimeout(nudged?.timer);
  nudged = null;
  return id;
}
/** Send what waits now. */
export function flushNudge(): void {
  const save = nudged?.save;
  dropHeld();
  save?.();
}
/** Not wanted, or taken over by another change to that task. With an id, only that task's. */
export function dropNudge(id?: string): boolean {
  if (!nudged || (id !== undefined && nudged.id !== id)) return false;
  dropHeld();
  return true;
}

export function resetProjectsUi(): void {
  dropNudge();
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
  filterUser = null;
  useUi.setState(initial());
}

/** Is this group closed? The Done group of a flat list is, until it is opened; the others are open until closed. */
export const groupShut = (g: { id: string; fold?: boolean }, p: Pick<Prefs, "shut" | "doneOpen">): boolean => (g.fold ? !p.doneOpen : !!p.shut[g.id]);

export const groupByOf = (view: View, p: Prefs): GroupBy => (view === "table" || view === "board" || view === "calendar" || view === "gantt" || view === "timeline" ? p.group[view] : "none");
