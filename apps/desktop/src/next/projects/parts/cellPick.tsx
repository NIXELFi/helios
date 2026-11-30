import { useRef, useState, type ReactNode } from "react";
import type { TaskRow } from "@helios/pm-ui";
import { PRIORITY_ORDER, PRIORITY_WORD, TYPE_ORDER, TYPE_WORD } from "@pm/lib/labels";
import { Button, DateField, openMenu, openPopover, type RowState } from "../../kit";
import * as act from "../actions";
import { whyNotEdit } from "../model/rules";
import { statusItems } from "./bits";
import { openPersonPick } from "./pickers";

export type PickField = "status" | "owner" | "priority" | "type" | "due";
type Where = "foot" | "pane";
const NAME: Record<PickField, string> = { status: "Status", owner: "Owner", priority: "Priority", type: "Type", due: "Dates" };

/** One picker per field, the same from the list and from the details. What it changes goes through the reach rules. */
export function openField(el: Element, field: PickField, task: TaskRow, where: Where): void {
  const w = { where };
  if (field === "status") openMenu(el, statusItems([task], where), { label: "Status" });
  else if (field === "owner") openPersonPick(el, { label: "Owner", subteamId: task.subteam_id, current: task.owner_id, none: "No owner", onPick: (u) => act.setOwner([task], u, w) });
  else if (field === "priority") openMenu(el, PRIORITY_ORDER.map((p) => ({ label: PRIORITY_WORD[p], checked: p === task.priority, run: () => act.setField([task], { priority: p }, { commit: `Set to ${PRIORITY_WORD[p].toLowerCase()} priority`, done: `${task.title}: ${PRIORITY_WORD[p].toLowerCase()} priority.` }, w) })), { label: "Priority" });
  else if (field === "type") openMenu(el, TYPE_ORDER.map((t) => ({ label: TYPE_WORD[t], checked: t === task.type, run: () => act.setField([task], { type: t }, { commit: `Call it ${TYPE_WORD[t].toLowerCase()}`, done: `${task.title}: ${TYPE_WORD[t].toLowerCase()}.` }, w) })), { label: "Type" });
  else openPopover(el, (close) => <DatesBox task={task} close={close} where={where} />, { label: "Dates", width: 260, align: "start" });
}

/**
 * A value in the list. On the row that is already selected a press opens its
 * picker; the press that selects the row only selects.
 */
export function CellPick({ field, task, row, children }: { field: PickField; task: TaskRow; row: RowState; children: ReactNode }) {
  const armed = useRef(false);
  const on = row.selected && !row.cold && !whyNotEdit(act.getRights());
  return (
    <span
      className="nx-pj-cellpick"
      data-on={on || undefined}
      data-tip={on ? `Change ${NAME[field].toLowerCase()}` : undefined}
      data-t={`cell-${field}`}
      onPointerDown={() => { armed.current = on; }}
      onClick={(e) => {
        if (!armed.current || e.shiftKey || e.metaKey || e.ctrlKey) return;
        e.stopPropagation();
        openField(e.currentTarget, field, task, "foot");
      }}
      onDoubleClick={(e) => armed.current && e.stopPropagation()}
    >
      {children}
    </span>
  );
}

/** Both dates are chosen before anything is written: one change, one line, one message. */
export function DatesBox({ task, close, where }: { task: TaskRow; close: () => void; where: Where }) {
  const [start, setStart] = useState(task.start_date?.slice(0, 10) ?? null);
  const [due, setDue] = useState(task.due_date?.slice(0, 10) ?? null);
  const bad = start && due && due < start ? "Due is before the start." : null;
  const same = start === (task.start_date?.slice(0, 10) ?? null) && due === (task.due_date?.slice(0, 10) ?? null);
  return (
    <div className="nx-pj-datesbox">
      <label><span className="nx-q">Start</span><DateField value={start} label="Start" onCommit={setStart} /></label>
      <label><span className="nx-q">Due</span><DateField value={due} label="Due" onCommit={setDue} /></label>
      {bad && <p className="nx-danger">{bad}</p>}
      <div className="nx-acts">
        <Button small why={bad ?? (same ? "Nothing changed" : null)} onClick={() => { close(); act.setDates(task, start, due, { where }); }}>Set dates</Button>
      </div>
    </div>
  );
}
