import type { TaskDependency, TaskRow, User } from "@helios/pm-ui";
import { dateText, dayDiff, dueText, firstName, plural } from "../../kit";
import type { TaskState } from "../../kit";

/** Pure reads of the Projects store for Today. Nothing here writes. */

export const isOpen = (t: Pick<TaskRow, "status">): boolean => t.status !== "done";
export const isMine = (t: Pick<TaskRow, "owner_id" | "owners">, uid: string): boolean => t.owner_id === uid || (t.owners ?? []).some((o) => o.id === uid);
export const isUnowned = (t: Pick<TaskRow, "owner_id" | "owners">): boolean => !t.owner_id && (t.owners ?? []).length === 0;
export const inTeams = (t: Pick<TaskRow, "subteam_id" | "subteams">, teams: ReadonlySet<string>): boolean =>
  teams.has(t.subteam_id) || (t.subteams ?? []).some((s) => teams.has(s.id));
export const isLate = (t: Pick<TaskRow, "status" | "due_date">, now: Date): boolean => isOpen(t) && !!t.due_date && dayDiff(t.due_date, now) < 0;

export const ringState = (status: TaskRow["status"]): TaskState =>
  ({ not_started: "todo", in_progress: "progress", needs_review: "review", blocked: "blocked", done: "done" } as const)[status];
export const statusWords: Record<TaskRow["status"], string> = {
  not_started: "Not started", in_progress: "In progress", needs_review: "In review", blocked: "Blocked", done: "Done",
};

export type Fact = { text: string; strong?: boolean };
export const factText = (facts: readonly Fact[]): string => facts.map((f) => f.text).join(", ");

/** Unfinished direct predecessors. */
export function openBefore(task: Pick<TaskRow, "id">, deps: readonly TaskDependency[], byId: ReadonlyMap<string, TaskRow>): TaskRow[] {
  const out: TaskRow[] = [];
  for (const d of deps) {
    if (d.successor_id !== task.id) continue;
    const p = byId.get(d.predecessor_id);
    if (p && isOpen(p) && !out.includes(p)) out.push(p);
  }
  return out;
}

/** Who a task waits on: an owner's first name, else the subteam. Not me. */
export function waitsOn(before: readonly TaskRow[], uid: string): string | null {
  for (const p of before) {
    if (isMine(p, uid)) continue;
    return p.owner ? firstName(p.owner.name) : (p.subteam?.name ?? null);
  }
  return null;
}

/** `2 days late`, `Tomorrow, critical`, `Friday, waiting on Luca`. Late and blocked are heavy ink, never red. */
export function taskFacts(t: TaskRow, before: readonly TaskRow[], uid: string, now: Date): Fact[] {
  const out: Fact[] = [];
  if (t.due_date) out.push({ text: dueText(t.due_date, now), strong: dayDiff(t.due_date, now) < 0 });
  const who = waitsOn(before, uid);
  if (who) out.push({ text: `waiting on ${who}` });
  else if (t.status === "blocked") out.push({ text: "blocked", strong: true });
  else if (t.status === "needs_review") out.push({ text: "in review" });
  else if (t.priority === "critical") out.push({ text: "critical" });
  if (out.length === 0) out.push({ text: statusWords[t.status] });
  else if (!t.due_date) out[0] = { ...out[0]!, text: out[0]!.text.charAt(0).toUpperCase() + out[0]!.text.slice(1) };
  return out;
}

const key = (d: string | null | undefined): string => d ?? "9999";
export const byDue = (a: TaskRow, b: TaskRow): number => key(a.due_date).localeCompare(key(b.due_date)) || a.title.localeCompare(b.title);

/**
 * Mine and near: late, then due within a week, then what is blocked or in
 * progress with no date. When nothing is near, the next three, so the list
 * answers "what should I do" on a quiet day too.
 */
export function waitingOnMe(tasks: readonly TaskRow[], uid: string, now: Date, max = 8): { rows: TaskRow[]; more: number } {
  const mine = tasks.filter((t) => isOpen(t) && isMine(t, uid));
  const near = mine.filter((t) => (t.due_date ? dayDiff(t.due_date, now) <= 7 : t.status === "in_progress" || t.status === "blocked")).sort(byDue);
  const rows = near.length ? near.slice(0, max) : [...mine].sort(byDue).slice(0, 3);
  return { rows, more: mine.length - rows.length };
}

/**
 * Other people's unfinished work that something of mine is waiting for, when it
 * matters now: it is late, or mine is blocked, or mine starts or ends within
 * two weeks. A predecessor two months out is the plan, not a wait.
 */
export function iWaitOn(tasks: readonly TaskRow[], deps: readonly TaskDependency[], uid: string, now: Date, max = 4): { task: TaskRow; for: TaskRow }[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const seen = new Set<string>();
  const out: { task: TaskRow; for: TaskRow }[] = [];
  for (const t of tasks) {
    if (!isOpen(t) || !isMine(t, uid)) continue;
    for (const p of openBefore(t, deps, byId)) {
      if (isMine(p, uid) || seen.has(p.id)) continue;
      if (!isLate(p, now) && t.status !== "blocked" && !soon(t.start_date, now) && !soon(t.due_date, now)) continue;
      seen.add(p.id);
      out.push({ task: p, for: t });
    }
  }
  return out.sort((a, b) => byDue(a.task, b.task)).slice(0, max);
}

const soon = (d: string | null, now: Date): boolean => !!d && dayDiff(d, now) <= 14;

export function ownerWords(t: TaskRow, now: Date): Fact[] {
  const who = t.owner?.name ?? (t.owners?.[0]?.name ?? null);
  const out: Fact[] = [{ text: who ?? `${t.subteam?.name ?? "Another subteam"}, no owner` }];
  if (t.due_date) out.push({ text: dueText(t.due_date, now), strong: dayDiff(t.due_date, now) < 0 });
  return out;
}

/** No owner and no co owner, in a subteam of mine. Soonest first. */
export function nobodyHas(tasks: readonly TaskRow[], teams: ReadonlySet<string>, max = 3): { rows: TaskRow[]; more: number } {
  const all = tasks
    .filter((t) => isOpen(t) && isUnowned(t) && inTeams(t, teams))
    .sort((a, b) => key(a.start_date ?? a.due_date).localeCompare(key(b.start_date ?? b.due_date)) || a.title.localeCompare(b.title));
  return { rows: all.slice(0, max), more: Math.max(0, all.length - max) };
}
export function startWords(t: TaskRow, now: Date): Fact[] {
  if (t.due_date && dayDiff(t.due_date, now) < 0) return [{ text: dueText(t.due_date, now), strong: true }];
  if (t.start_date && dayDiff(t.start_date, now) > 0) return [{ text: `Starts ${dateText(t.start_date, { column: true, now })}` }];
  if (t.due_date) return [{ text: `Due ${lower(dueText(t.due_date, now))}` }];
  return [{ text: "No dates" }];
}
const lower = (s: string): string => (s === "Today" || s === "Tomorrow" ? s.toLowerCase() : s);

/** Waiting for a review in my subteams, not mine. */
export function toReview(tasks: readonly TaskRow[], teams: ReadonlySet<string>, uid: string, max = 3): TaskRow[] {
  return tasks.filter((t) => t.status === "needs_review" && inTeams(t, teams) && !isMine(t, uid)).sort(byDue).slice(0, max);
}

export const openCount = (tasks: readonly TaskRow[], uid: string): number => tasks.reduce((n, t) => n + (isOpen(t) && isMine(t, uid) ? 1 : 0), 0);
export const membersOf = (users: readonly User[], teams: ReadonlySet<string>): User[] =>
  users.filter((u) => (u.subteam_ids ?? []).some((id) => teams.has(id))).sort((a, b) => a.name.localeCompare(b.name));

/** People in my subteams nobody gave anything to. Known members and loaded tasks only. */
export function idle(users: readonly User[], tasks: readonly TaskRow[], teams: ReadonlySet<string>): User[] {
  const busy = new Set<string>();
  for (const t of tasks) {
    if (!isOpen(t)) continue;
    if (t.owner_id) busy.add(t.owner_id);
    for (const o of t.owners ?? []) busy.add(o.id);
  }
  return membersOf(users, teams).filter((u) => !busy.has(u.id));
}
export function idleLine(people: readonly User[]): string | null {
  if (people.length === 0) return null;
  if (people.length === 1) return `${people[0]!.name} has no tasks.`;
  if (people.length === 2) return `${people[0]!.name} and ${people[1]!.name} have no tasks.`;
  return `${people.length} people have no tasks.`;
}

/** Subteams with late work, most first. For people who answer for the whole car. */
export function lateByTeam(tasks: readonly TaskRow[], now: Date): { id: string; name: string; code: string; late: number; open: number }[] {
  const m = new Map<string, { id: string; name: string; code: string; late: number; open: number }>();
  for (const t of tasks) {
    if (!isOpen(t) || !t.subteam) continue;
    const r = m.get(t.subteam_id) ?? { id: t.subteam_id, name: t.subteam.name, code: t.subteam.code, late: 0, open: 0 };
    r.open++;
    if (isLate(t, now)) r.late++;
    m.set(t.subteam_id, r);
  }
  return [...m.values()].filter((r) => r.late > 0).sort((a, b) => b.late - a.late || a.name.localeCompare(b.name));
}
export const lateTotal = (tasks: readonly TaskRow[], now: Date): string => {
  const n = tasks.filter((t) => isLate(t, now)).length;
  const teams = new Set(tasks.filter((t) => isLate(t, now)).map((t) => t.subteam_id)).size;
  return n ? `${plural(n, "task")} late in ${plural(teams, "subteam")}.` : "Nothing is late.";
};
