import type { Milestone, Subteam, TaskDependency, TaskRow, TaskStatus, User } from "@helios/pm-ui";
import { isPlausibleIsoDate } from "@pm/lib/plausibleDate";
import { buildTaskGraph, dayNumber } from "@pm/lib/taskGraph";
import { PRIORITY_ORDER, STATUS_ORDER, STATUS_WORD } from "@pm/lib/labels";
import type { TaskState } from "../../kit";
import type { Scope } from "../place";

/* ---------- one task ---------- */

export const isOpen = (t: Pick<TaskRow, "status">): boolean => t.status !== "done";

/** Primary and co-owners. `owner_id` counts even when its row is not in `owners`. */
export function ownerIds(t: Pick<TaskRow, "owner_id" | "owners">): string[] {
  const ids = (t.owners ?? []).map((o) => o.id);
  return t.owner_id && !ids.includes(t.owner_id) ? [t.owner_id, ...ids] : ids;
}
export const owns = (t: Pick<TaskRow, "owner_id" | "owners">, uid: string): boolean => t.owner_id === uid || (t.owners ?? []).some((o) => o.id === uid);
export const isMine = (t: TaskRow, uid: string): boolean => isOpen(t) && owns(t, uid);

/** Any membership, not only the leading one. */
export const inSubteam = (t: Pick<TaskRow, "subteam_id" | "subteams">, id: string): boolean => ((t.subteams ?? []).length > 0 ? t.subteams.some((s) => s.id === id) : t.subteam_id === id);

/** A date the plan can draw. Impossible years (a half typed 0202) are named, never drawn. */
export const goodDate = (d: string | null | undefined): d is string => isPlausibleIsoDate(d);
export const isBadDate = (t: Pick<TaskRow, "start_date" | "due_date">): boolean => (!!t.start_date && !goodDate(t.start_date)) || (!!t.due_date && !goodDate(t.due_date)) || (goodDate(t.start_date) && goodDate(t.due_date) && t.due_date < t.start_date);

export const isLate = (t: Pick<TaskRow, "status" | "due_date">, today: string): boolean => isOpen(t) && goodDate(t.due_date) && dayNumber(t.due_date) < dayNumber(today);

export const ringState: Record<TaskStatus, TaskState> = { not_started: "todo", in_progress: "progress", needs_review: "review", blocked: "blocked", done: "done" };

/* ---------- the waiting graph of open work ---------- */

export interface Waiting {
  /** Open tasks this one waits on. */
  on: TaskRow[];
  /** Open tasks that wait on this one. */
  holds: TaskRow[];
}

export function waitingOf(id: string, deps: readonly TaskDependency[], byId: ReadonlyMap<string, TaskRow>): Waiting {
  const on: TaskRow[] = [];
  const holds: TaskRow[] = [];
  for (const d of deps) {
    if (d.successor_id === id) {
      const t = byId.get(d.predecessor_id);
      if (t && isOpen(t)) on.push(t);
    } else if (d.predecessor_id === id) {
      const t = byId.get(d.successor_id);
      if (t && isOpen(t)) holds.push(t);
    }
  }
  const byDue = (a: TaskRow, b: TaskRow) => (a.due_date ?? "~").localeCompare(b.due_date ?? "~");
  return { on: on.sort(byDue), holds: holds.sort(byDue) };
}

/* ---------- scope ---------- */

export function inScope(t: TaskRow, s: Scope, uid: string, today: string, primaryOnly = false): boolean {
  switch (s.kind) {
    case "mine":
      return owns(t, uid);
    case "late":
      return isLate(t, today);
    case "subteam":
      return inSubteam(t, s.id) && (!primaryOnly || t.subteam_id === s.id);
    default:
      return true;
  }
}

export interface Crossing {
  task: TaskRow;
  /** `on`: we wait on it. `us`: it waits on us. */
  side: "on" | "us";
}

/**
 * Work outside the scope that is tied to what is shown: open tasks it waits on,
 * and (for a subteam) open tasks that wait on it. For the scopes that already
 * hold everything there is none.
 */
export function crossings(shown: readonly TaskRow[], s: Scope, deps: readonly TaskDependency[], byId: ReadonlyMap<string, TaskRow>): Crossing[] {
  if (s.kind !== "subteam" && s.kind !== "mine") return [];
  const ids = new Set(shown.map((t) => t.id));
  const open = new Set(shown.filter(isOpen).map((t) => t.id));
  const out = new Map<string, Crossing>();
  for (const d of deps) {
    if (open.has(d.successor_id) && !ids.has(d.predecessor_id)) {
      const t = byId.get(d.predecessor_id);
      if (t && isOpen(t)) out.set(t.id, { task: t, side: "on" });
    }
  }
  if (s.kind === "subteam") {
    for (const d of deps) {
      if (open.has(d.predecessor_id) && !ids.has(d.successor_id) && !out.has(d.successor_id)) {
        const t = byId.get(d.successor_id);
        if (t && isOpen(t)) out.set(t.id, { task: t, side: "us" });
      }
    }
  }
  return [...out.values()];
}

/* ---------- filter ---------- */

export type Only = "late" | "week" | "blocked" | "unowned" | "undated" | "review" | "longest";

export interface TaskFilter {
  q: string;
  /** A user id, or `-` for nobody. */
  who: string | null;
  only: Only | null;
  status: readonly string[];
  priority: readonly string[];
  type: readonly string[];
  subsystem: readonly string[];
  team: readonly string[];
  /** Done tasks are listed. Classic lists them, so the bar starts there. */
  done: boolean;
  /** Due on or after this day, `YYYY-MM-DD`. */
  from: string | null;
  /** Due on or before this day. */
  to: string | null;
  /** The subteam and type chips fade what they do not pick instead of hiding it (Classic's "dim others"). */
  dim: boolean;
}
export const NO_FILTER: TaskFilter = { q: "", who: null, only: null, status: [], priority: [], type: [], subsystem: [], team: [], done: true, from: null, to: null, dim: true };

/** Is anything hidden by hand? Showing done tasks hides nothing. */
export const isFiltering = (f: TaskFilter): boolean => !!f.q.trim() || f.who !== null || f.only !== null || !!f.from || !!f.to || f.status.length + f.priority.length + f.type.length + f.subsystem.length + f.team.length > 0;

export const ONLY_WORD: Record<Only, string> = { late: "Late", week: "Next 7 days", blocked: "Blocked", unowned: "No owner", undated: "No date", review: "Needs review", longest: "Longest chain" };

export function passesOnly(t: TaskRow, only: Only | null, today: string, longest: ReadonlySet<string>): boolean {
  switch (only) {
    case null:
      return true;
    case "late":
      return isLate(t, today);
    case "week": {
      if (!goodDate(t.due_date)) return false;
      const n = dayNumber(t.due_date) - dayNumber(today);
      return n >= 0 && n < 7;
    }
    case "blocked":
      return t.status === "blocked";
    case "review":
      return t.status === "needs_review";
    case "unowned":
      return ownerIds(t).length === 0;
    case "undated":
      return !t.due_date;
    case "longest":
      return longest.has(t.id);
  }
}

/** The subteam and type chips. With `dim` a task that fails them stays, faded. */
export const matchesScopeChips = (t: TaskRow, f: Pick<TaskFilter, "team" | "type">): boolean =>
  (f.type.length === 0 || f.type.includes(t.type)) && (f.team.length === 0 || f.team.some((id) => inSubteam(t, id)));

export function passesFilter(t: TaskRow, f: TaskFilter, today: string, longest: ReadonlySet<string>): boolean {
  if (f.from && !(t.due_date && t.due_date.slice(0, 10) >= f.from)) return false;
  if (f.to && !(t.due_date && t.due_date.slice(0, 10) <= f.to)) return false;
  if (f.who !== null && (f.who === "-" ? ownerIds(t).length > 0 : !owns(t, f.who))) return false;
  if (!passesOnly(t, f.only, today, longest)) return false;
  if (f.status.length && !f.status.includes(t.status)) return false;
  if (f.priority.length && !f.priority.includes(t.priority)) return false;
  if (!f.dim && !matchesScopeChips(t, f)) return false;
  if (f.subsystem.length && !f.subsystem.includes(t.subsystem_id ?? "-")) return false;
  const q = f.q.trim().toLowerCase();
  if (q) {
    const hay = `${t.title} ${(t.owners ?? []).map((o) => o.name).join(" ")} ${t.owner?.name ?? ""} ${STATUS_WORD[t.status]} ${t.subteam?.name ?? ""} ${t.subsystem?.name ?? ""} ${t.description ?? ""}`.toLowerCase();
    if (!q.split(/\s+/).every((w) => hay.includes(w))) return false;
  }
  return true;
}

/** `late`, `Maya and late`: what is hiding the rest, in words. */
export function filterWords(f: TaskFilter, name: (uid: string) => string, sub: (id: string) => string, team: (id: string) => string): string {
  const w: string[] = [];
  if (f.q.trim()) w.push(`"${f.q.trim()}"`);
  if (f.who) w.push(f.who === "-" ? "no owner" : name(f.who));
  if (f.only) w.push(ONLY_WORD[f.only].toLowerCase());
  if (f.status.length) w.push(f.status.map((s) => STATUS_WORD[s as TaskStatus].toLowerCase()).join(" or "));
  if (f.priority.length) w.push(f.priority.join(" or ") + " priority");
  if (f.type.length) w.push(f.type.length === 1 ? "type" : "types");
  if (f.subsystem.length) w.push(f.subsystem.map((s) => (s === "-" ? "no subsystem" : sub(s))).join(" or "));
  if (f.team.length) w.push(f.team.map(team).join(" or "));
  if (f.from || f.to) w.push(f.from && f.to ? `due ${f.from} to ${f.to}` : f.from ? `due from ${f.from}` : `due by ${f.to}`);
  return w.length < 2 ? (w[0] ?? "") : `${w.slice(0, -1).join(", ")} and ${w[w.length - 1]}`;
}

/* ---------- order ---------- */

export type SortId = "due" | "start" | "priority" | "owner" | "name" | "status" | "manual" | "subteam" | "type" | "subsystem";
export const SORT_WORD: Record<SortId, string> = { due: "Due", start: "Start", priority: "Priority", owner: "Owner", name: "Name", status: "Status", manual: "By hand, on this computer", subteam: "Subteam", type: "Type", subsystem: "Subsystem" };

const names = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
/** Nothing sorts after everything. */
const last = (s: string | null | undefined) => s ?? "~~~~";

export function taskOrder(sort: SortId, dir: "asc" | "desc" = "asc", manual: readonly string[] = []): (a: TaskRow, b: TaskRow) => number {
  const rank = new Map(manual.map((id, i) => [id, i]));
  const flip = dir === "desc" ? -1 : 1;
  const first = (a: TaskRow, b: TaskRow): number => {
    switch (sort) {
      case "name":
        return names.compare(a.title, b.title);
      case "owner":
        return names.compare(last(a.owner?.name), last(b.owner?.name));
      case "subteam":
        return names.compare(last(a.subteam?.name), last(b.subteam?.name));
      case "subsystem":
        return names.compare(last(a.subsystem?.name), last(b.subsystem?.name));
      case "type":
        return names.compare(a.type, b.type);
      case "priority":
        return PRIORITY_ORDER.indexOf(a.priority) - PRIORITY_ORDER.indexOf(b.priority);
      case "status":
        return STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status);
      case "start":
        return last(a.start_date) < last(b.start_date) ? -1 : last(a.start_date) > last(b.start_date) ? 1 : 0;
      case "manual":
        return (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9);
      default:
        return last(a.due_date) < last(b.due_date) ? -1 : last(a.due_date) > last(b.due_date) ? 1 : 0;
    }
  };
  const due = (a: TaskRow, b: TaskRow) => (last(a.due_date) < last(b.due_date) ? -1 : last(a.due_date) > last(b.due_date) ? 1 : 0);
  return (a, b) => flip * first(a, b) || due(a, b) || names.compare(a.title, b.title) || (a.id < b.id ? -1 : 1);
}

/* ---------- groups ---------- */

export type GroupBy = "milestone" | "person" | "status" | "subsystem" | "none";
export const GROUP_WORD: Record<GroupBy, string> = { milestone: "Milestone", person: "Person", status: "Status", subsystem: "Subsystem", none: "None" };

export interface TaskGroup {
  id: string;
  title: string;
  sub?: string;
  tasks: TaskRow[];
  /** Ids in `tasks` that belong to another subteam. */
  outside: ReadonlySet<string>;
  /** For the board: what dropping here would set. */
  set?: { status?: TaskStatus; owner_id?: string | null; subsystem_id?: string | null };
  /** The finished tasks of a flat list, kept at its foot and closed until somebody opens them. */
  fold?: boolean;
}

/** Milestones still ahead, soonest first. */
export const ahead = (milestones: readonly Milestone[], today: string): Milestone[] =>
  milestones.filter((m) => goodDate(m.target_date) && m.target_date.slice(0, 10) >= today).sort((a, b) => a.target_date.localeCompare(b.target_date) || names.compare(a.name, b.name));

/** `First fire` is a common noun inside a sentence, `FSAE Michigan` and `CDR` are not. */
export function inSentence(name: string): string {
  const [a, b] = name.trim().split(/\s+/);
  if (!a || !b || a === a.toUpperCase() || b !== b.toLowerCase()) return name.trim();
  return name.trim()[0]!.toLowerCase() + name.trim().slice(1);
}

export interface GroupInput {
  shown: readonly TaskRow[];
  outside: readonly Crossing[];
  by: GroupBy;
  order: (a: TaskRow, b: TaskRow) => number;
  milestones: readonly Milestone[];
  today: string;
  uid: string;
  /** Rows ticked done a moment ago keep their place. */
  keepDone?: ReadonlySet<string>;
  dayText: (iso: string) => string;
  /** `us` or a subteam name, for work that waits on this scope. */
  usName: string;
  /** A flat list keeps what is done at its foot, in a group of its own, so open work is what is read first. */
  doneLast?: boolean;
}

export function groupTasks({ shown, outside, by, order, milestones, today, uid, keepDone, dayText, usName, doneLast }: GroupInput): TaskGroup[] {
  const map = new Map<string, TaskGroup & { o: number; out: Set<string> }>();
  const put = (id: string, title: string, o: number, t: TaskRow, isOutside: boolean, more: Partial<TaskGroup> = {}) => {
    let g = map.get(id);
    if (!g) {
      const out = new Set<string>();
      g = { id, title, tasks: [], outside: out, out, o, ...more };
      map.set(id, g);
    }
    g.tasks.push(t);
    if (isOutside) g.out.add(t.id);
  };
  const next = ahead(milestones, today);
  const final = next[next.length - 1];

  const byPlan = (t: TaskRow, c: Crossing | null) => {
    const out = c !== null;
    if (c?.side === "on") return put(`w:${t.subteam_id}`, `Waiting on ${t.subteam?.name ?? "another subteam"}`, 0, t, true);
    if (t.status === "done" && !keepDone?.has(t.id)) return put("done", "Done", 99, t, out);
    if (isBadDate(t)) return put("bad", "Impossible date", 96, t, out);
    if (!t.due_date) return c ? put("us", `Waiting on ${usName}`, 94, t, true) : put("none", "No date", 95, t, false);
    const due = t.due_date.slice(0, 10);
    if (due < today) return c ? put("us", `Waiting on ${usName}`, 94, t, true) : put("late", "Late", 1, t, false);
    const i = next.findIndex((m) => due <= m.target_date.slice(0, 10));
    const m = next[i];
    if (m) return put(`m:${m.id}`, `By ${inSentence(m.name)}`, 2 + i / 1000, t, out, { sub: dayText(m.target_date.slice(0, 10)) });
    if (final) return put("after", `After ${inSentence(final.name)}`, 90, t, out);
    const mo = due.slice(0, 7);
    return put(`d:${mo}`, monthName(mo, today), 3 + dayNumber(mo + "-01") / 1e7, t, out);
  };

  const place = (t: TaskRow, c: Crossing | null) => {
    if (by === "milestone") return byPlan(t, c);
    if (by === "person") {
      const o = t.owner ?? (t.owners ?? [])[0] ?? null;
      const id = o?.id ?? t.owner_id ?? null;
      return put(`p:${id ?? "-"}`, o?.name ?? (id ? "Someone who left" : "No owner"), id === null ? 9 : id === uid ? 0 : 1, t, !!c, { set: { owner_id: id } });
    }
    if (by === "status") return put(`s:${t.status}`, STATUS_WORD[t.status], STATUS_ORDER.indexOf(t.status), t, !!c, { set: { status: t.status } });
    if (by === "subsystem") return put(`b:${t.subsystem_id ?? "-"}`, t.subsystem?.name ?? "No subsystem", t.subsystem_id ? 1 : 9, t, !!c, { set: { subsystem_id: t.subsystem_id } });
    if (doneLast && t.status === "done" && !keepDone?.has(t.id)) return put("done", "Done", 99, t, !!c, { fold: true });
    return put("all", "", 0, t, !!c);
  };
  for (const c of outside) place(c.task, c);
  for (const t of shown) place(t, null);
  const groups = [...map.values()].sort((a, b) => a.o - b.o || names.compare(a.title, b.title));
  for (const g of groups) g.tasks.sort(order);
  return groups.map(({ o: _o, out: _out, ...g }) => g);
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
function monthName(ym: string, today: string): string {
  const m = MONTHS[Number(ym.slice(5, 7)) - 1] ?? ym;
  return ym.slice(0, 4) === today.slice(0, 4) ? `In ${m}` : `In ${m} ${ym.slice(0, 4)}`;
}

/* ---------- people ---------- */

export interface Load {
  user: User;
  open: number;
  late: number;
}

/** Everyone in the subteam plus everyone who owns its open work, busiest first. */
export function loadByPerson(tasks: readonly TaskRow[], users: readonly User[], members: ReadonlySet<string>, today: string): Load[] {
  const n = new Map<string, { open: number; late: number }>();
  for (const t of tasks) {
    if (!isOpen(t)) continue;
    for (const id of ownerIds(t)) {
      const c = n.get(id) ?? { open: 0, late: 0 };
      c.open += 1;
      if (isLate(t, today)) c.late += 1;
      n.set(id, c);
    }
  }
  return users
    .filter((u) => members.has(u.id) || n.has(u.id))
    .map((user) => ({ user, open: n.get(user.id)?.open ?? 0, late: n.get(user.id)?.late ?? 0 }))
    .sort((a, b) => b.open - a.open || names.compare(a.user.name, b.user.name));
}

/* ---------- counts the sidebar and title need ---------- */

export interface Counts {
  mine: number;
  car: number;
  late: number;
  team: ReadonlyMap<string, number>;
}
export function countTasks(tasks: readonly TaskRow[], subteams: readonly Subteam[], uid: string, today: string): Counts {
  const team = new Map(subteams.map((s) => [s.id, 0]));
  let mine = 0;
  let car = 0;
  let late = 0;
  for (const t of tasks) {
    if (!isOpen(t)) continue;
    car += 1;
    if (owns(t, uid)) mine += 1;
    if (isLate(t, today)) late += 1;
    const ids = (t.subteams ?? []).length ? t.subteams.map((s) => s.id) : [t.subteam_id];
    for (const id of ids) team.set(id, (team.get(id) ?? 0) + 1);
  }
  return { mine, car, late, team };
}

/** Open tasks of other subteams that also stand in this one's list: `2 shared by Chassis`. */
export function sharedText(tasks: readonly TaskRow[], id: string | null): string {
  if (!id) return "";
  const xs = tasks.filter((t) => isOpen(t) && t.subteam_id !== id && inSubteam(t, id));
  const from = [...new Set(xs.map((t) => t.subteam?.name ?? ""))].filter(Boolean);
  return xs.length ? `${xs.length} shared by ${from.length === 1 ? from[0] : "other subteams"}` : "";
}

/** Is there any waiting at all, for `Show chain`. */
export const inChain = (id: string, deps: readonly TaskDependency[]): boolean => {
  const g = buildTaskGraph(deps);
  return (g.before.get(id)?.length ?? 0) + (g.after.get(id)?.length ?? 0) > 0;
};

/** Start and due moved by some days; null for a task with no dates. Projects' and Today's "Move dates". */
export function shiftDates(t: Pick<TaskRow, "start_date" | "due_date">, days: number): Partial<TaskRow> | null {
  if (!t.start_date && !t.due_date) return null;
  const iso = (d: string) => {
    const x = new Date(`${d.slice(0, 10)}T00:00:00Z`);
    x.setUTCDate(x.getUTCDate() + days);
    return x.toISOString().slice(0, 10);
  };
  return { ...(t.start_date ? { start_date: iso(t.start_date) } : {}), ...(t.due_date ? { due_date: iso(t.due_date) } : {}) };
}
