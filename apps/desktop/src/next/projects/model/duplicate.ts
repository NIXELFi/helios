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
      created_by: null,
      owners,
    } as TaskRow);
    for (const k of kids.get(src.id) ?? []) if (!walk(k, id, false)) return false;
    return true;
  };
  return walk(root, root.parent_task_id, true) ? out : null;
}
