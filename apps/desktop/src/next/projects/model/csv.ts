import type { TaskRow } from "@helios/pm-ui";
import { PRIORITY_WORD, STATUS_WORD } from "@pm/lib/labels";
import { ownerIds } from "./tasks";

/** One row per task as the list shows them, for Save as CSV. Plain words, ISO days, no ids. */
export function taskCsvRows(tasks: readonly TaskRow[], nameOf: (id: string) => string, titleOf: (id: string) => string | undefined): Record<string, string>[] {
  return tasks.map((t) => ({
    Task: t.title,
    Status: STATUS_WORD[t.status] ?? t.status,
    Priority: PRIORITY_WORD[t.priority] ?? t.priority,
    Owner: ownerIds(t).map(nameOf).join("; "),
    Subteam: t.subteam?.name ?? "",
    Subsystem: t.subsystem?.name ?? "",
    Type: t.type,
    Start: t.start_date?.slice(0, 10) ?? "",
    Due: t.due_date?.slice(0, 10) ?? "",
    "Part of": t.parent_task_id ? (titleOf(t.parent_task_id) ?? "") : "",
  }));
}
