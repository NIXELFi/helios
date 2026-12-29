import type { TaskRow, TeamRole } from "@helios/pm-ui";

/** A verb's gate: null means go, a string is the reason it is dimmed. */
export type Why = string | null;

export interface Rights {
  me: string;
  role: TeamRole | null;
  /** `useMyCapabilities().can`. False while they are being read. */
  can: (cap: string, subteamId?: string | null) => boolean;
  canAnywhere: (cap: string) => boolean;
  checking: boolean;
}

const CHECKING = "Checking what you can do.";
const editor = (r: TeamRole | null) => r === "admin" || r === "lead" || r === "engineer";
const ROLE: Record<TeamRole, string> = { admin: "admin", lead: "lead", engineer: "engineer", viewer: "viewer" };

const notEditor = (role: TeamRole | null): Why => (role === null ? "You have no role in this season." : `Tasks are changed by engineers and leads. You are a ${ROLE[role]} here.`);

/** Fields, status, owners, dates, links, waiting. Same answer as `selectCanEditTask`. */
export const whyNotEdit = (r: Rights): Why => (editor(r.role) ? null : notEditor(r.role));
export const whyNotCreate = whyNotEdit;

/** The server lets an admin or a lead of the task's leading subteam delete it. */
export function whyNotDelete(r: Rights, t: Pick<TaskRow, "subteam_id" | "subteam">): Why {
  if (r.role === "admin" || r.role === "lead" || r.can("pm.grant_subteam_roles", t.subteam_id)) return null;
  if (r.checking) return CHECKING;
  return `${t.subteam?.name ?? "Its subteam"}'s leads and admins delete tasks.`;
}
/** A milestone is the whole car's; the lead of any subteam may set it. Same answer as `pm.can_edit_milestones`. */
export function whyNotMilestone(r: Rights): Why {
  if (r.role === "admin" || r.role === "lead" || r.canAnywhere("pm.grant_subteam_roles")) return null;
  return r.checking ? CHECKING : "Leads and admins set milestones.";
}
export const whyNotEvent = (r: Rights): Why => (editor(r.role) ? null : notEditor(r.role)?.replace("Tasks are", "Events are") ?? null);
export function whyNotSubsystem(r: Rights, subteamId: string): Why {
  if (r.role === "admin" || r.can("pm.manage_subsystems", subteamId)) return null;
  return r.checking ? CHECKING : "Leads of the subteam and admins add subsystems.";
}
export function whyNotHideForAll(r: Rights): Why {
  if (r.can("pm.manage_project_subteams")) return null;
  return r.checking ? CHECKING : "Executives hide a subteam for everyone.";
}
export const whyNotSeason = (r: Rights): Why => (r.role === "admin" ? null : "Admins name seasons.");
