import type { TeamRole } from "@helios/pm-ui";
import { usePmStore } from "../../../modules/pm/lib/pmStore";

export interface CountdownProject {
  /** pm.projects id, the key of pm.project_countdowns. Null until one is chosen. */
  id: string | null;
  name: string | null;
  /** My role in it, from pm.my_team_roles (pm.effective_role): what RLS asks too. */
  role: TeamRole | null;
  /** The roles were read: before that a missing role says nothing. */
  ready: boolean;
}

/**
 * The car whose countdown Today shows. The ONE place that decides it: today it
 * is the Projects store's active car (what Today's plan already follows). When
 * the top bar's car switcher lands, swap the id here and nothing else changes.
 */
export function useCountdownProject(): CountdownProject {
  const id = usePmStore((s) => s.activeProjectId || null);
  const name = usePmStore((s) => (s.activeProjectId ? (s.projects.find((p) => p.id === s.activeProjectId)?.name ?? null) : null));
  const role = usePmStore((s) => (s.activeProjectId ? (s.projectRoles[s.activeProjectId] ?? null) : null));
  const ready = usePmStore((s) => s.hydrated);
  return { id, name, role, ready };
}
