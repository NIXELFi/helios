import type { Activity, TaskComment, TaskRow } from "@helios/pm-ui";
import { firstName } from "../../kit";
import { isMine, statusWords } from "./tasks";

export interface TaskNotice { id: string; taskId: string; text: string; detail: string; at: string; person: string | null }

/**
 * What other people did to my work: comments on tasks of mine or where I wrote,
 * and status changes of my tasks. My own acts are never news to me.
 */
export function taskNotices(input: { tasks: readonly TaskRow[]; comments: readonly TaskComment[]; activity: readonly Activity[]; uid: string; nameOf: (id: string | null) => string | null; since: Date; max?: number }): TaskNotice[] {
  const { tasks, comments, activity, uid, nameOf, since, max = 40 } = input;
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const t0 = since.getTime();
  const wrote = new Set(comments.filter((c) => c.author_id === uid).map((c) => c.task_id));
  const out: TaskNotice[] = [];
  for (const c of comments) {
    if (c.author_id === uid || new Date(c.created_at).getTime() < t0) continue;
    const t = byId.get(c.task_id);
    if (!t || !(isMine(t, uid) || wrote.has(t.id))) continue;
    const who = nameOf(c.author_id);
    out.push({ id: `c:${c.id}`, taskId: t.id, person: who, at: c.created_at, text: `${who ? firstName(who) : "Someone"}: ${one(c.body)}`, detail: t.title });
  }
  const seen = new Set<string>();
  for (const a of activity) {
    if (a.action !== "status_changed" || a.target_type !== "task" || a.actor_id === uid || !a.actor_id || new Date(a.created_at).getTime() < t0) continue;
    const t = byId.get(a.target_id);
    if (!t || !isMine(t, uid)) continue;
    const p = a.payload as { to?: string } | null;
    const to = p?.to && p.to in statusWords ? statusWords[p.to as TaskRow["status"]] : null;
    // The newest change of a task is the one that matters.
    if (!to || seen.has(t.id)) continue;
    seen.add(t.id);
    const who = nameOf(a.actor_id);
    out.push({ id: `a:${a.id}`, taskId: t.id, person: who, at: a.created_at, text: `${who ? firstName(who) : "Someone"} set it to ${to.toLowerCase()}`, detail: t.title });
  }
  return out.sort((x, y) => y.at.localeCompare(x.at)).slice(0, max);
}
const one = (s: string): string => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > 140 ? `${t.slice(0, 137)}...` : t;
};
