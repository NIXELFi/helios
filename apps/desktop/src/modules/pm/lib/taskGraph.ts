import type { TaskDependency, TaskRow } from "@helios/pm-ui";

// The waiting graph, pure. Everything is loop safe: the server does not stop a
// loop (BUGS-pm B13), so one may already exist in the data.

type Dep = Pick<TaskDependency, "predecessor_id" | "successor_id">;
type Link = Dep & Partial<Pick<TaskDependency, "lag_days" | "dep_type">>;
type Dated = Pick<TaskRow, "id" | "start_date" | "due_date">;

export interface TaskGraph {
  /** What this task waits on. */
  before: ReadonlyMap<string, readonly string[]>;
  /** What waits on this task. */
  after: ReadonlyMap<string, readonly string[]>;
}

export function buildTaskGraph(deps: ReadonlyArray<Dep>): TaskGraph {
  const before = new Map<string, string[]>();
  const after = new Map<string, string[]>();
  const put = (m: Map<string, string[]>, k: string, v: string) => {
    const a = m.get(k);
    if (a) a.push(v);
    else m.set(k, [v]);
  };
  for (const d of deps) {
    put(before, d.successor_id, d.predecessor_id);
    put(after, d.predecessor_id, d.successor_id);
  }
  return { before, after };
}

function walk(from: string, next: ReadonlyMap<string, readonly string[]>): Set<string> {
  const seen = new Set<string>();
  const stack = [...(next.get(from) ?? [])];
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...(next.get(id) ?? []));
  }
  return seen;
}

export const ancestors = (deps: ReadonlyArray<Dep>, id: string): Set<string> => walk(id, buildTaskGraph(deps).before);
export const descendants = (deps: ReadonlyArray<Dep>, id: string): Set<string> => walk(id, buildTaskGraph(deps).after);

/**
 * Would `predecessor -> successor` close a loop? Returns the tasks of the loop
 * it would close (starting and ending with the predecessor), or null when it is
 * safe. A task waiting on itself is a loop of one.
 */
export function wouldCreateCycle(deps: ReadonlyArray<Dep>, predecessorId: string, successorId: string): string[] | null {
  if (predecessorId === successorId) return [predecessorId, predecessorId];
  // A path successor -> ... -> predecessor plus the new edge is the loop.
  const { after } = buildTaskGraph(deps);
  const cameFrom = new Map<string, string>();
  const queue = [successorId];
  const seen = new Set(queue);
  while (queue.length) {
    const id = queue.shift()!;
    if (id === predecessorId) {
      const path = [id];
      let at = id;
      while (at !== successorId) {
        at = cameFrom.get(at)!;
        path.push(at);
      }
      return [...path.reverse(), successorId];
    }
    for (const n of after.get(id) ?? []) {
      if (seen.has(n)) continue;
      seen.add(n);
      cameFrom.set(n, id);
      queue.push(n);
    }
  }
  return null;
}

/** One loop already in the data, as task ids, or null. */
export function findCycle(deps: ReadonlyArray<Dep>): string[] | null {
  const { after } = buildTaskGraph(deps);
  const state = new Map<string, 1 | 2>();
  for (const root of after.keys()) {
    if (state.has(root)) continue;
    const stack: { id: string; i: number }[] = [{ id: root, i: 0 }];
    state.set(root, 1);
    while (stack.length) {
      const top = stack[stack.length - 1]!;
      const kids = after.get(top.id) ?? [];
      if (top.i >= kids.length) {
        state.set(top.id, 2);
        stack.pop();
        continue;
      }
      const k = kids[top.i++]!;
      const s = state.get(k);
      if (s === 1) {
        const at = stack.findIndex((f) => f.id === k);
        return stack.slice(at).map((f) => f.id);
      }
      if (s === undefined) {
        state.set(k, 1);
        stack.push({ id: k, i: 0 });
      }
    }
  }
  return null;
}

/** A task and everything under it, the task first. Safe when the parent data loops. */
export function taskSubtree<T extends Pick<TaskRow, "id" | "parent_task_id">>(tasks: ReadonlyArray<T>, id: string): T[] {
  const kids = new Map<string, T[]>();
  const root = tasks.find((t) => t.id === id);
  if (!root) return [];
  for (const t of tasks) {
    if (!t.parent_task_id) continue;
    const a = kids.get(t.parent_task_id);
    if (a) a.push(t);
    else kids.set(t.parent_task_id, [t]);
  }
  const out: T[] = [];
  const seen = new Set<string>();
  const stack = [root];
  while (stack.length) {
    const t = stack.shift()!;
    if (seen.has(t.id)) continue;
    seen.add(t.id);
    out.push(t);
    stack.push(...(kids.get(t.id) ?? []));
  }
  return out;
}

/** Tasks that may be this one's parent: not itself and nothing under it. */
export function parentChoices<T extends Pick<TaskRow, "id" | "parent_task_id">>(tasks: ReadonlyArray<T>, id: string): T[] {
  const under = new Set(taskSubtree(tasks, id).map((t) => t.id));
  return tasks.filter((t) => !under.has(t.id));
}

/** Tasks that may go under this one: not itself, nothing above it, not already a child. */
export function childChoices<T extends Pick<TaskRow, "id" | "parent_task_id">>(tasks: ReadonlyArray<T>, id: string): T[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const no = new Set<string>([id]);
  let at = byId.get(id)?.parent_task_id ?? null;
  while (at && !no.has(at)) {
    no.add(at);
    at = byId.get(at)?.parent_task_id ?? null;
  }
  return tasks.filter((t) => !no.has(t.id) && t.parent_task_id !== id);
}

/* ---------- days ---------- */

const DAY = 86_400_000;
/** A calendar day as a count of days. No time zone, no daylight saving. */
export function dayNumber(iso: string): number {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7));
  const d = Number(iso.slice(8, 10));
  return Math.round(Date.UTC(y, m - 1, d) / DAY);
}
export function dayIso(n: number): string {
  return new Date(n * DAY).toISOString().slice(0, 10);
}
export const addDaysIso = (iso: string, n: number): string => dayIso(dayNumber(iso) + n);

/* ---------- finish to start ---------- */

/** Only finish to start is read. The other kinds exist in the schema and nothing writes them. */
const isFs = (d: Link) => (d.dep_type ?? "FS") === "FS";

/**
 * Does the plan break this dependency? Finish to start: the successor may start
 * the day after the predecessor is due, plus the lag.
 */
export function isViolated(d: Link, pred: Dated | undefined, succ: Dated | undefined): boolean {
  if (!isFs(d) || !pred?.due_date || !succ?.start_date) return false;
  return dayNumber(succ.start_date) < dayNumber(pred.due_date) + 1 + (d.lag_days ?? 0);
}

export interface Shift {
  id: string;
  start: string;
  due: string | null;
}

/**
 * If `taskId` ran `start` to `due`, where would everything that waits on it have
 * to move? Durations are kept, nothing moves earlier, done tasks and tasks with
 * no start stay. Loop safe. The moved task itself is not in the answer.
 */
export function ghostCascade<T extends Dated & Pick<TaskRow, "status">>(
  tasks: ReadonlyArray<T>,
  deps: ReadonlyArray<Link>,
  taskId: string,
  newDue: string | null,
): Shift[] {
  if (!newDue) return [];
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const after = new Map<string, Link[]>();
  for (const d of deps) {
    if (!isFs(d)) continue;
    const a = after.get(d.predecessor_id);
    if (a) a.push(d);
    else after.set(d.predecessor_id, [d]);
  }
  const at = new Map<string, { start: number; due: number | null }>();
  const order: string[] = [];
  const dueOf = (id: string): number | null => {
    if (id === taskId) return dayNumber(newDue);
    const g = at.get(id);
    if (g) return g.due;
    const t = byId.get(id);
    return t?.due_date ? dayNumber(t.due_date) : null;
  };
  // A longest path by relaxation. Each task may move at most once per task in
  // the graph, which is what keeps an existing loop from running forever.
  const budget = new Map<string, number>();
  const queue = [taskId];
  while (queue.length) {
    const id = queue.shift()!;
    const end = dueOf(id);
    if (end === null) continue;
    for (const d of after.get(id) ?? []) {
      const s = byId.get(d.successor_id);
      if (!s || s.id === taskId || s.status === "done" || !s.start_date) continue;
      const cur = at.get(s.id) ?? { start: dayNumber(s.start_date), due: s.due_date ? dayNumber(s.due_date) : null };
      const first = end + 1 + (d.lag_days ?? 0);
      if (cur.start >= first) continue;
      const n = (budget.get(s.id) ?? 0) + 1;
      if (n > tasks.length) continue;
      budget.set(s.id, n);
      const len = cur.due === null ? null : cur.due - cur.start;
      if (!at.has(s.id)) order.push(s.id);
      at.set(s.id, { start: first, due: len === null ? null : first + len });
      queue.push(s.id);
    }
  }
  // A task that moves only because of a loop through itself is not a real shift.
  return order.map((id) => {
    const g = at.get(id)!;
    return { id, start: dayIso(g.start), due: g.due === null ? null : dayIso(g.due) };
  });
}

/**
 * Everything connected to `id` by waiting, in the order the work happens.
 * `keep` filters which tasks count (open ones, usually); `id` always does.
 */
export function chainOf<T extends Dated>(tasks: ReadonlyArray<T>, deps: ReadonlyArray<Dep>, id: string, keep: (t: T) => boolean = () => true): T[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const { before, after } = buildTaskGraph(deps);
  const found = new Set<string>();
  const stack = [id];
  while (stack.length) {
    const x = stack.pop()!;
    if (found.has(x)) continue;
    const t = byId.get(x);
    if (!t || (x !== id && !keep(t))) continue;
    found.add(x);
    stack.push(...(before.get(x) ?? []), ...(after.get(x) ?? []));
  }
  const left = [...found].map((x) => byId.get(x)!).sort((a, b) => (a.start_date ?? a.due_date ?? "~").localeCompare(b.start_date ?? b.due_date ?? "~") || a.id.localeCompare(b.id));
  const out: T[] = [];
  const done = new Set<string>();
  while (left.length) {
    let i = left.findIndex((t) => (before.get(t.id) ?? []).every((p) => done.has(p) || !found.has(p)));
    if (i < 0) i = 0; // a loop: take the earliest and go on
    const [t] = left.splice(i, 1);
    done.add(t!.id);
    out.push(t!);
  }
  return out;
}

/**
 * The one path through `id` worth drawing as a chain: back along the earliest
 * blockers, forward along the latest dependents. `chainOf` may be a bush.
 */
export function spineOf<T extends Dated>(tasks: ReadonlyArray<T>, deps: ReadonlyArray<Dep>, id: string, keep: (t: T) => boolean = () => true): T[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  if (!byId.has(id)) return [];
  const { before, after } = buildTaskGraph(deps);
  const depth = (next: ReadonlyMap<string, readonly string[]>) => {
    const memo = new Map<string, number>();
    const go = (x: string, path: Set<string>): number => {
      const m = memo.get(x);
      if (m !== undefined) return m;
      if (path.has(x)) return 0;
      path.add(x);
      let best = 0;
      for (const n of next.get(x) ?? []) {
        const t = byId.get(n);
        if (t && keep(t)) best = Math.max(best, 1 + go(n, path));
      }
      path.delete(x);
      memo.set(x, best);
      return best;
    };
    return (x: string) => go(x, new Set());
  };
  const back = depth(before);
  const fwd = depth(after);
  const follow = (next: ReadonlyMap<string, readonly string[]>, d: (x: string) => number, seen: Set<string>) => {
    const out: T[] = [];
    let at = id;
    for (;;) {
      const opts = (next.get(at) ?? []).map((n) => byId.get(n)).filter((t): t is T => !!t && keep(t) && !seen.has(t.id));
      if (!opts.length) return out;
      opts.sort((a, b) => d(b.id) - d(a.id) || (b.due_date ?? "").localeCompare(a.due_date ?? "") || a.id.localeCompare(b.id));
      const n = opts[0]!;
      seen.add(n.id);
      out.push(n);
      at = n.id;
    }
  };
  const seen = new Set([id]);
  const b = follow(before, back, seen).reverse();
  const f = follow(after, fwd, seen);
  return [...b, byId.get(id)!, ...f];
}
