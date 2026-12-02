import type { Subsystem, Subteam, TaskPriority, TaskRow, TaskStatus, TaskType, User } from "@helios/pm-ui";

// A new task as a row, and the subteam the last one was made under. The classic
// New task window builds the same row inline; both remember under one key.

// "the new task page should remember the previous subteam selection" (PM team)
const LAST_SUBTEAM_KEY = "helios:pm:lastSubteamId";

export function recallLastSubteam(): string | null {
  try {
    return window.localStorage.getItem(LAST_SUBTEAM_KEY);
  } catch {
    return null;
  }
}

export function rememberLastSubteam(id: string): void {
  try {
    window.localStorage.setItem(LAST_SUBTEAM_KEY, id);
  } catch {
    // private mode / quota: non-fatal
  }
}

export interface NewTaskInput {
  title: string;
  subteam_id: string;
  subsystem_id: string | null;
  parent_task_id: string | null;
  owner_id: string | null;
  /** The rest of the owners. The primary is dropped from it. */
  co_owner_ids: readonly string[];
  start_date: string | null;
  due_date: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  type: TaskType;
  estimate_days: number | null;
  mrl: number | null;
  description: string | null;
}

/** Null when the subteam is gone. The choice in the form always wins over the scope it was opened from. */
export function buildNewTask(
  input: NewTaskInput,
  org: { projectId: string; subteams: readonly Subteam[]; subsystems: readonly Subsystem[]; users: readonly User[] },
): TaskRow | null {
  const subteam = org.subteams.find((s) => s.id === input.subteam_id);
  const title = input.title.trim();
  if (!subteam || !title) return null;
  const subsystem = input.subsystem_id ? (org.subsystems.find((s) => s.id === input.subsystem_id) ?? null) : null;
  const person = (id: string | null) => (id ? (org.users.find((u) => u.id === id) ?? null) : null);
  const owner = person(input.owner_id);
  const others = [...new Set(input.co_owner_ids)].filter((id) => id !== input.owner_id).map(person).filter((u): u is User => !!u);
  return {
    id: crypto.randomUUID(),
    project_id: org.projectId,
    subteam_id: subteam.id,
    subsystem_id: subsystem?.id ?? null,
    parent_task_id: input.parent_task_id,
    title,
    description: input.description?.trim() || null,
    type: input.type,
    status: input.status,
    priority: input.priority,
    owner_id: owner?.id ?? null,
    start_date: input.start_date,
    due_date: input.due_date,
    estimate_days: input.estimate_days,
    mrl: input.mrl,
    on_critical_path: false,
    created_by: null,
    subteam,
    subteams: [subteam],
    subsystem,
    owner,
    owners: [...(owner ? [owner] : []), ...others],
  };
}
