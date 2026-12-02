import type { TeamRole } from "@helios/pm-ui";
import { usePmStore } from "../../../modules/pm/lib/pmStore";
import { useCurrentCar } from "../../system/car/store";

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
 * The car whose countdown Today shows: the car the window is on (the switcher
 * at the top). Before the car list has come, the Projects store's active car.
 */
export function useCountdownProject(): CountdownProject {
  const { car } = useCurrentCar();
  const pmId = usePmStore((s) => s.activeProjectId || null);
  const id = car?.id ?? pmId;
  const pmName = usePmStore((s) => (id ? (s.projects.find((p) => p.id === id)?.name ?? null) : null));
  const role = usePmStore((s) => (id ? (s.projectRoles[id] ?? null) : null));
  const ready = usePmStore((s) => s.hydrated);
  return { id, name: car?.name ?? pmName, role, ready };
}
