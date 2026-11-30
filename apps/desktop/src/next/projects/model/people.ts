import type { TaskRow } from "@helios/pm-ui";
import { firstName } from "../../kit";
import { ownerIds } from "./tasks";

/** Columns whose change the server announces in Slack, tagging the owner and the lead. */
const ANNOUNCED: ReadonlySet<string> = new Set(["status", "owner_id", "due_date", "start_date", "priority", "type", "mrl", "subteam_id", "subsystem_id", "title", "description"]);

/**
 * Who besides me learns of this change because it is theirs: the owners of the
 * task and whoever it is given to. My own tasks and tasks nobody has reach nobody.
 */
export function reachedBy(tasks: readonly TaskRow[], patch: Partial<TaskRow>, me: string): string[] {
  const keys = Object.keys(patch);
  if (!keys.some((k) => ANNOUNCED.has(k))) return [];
  const out = new Set<string>();
  for (const t of tasks) for (const id of ownerIds(t)) if (id !== me) out.add(id);
  if (patch.owner_id && patch.owner_id !== me) out.add(patch.owner_id);
  return [...out];
}

/** `Luca Ferrante`, `Luca and Hana`, `Luca, Hana and 3 others`. */
export function nameList(names: readonly string[], full = false): string {
  const n = full || names.length === 1 ? [...names] : names.map(firstName);
  if (n.length === 0) return "";
  if (n.length === 1) return n[0]!;
  if (n.length > 4) return `${n.slice(0, 3).join(", ")} and ${n.length - 3} others`;
  return `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`;
}
/** After it happened: `Luca is told.` */
export const told = (names: readonly string[]): string => (names.length ? `${nameList(names)} ${names.length === 1 ? "is" : "are"} told.` : "");
/** Before: who learns of it, and that the whole team can read it (the server posts about 20 seconds later). */
export const sees = (names: readonly string[]): string => (names.length ? `${told(names)} Posts in the team Slack.` : "");
