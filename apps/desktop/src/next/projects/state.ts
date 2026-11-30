import type { ReactNode } from "react";
import { create } from "zustand";
import { NO_SELECTION, readStored, writeStored, type NoteSpec, type Selection } from "../kit";
import { NO_FILTER, type GroupBy, type SortId, type TaskFilter } from "./model/tasks";
import { EIGHT_WEEKS } from "./model/timeline";
import type { ViewId } from "./place";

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

export type SheetSpec = { kind: "newTask"; defaults: NewTaskDefaults } | { kind: "season" } | { kind: "renameSeason" } | { kind: "deadlines" };

export interface DeleteSpec {
  ids: string[];
  error?: string | null;
  busy?: boolean;
}

interface Prefs {
  group: Record<"timeline" | "list" | "board" | "calendar", GroupBy>;
  sort: SortId;
  dir: "asc" | "desc";
  dayPx: number;
  chain: boolean;
  details: boolean;
  others: boolean;
  shut: Record<string, true>;
  kids: Record<string, true>;
  columns: string[];
  calendarMode: "month" | "week";
}
const PREFS_KEY = "helios:next:pm:view";
const PREFS: Prefs = {
  group: { timeline: "milestone", list: "milestone", board: "status", calendar: "milestone" },
  sort: "due",
  dir: "asc",
  dayPx: EIGHT_WEEKS,
  chain: true,
  details: true,
  others: true,
  shut: { done: true },
  kids: {},
  columns: ["status", "owner", "priority", "type"],
  calendarMode: "month",
};

export interface ProjectsUi {
  prefs: Prefs;
  setPrefs: (p: Partial<Prefs>) => void;
  filter: TaskFilter;
  setFilter: (p: Partial<TaskFilter>) => void;
  clearFilter: () => void;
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
  /** Weeks the calendar is moved. */
  weeks: number;
  setWeeks: (n: number) => void;
  /** The Google layer of the calendar. The classic calendar's key, so both looks agree. */
  gcal: boolean;
  setGcal: (v: boolean) => void;
}

const GCAL_KEY = "helios:pm:calendarShowGcal";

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
});

export const useUi = create<ProjectsUi>((set, get) => ({
  ...initial(),
  prefs: loadPrefs(),
  setPrefs: (p) => {
    const prefs = { ...get().prefs, ...p };
    set({ prefs });
    writeStored(PREFS_KEY, prefs);
  },
  setFilter: (p) => set({ filter: { ...get().filter, ...p } }),
  clearFilter: () => set({ filter: { ...NO_FILTER, done: get().filter.done } }),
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
    set({ note: n ? { ...n, id } : null });
    // Nothing to undo and nothing wrong: it leaves by itself, as everywhere.
    if (n && !n.action && n.tone !== "error") setTimeout(() => get().note?.id === id && set({ note: null }), 9000);
  },
  showThing: (thing) => set({ thing, ...(thing ? { selection: NO_SELECTION } : {}) }),
  showSheet: (sheet) => set({ sheet }),
  setDeleting: (deleting) => set({ deleting }),
  setPan: (pan) => set({ pan }),
  setWeeks: (weeks) => set({ weeks }),
  gcal: readStored<number>(GCAL_KEY, 1) !== 0,
  setGcal: (gcal) => {
    set({ gcal });
    writeStored(GCAL_KEY, gcal ? 1 : 0);
  },
}));

function loadPrefs(): Prefs {
  const p = readStored<Partial<Prefs>>(PREFS_KEY, {});
  return { ...PREFS, ...p, group: { ...PREFS.group, ...(p?.group ?? {}) } };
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

export function resetProjectsUi(): void {
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
  useUi.setState(initial());
}

export const groupByOf = (view: ViewId, p: Prefs): GroupBy => p.group[view === "list" || view === "board" || view === "calendar" ? view : "timeline"];
