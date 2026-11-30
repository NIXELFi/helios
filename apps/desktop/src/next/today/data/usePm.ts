import { useCallback, useMemo, useRef, useSyncExternalStore } from "react";
import { usePmStore } from "../../../modules/pm/lib/pmStore";
import { usePmWorkspaceState } from "../../../modules/pm/lib/usePmWorkspace";

/** The one Projects store, the active car. Today never loads anything itself. */
export function useTodayPm(active = true) {
  const ws = usePmWorkspaceState();
  // Hidden, Today stands still: no work for a place nobody looks at.
  const last = useRef<ReturnType<typeof usePmStore.getState> | null>(null);
  const snap = useCallback(() => {
    if (active || !last.current) last.current = usePmStore.getState();
    return last.current;
  }, [active]);
  const st = useSyncExternalStore(usePmStore.subscribe, snap, snap);
  const { hydrated, tasks, dependencies: deps, milestones, users, subteams, projects, projectData, activeProjectId, currentUserId: uid } = st;
  const me = useMemo(() => users.find((u) => u.id === uid) ?? null, [users, uid]);
  const teams = useMemo(() => new Set<string>(me?.subteam_ids ?? []), [me]);
  const teamNames = useMemo(() => subteams.filter((s) => teams.has(s.id)).map((s) => s.name), [subteams, teams]);
  const project = useMemo(() => projects.find((p) => p.id === activeProjectId) ?? null, [projects, activeProjectId]);
  /** Open tasks of mine on the other cars, so none is out of sight. */
  const elsewhere = useMemo(() => {
    const out: { id: string; name: string; n: number }[] = [];
    for (const p of projects) {
      if (p.id === activeProjectId) continue;
      const n = (projectData[p.id]?.tasks ?? []).filter((t) => t.status !== "done" && (t.owner_id === uid || (t.owners ?? []).some((o) => o.id === uid))).length;
      if (n) out.push({ id: p.id, name: p.name, n });
    }
    return out;
  }, [projects, projectData, activeProjectId, uid]);
  return { ws, ready: hydrated, tasks, deps, milestones, users, subteams, project, uid, me, teams, teamNames, elsewhere, many: projects.length > 1 };
}
export type TodayPm = ReturnType<typeof useTodayPm>;
