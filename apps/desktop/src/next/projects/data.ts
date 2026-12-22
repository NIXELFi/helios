import { useEffect, useMemo, useState } from "react";
import type { Subteam, TaskRow, User } from "@helios/pm-ui";
import { computeCriticalPath } from "@helios/pm-ui";
import { usePmStore, scopeTasksToSubteam, type CrossTeamRelation } from "@pm/lib/pmStore";
import { usePrimaryOnly } from "@pm/lib/primaryOnly";
import { usersInSubteam } from "@pm/lib/ownerScope";
import { findCycle } from "@pm/lib/taskGraph";
import { useMyCapabilities } from "../../modules/org/data/useOrgData";
import { getRights, setRights } from "./actions";
import { countTasks, crossings, groupTasks, inScope, isLate, isOpen, isFiltering, loadByPerson, matchesScopeChips, passesFilter, taskOrder, type Crossing, type GroupBy, type Load, type TaskGroup } from "./model/tasks";
import type { Rights } from "./model/rules";
import type { Scope } from "./place";
import { useUi } from "./state";
import { dayOf, shortDay } from "./text";

/** Today, again at midnight and whenever the window comes back. */
export function useToday(): string {
  const [day, set] = useState(() => dayOf());
  useEffect(() => {
    const read = () => set(dayOf());
    const t = setInterval(read, 60_000);
    window.addEventListener("focus", read);
    return () => {
      clearInterval(t);
      window.removeEventListener("focus", read);
    };
  }, []);
  return day;
}

/** One capability read for the whole module, and the gates built from it. */
export function useRights(): Rights {
  const { can, canAnywhere, loading, error } = useMyCapabilities();
  const me = usePmStore((s) => s.currentUserId);
  const role = usePmStore((s) => s.projectRoles[s.activeProjectId] ?? null);
  const rights = useMemo<Rights>(() => ({ me, role, can, canAnywhere, checking: loading || !!error }), [me, role, can, canAnywhere, loading, error]);
  // Before the list below is drawn, not after: a cell asks once whether it can be changed.
  if (getRights() !== rights) setRights(rights);
  return rights;
}

/** The subteams I am in, in the sidebar's order. May be empty: most of the directory carries no membership. */
export function useMySubteams(): Subteam[] {
  const me = usePmStore((s) => s.currentUserId);
  const users = usePmStore((s) => s.users);
  const subteams = usePmStore((s) => s.subteams);
  return useMemo(() => {
    const ids = new Set(users.find((u) => u.id === me)?.subteam_ids ?? []);
    return subteams.filter((s) => ids.has(s.id));
  }, [me, users, subteams]);
}

export interface Work {
  today: string;
  scope: Scope;
  subteam: Subteam | null;
  byId: ReadonlyMap<string, TaskRow>;
  /** In scope, open (or just ticked, or done when asked for), before the filter. */
  base: TaskRow[];
  /** Nothing in base, only because what is in scope is done and done is not shown. */
  allDone: boolean;
  /** Base after the filter. */
  shown: TaskRow[];
  /** Shown but faded: they pass everything but the subteam and type chips, and "dim others" is on. */
  dimmed: ReadonlySet<string>;
  outside: Crossing[];
  groups: TaskGroup[];
  /** Every id in the order the eye meets it, shut groups left out. */
  order: string[];
  load: Load[];
  filtering: boolean;
  counts: ReturnType<typeof countTasks>;
  users: User[];
  /** Tasks whose waiting runs in a circle, if any. */
  loop: string[] | null;
  longest: ReadonlySet<string>;
}

export function useWork(scope: Scope, by: GroupBy, flat = false): Work {
  const tasks = usePmStore((s) => s.tasks);
  const deps = usePmStore((s) => s.dependencies);
  const milestones = usePmStore((s) => s.milestones);
  const subteams = usePmStore((s) => s.subteams);
  const users = usePmStore((s) => s.users);
  const uid = usePmStore((s) => s.currentUserId);
  const filter = useUi((s) => s.filter);
  const keep = useUi((s) => s.keepDone);
  const sort = useUi((s) => s.prefs.sort);
  const dir = useUi((s) => s.prefs.dir);
  const shut = useUi((s) => s.prefs.shut);
  const doneOpen = useUi((s) => s.prefs.doneOpen);
  const [primaryOnly] = usePrimaryOnly();
  const today = useToday();

  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const counts = useMemo(() => countTasks(tasks, subteams, uid, today), [tasks, subteams, uid, today]);
  const loop = useMemo(() => findCycle(deps), [deps]);
  // Off until it is asked for: it walks the whole season.
  const wantsLongest = filter.only === "longest";
  const longest = useMemo<ReadonlySet<string>>(() => (wantsLongest ? computeCriticalPath(tasks, deps) : new Set()), [wantsLongest, tasks, deps]);

  const showDone = filter.done || filter.status.includes("done");
  const visibleStatus = useMemo(() => (t: TaskRow) => isOpen(t) || keep.has(t.id) || showDone, [keep, showDone]);
  const base = useMemo(
    () => tasks.filter((t) => inScope(t, scope, uid, today, primaryOnly) && visibleStatus(t)),
    [tasks, scope, uid, today, primaryOnly, visibleStatus],
  );
  const allDone = useMemo(() => base.length === 0 && tasks.some((t) => inScope(t, scope, uid, today, primaryOnly)), [base, tasks, scope, uid, today, primaryOnly]);
  const shown = useMemo(() => base.filter((t) => passesFilter(t, filter, today, longest)), [base, filter, today, longest]);
  const dimmed = useMemo<ReadonlySet<string>>(
    () => (filter.dim && (filter.team.length > 0 || filter.type.length > 0) ? new Set(shown.filter((t) => !matchesScopeChips(t, filter)).map((t) => t.id)) : new Set()),
    [shown, filter],
  );
  const outside = useMemo(() => crossings(shown, scope, deps, byId).filter((c) => visibleStatus(c.task) && passesFilter(c.task, { ...filter, who: null, team: [] }, today, longest)), [shown, scope, deps, byId, filter, today, longest, visibleStatus]);
  const subteam = scope.kind === "subteam" ? (subteams.find((s) => s.id === scope.id) ?? null) : null;
  // The Table is flat, as Classic's; what is done stands at its foot unless the order or the filter is about status.
  const doneLast = flat && by === "none" && sort !== "status" && !filter.status.includes("done");
  const groups = useMemo(
    () => groupTasks({ shown, outside, by, order: taskOrder(sort, dir), milestones, today, uid, keepDone: keep, dayText: shortDay, usName: scope.kind === "mine" ? "you" : (subteam?.name ?? "us"), doneLast }),
    [shown, outside, by, sort, dir, milestones, today, uid, keep, scope, subteam, doneLast],
  );
  const order = useMemo(() => groups.flatMap((g) => ((g.fold ? !doneOpen : shut[g.id]) ? [] : g.tasks.map((t) => t.id))), [groups, shut, doneOpen]);
  const load = useMemo(() => {
    if (!subteam) return [];
    const members = new Set(users.filter((u) => u.subteam_ids?.includes(subteam.id)).map((u) => u.id));
    return loadByPerson(base, users, members, today);
  }, [subteam, users, base, today]);

  return { today, scope, subteam, byId, base, allDone, shown, dimmed, outside, groups, order, load, filtering: isFiltering(filter), counts, users, loop, longest };
}

/** People for an owner field: this subteam's first, then everyone. Ranked, never filtered. */
export function rankedPeople(subteamId: string | null): { user: User; near: boolean }[] {
  const { users, tasks } = usePmStore.getState();
  const near = usersInSubteam(users, tasks, subteamId);
  const list = users.map((user) => ({ user, near: near.has(user.id) }));
  return list.sort((a, b) => Number(b.near) - Number(a.near) || a.user.name.localeCompare(b.user.name));
}

export interface Scoped {
  /** Every task Classic would draw for this scope, with how it relates to the subteam. */
  rows: { task: TaskRow; relation: CrossTeamRelation; bridgeTaskIds: string[] }[];
  owned: TaskRow[];
  relationById: ReadonlyMap<string, CrossTeamRelation>;
}

/**
 * Classic's scope rule, for the views that draw their own set (Gantt, Dashboard):
 * All subteams is every task; a subteam is its own tasks plus those a dependency
 * links to it (faded, read only). Mine and Late are the first new look's extras.
 */
export function useScoped(scope: Scope, today: string): Scoped {
  const tasks = usePmStore((s) => s.tasks);
  const deps = usePmStore((s) => s.dependencies);
  const me = usePmStore((s) => s.currentUserId);
  const [primaryOnly] = usePrimaryOnly();
  return useMemo(() => {
    let rows: Scoped["rows"];
    if (scope.kind === "subteam") rows = scopeTasksToSubteam(tasks, deps, scope.id, primaryOnly);
    else {
      const all = scope.kind === "mine" ? tasks.filter((t) => t.owner_id === me || (t.owners ?? []).some((o) => o.id === me)) : scope.kind === "late" ? tasks.filter((t) => isLate(t, today)) : tasks;
      rows = all.map((task) => ({ task, relation: "owned" as CrossTeamRelation, bridgeTaskIds: [] as string[] }));
    }
    return { rows, owned: rows.filter((r) => r.relation === "owned").map((r) => r.task), relationById: new Map(rows.map((r) => [r.task.id, r.relation])) };
  }, [tasks, deps, scope, primaryOnly, me, today]);
}
