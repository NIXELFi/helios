import { usePmStore, selectMyRole } from "@pm/lib/pmStore";
import { useMyCapabilities } from "../../org/data/useOrgData";

/** May this person set milestones: an admin, or a lead of the project or of any subteam.
 *  Same answer as `pm.can_edit_milestones` on the server. */
export function useCanEditMilestones(): boolean {
  const role = usePmStore(selectMyRole);
  const { canAnywhere } = useMyCapabilities();
  return role === "admin" || role === "lead" || canAnywhere("pm.grant_subteam_roles");
}
