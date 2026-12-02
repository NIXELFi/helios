import { memo, type MouseEvent } from "react";
import type { TaskRow, TaskStatus } from "@helios/pm-ui";
import { STATUS_ORDER, STATUS_WORD } from "@pm/lib/labels";
import { IconCheck } from "@tabler/icons-react";
import { Face, Icon, TaskRing, cx, dueText, openMenu, type MenuItem } from "../../kit";
import { getRights, personName, setStatus, toggleDone } from "../actions";
import { goodDate, isLate, ownerIds, ringState } from "../model/tasks";
import { whyNotEdit } from "../model/rules";
import { shortDay } from "../text";

export function statusItems(tasks: readonly TaskRow[], where: "foot" | "pane" = "foot"): MenuItem[] {
  const why = whyNotEdit(getRights());
  const one = tasks.length === 1 ? tasks[0]!.status : null;
  return STATUS_ORDER.map((s: TaskStatus) => ({
    label: STATUS_WORD[s],
    lead: <TaskRing state={ringState[s]} size={14} />,
    checked: one === s,
    why,
    run: () => setStatus(tasks, s, { where }),
  }));
}

/** The ring says the status. A press marks done; the arrow keys, a long menu and right click give the rest. */
export const RingButton = memo(function RingButton({ task, where = "foot", size = 16 }: { task: TaskRow; where?: "foot" | "pane"; size?: number }) {
  const why = whyNotEdit(getRights());
  const done = task.status === "done";
  return (
    <button
      type="button"
      tabIndex={-1}
      className="nx-pj-ring"
      data-t="task-status"
      data-control=""
      aria-label={`${STATUS_WORD[task.status]}. ${done ? "Mark not done" : "Mark done"}`}
      aria-disabled={why ? true : undefined}
      data-tip={why ?? (done ? "Mark not done" : `${STATUS_WORD[task.status]}. Press to mark done`)}
      onClick={(e: MouseEvent<HTMLButtonElement>) => {
        e.stopPropagation();
        if (why) return;
        if (e.altKey) openMenu(e.currentTarget, statusItems([task], where), { label: "Status" });
        else toggleDone([task], { where });
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        openMenu(e.currentTarget, statusItems([task], where), { label: "Status" });
      }}
    >
      <TaskRing state={ringState[task.status]} code={task.subteam?.code} size={size} />
    </button>
  );
});

/**
 * The tick of a row or a card: the kit's check box, out of the Tab order. A list is one
 * stop; inside it the arrows move, Space and Shift pick, and a press on the box does too.
 */
export const RowTick = memo(function RowTick({ checked, label, onChange }: { checked: boolean; label: string; onChange: () => void }) {
  return (
    <button type="button" role="checkbox" tabIndex={-1} aria-checked={checked} aria-label={label} data-control="" className="nx-checkrow" onClick={(e) => { e.stopPropagation(); onChange(); }}>
      <span className="nx-check" aria-hidden>{checked ? <Icon as={IconCheck} size={12} stroke={2.6} /> : null}</span>
    </button>
  );
});

/** A dashed ring where a face would be. */
export const NoFace = ({ size = 20, alone = true }: { size?: number; alone?: boolean }) => (
  <span className="nx-pj-noface" style={{ width: size, height: size }} {...(alone ? { role: "img", "aria-label": "No owner", "data-tip": "No owner" } : { "aria-hidden": true })}>
    <svg width={size * 0.55} height={size * 0.55} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden>
      <circle cx="6" cy="3.6" r="2" />
      <path d="M2 10.6c.5-2.2 2-3.2 4-3.2s3.5 1 4 3.2" strokeLinecap="round" />
    </svg>
  </span>
);

/** The owner, and how many share it. */
export function Owner({ task, size = 20 }: { task: TaskRow; size?: number }) {
  const ids = ownerIds(task);
  const first = task.owner?.name ?? (ids[0] ? personName(ids[0]) : null);
  if (!first) return <NoFace size={size} />;
  const rest = ids.length - 1;
  return (
    <span className="nx-pj-owner" data-tip={ids.map(personName).join(", ")}>
      <Face name={first} size={size} />
      {rest > 0 && <span className="nx-pj-plus">{rest}</span>}
    </span>
  );
}

export function Due({ task, today, className }: { task: TaskRow; today: string; className?: string }) {
  if (!task.due_date) return null;
  if (!goodDate(task.due_date)) return <span className={cx("nx-b6", className)} data-tip={`Due reads ${task.due_date}`}>Impossible date</span>;
  if (task.status === "done") return <span className={cx("nx-q nx-num", className)}>{shortDay(task.due_date)}</span>;
  const late = isLate(task, today);
  return <span className={cx("nx-num", late && "nx-b6", className)}>{dueText(task.due_date.slice(0, 10), today)}</span>;
}

/** Second line words: `Luca, 3 days late`. */
export const dueWords = (t: TaskRow, today: string): string => (t.due_date && goodDate(t.due_date) ? dueText(t.due_date.slice(0, 10), today) : "");

export const FailedMark = ({ text }: { text: string }) => (
  <span className="nx-pj-failed nx-danger" data-tip={text}>Not saved</span>
);
