import type { TaskRow } from "@helios/pm-ui";

/** At most this many tasks are copied at once (a task and everything under it). */
export const DUPLICATE_MAX = 100;

/**
 * What Duplicate makes: the task, then every subtask under it (any depth), each
 * after its parent so the parent is saved first. New ids; the copy of the top
 * is named "... (copy)" and sits beside the original; all start Not started.
 * Owners, subteams, subsystem, dates, priority, type and notes are kept;
 * comments, links and waiting-on are not. Null when it is too many.
 */
export function duplicatePlan(root: TaskRow, all: readonly TaskRow[], newId: () => string = () => crypto.randomUUID()): TaskRow[] | null {
  const kids = new Map<string, TaskRow[]>();
  for (const t of all) if (t.parent_task_id) kids.set(t.parent_task_id, [...(kids.get(t.parent_task_id) ?? []), t]);
  const out: TaskRow[] = [];
  const seen = new Set<string>();
  const walk = (src: TaskRow, parent: string | null, top: boolean): boolean => {
    // A loop in the data must not copy forever.
    if (seen.has(src.id)) return true;
    seen.add(src.id);
    if (out.length >= DUPLICATE_MAX) return false;
    const id = newId();
    const owners = src.owners?.length ? src.owners : src.owner ? [src.owner] : [];
    out.push({
      ...src,
      id,
      parent_task_id: parent,
      title: top ? `${src.title} (copy)` : src.title,
      status: "not_started",
      on_critical_path: false,
      // These server-side fields aren't part of a new task insert.
      actual_days: null,
      blocked_reason: null,
      review_reason: null,
      auto_position_x: null,
      auto_position_y: null,
      manual_position_x: null,
      manual_position_y: null,
      created_by: null,
      owners,
    } as TaskRow);
    for (const k of kids.get(src.id) ?? []) if (!walk(k, id, false)) return false;
    return true;
  };
  return walk(root, root.parent_task_id, true) ? out : null;
}

const KEPT = [
  "title", "status", "priority", "type", "owner_id", "start_date", "due_date", "description",
  "subteam_id", "subsystem_id", "parent_task_id", "estimate_days", "mrl", "on_critical_path",
  "actual_days", "blocked_reason", "review_reason", "auto_position_x", "auto_position_y", "manual_position_x", "manual_position_y",
] as const;
const ownerSet = (t: TaskRow) => (t.owners ?? []).map((u) => u.id).sort().join(",");
const extraTeams = (t: TaskRow) => (t.subteams ?? []).map((s) => s.id).filter((id) => id !== t.subteam_id).sort().join(",");

export function taskChanged(before: TaskRow, now: TaskRow): boolean {
  return KEPT.some(k => (before[k] ?? null) !== (now[k] ?? null))
    || ownerSet(before) !== ownerSet(now) || extraTeams(before) !== extraTeams(now);
}

/**
 * Why Undo of a Duplicate must not delete the copies, or null when it may: the
 * copies are still exactly what was made, nothing was added under them, and
 * nobody commented on or linked to one. Anything changed is somebody's work.
 */
export function duplicateUndoWhyNot(
  plan: readonly TaskRow[],
  tasks: readonly TaskRow[],
  comments: readonly { task_id: string }[],
  links: readonly { task_id: string }[],
  dependencies: readonly { predecessor_id: string; successor_id: string }[] = [],
  builds: readonly { task_id: string }[] = [],
): string | null {
  const ids = new Set(plan.map((p) => p.id));
  const byId = new Map(tasks.map((t) => [t.id, t]));
  for (const p of plan) {
    const t = byId.get(p.id);
    if (!t) return "Part of the copy is gone or changed since, so it was left alone.";
    if (taskChanged(p, t)) return "The copy was changed since, so it was left alone. Delete it yourself if it should go.";
  }
  if (builds.some(b => ids.has(b.task_id))) return "The copy has a build record now, so it was left alone.";
  if (dependencies.some((d) => ids.has(d.predecessor_id) || ids.has(d.successor_id))) return "The copy has a dependency now, so it was left alone. Delete it yourself if it should go.";
  if (tasks.some((t) => t.parent_task_id && ids.has(t.parent_task_id) && !ids.has(t.id))) return "Something was added under the copy since, so it was left alone. Delete it yourself if it should go.";
  if (comments.some((c) => ids.has(c.task_id)) || links.some((l) => ids.has(l.task_id))) return "The copy has a comment or a link now, so it was left alone. Delete it yourself if it should go.";
  return null;
}
