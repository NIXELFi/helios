import { useRef, useState, type ReactNode } from "react";
import type { TaskRow } from "@helios/pm-ui";
import { PRIORITY_ORDER, PRIORITY_WORD, TYPE_ORDER, TYPE_WORD } from "@pm/lib/labels";
import { usePmStore } from "@pm/lib/pmStore";
import { recallSharing, subsystemsForSubteam } from "@pm/lib/subsystemSharing";
import { Button, DateField, openMenu, openPopover, type RowState } from "../../kit";
import * as act from "../actions";
import { whyNotEdit } from "../model/rules";
import { useUi } from "../state";
import { statusItems } from "./bits";
import { openPick, openPersonPick, openSubteamPick } from "./pickers";

export type PickField = "status" | "owner" | "priority" | "type" | "due" | "subteam" | "subsystem";
type Where = "foot" | "pane";
const NAME: Record<PickField, string> = { status: "Status", owner: "Owner", priority: "Priority", type: "Type", due: "Dates", subteam: "Subteam", subsystem: "Subsystem" };

/** One picker per field, the same from the list and from the details. What it changes goes through the reach rules. */
export function openField(el: Element, field: PickField, task: TaskRow, where: Where): void {
  const w = { where };
  if (field === "status") openMenu(el, statusItems([task], where), { label: "Status" });
  else if (field === "owner") openPersonPick(el, { label: "Owner", subteamId: task.subteam_id, current: task.owner_id, none: "No owner", onPick: (u) => act.setOwner([task], u, w) });
  else if (field === "priority") openMenu(el, PRIORITY_ORDER.map((p) => ({ label: PRIORITY_WORD[p], checked: p === task.priority, run: () => act.setField([task], { priority: p }, { commit: `Set to ${PRIORITY_WORD[p].toLowerCase()} priority`, done: `${task.title}: ${PRIORITY_WORD[p].toLowerCase()} priority.` }, w) })), { label: "Priority" });
  else if (field === "type") openMenu(el, TYPE_ORDER.map((t) => ({ label: TYPE_WORD[t], checked: t === task.type, run: () => act.setField([task], { type: t }, { commit: `Call it ${TYPE_WORD[t].toLowerCase()}`, done: `${task.title}: ${TYPE_WORD[t].toLowerCase()}.` }, w) })), { label: "Type" });
  else if (field === "subteam") {
    if (whyNotEdit(act.getRights())) return useUi.getState().say({ text: whyNotEdit(act.getRights())! });
    openSubteamPick(el, { label: "Lead subteam", current: task.subteam_id, onPick: (id) => act.leadBy(task, id, false) });
  } else if (field === "subsystem") {
    const { subsystems, projectId } = usePmStore.getState();
    const list = subsystemsForSubteam(subsystems, task.subteam_id, recallSharing(projectId));
    const choices = task.subsystem && !list.some((x) => x.id === task.subsystem_id) ? [task.subsystem, ...list] : list;
    openPick(el, {
      label: "Subsystem", placeholder: "Find a subsystem", empty: "No subsystem by that name.", width: 260,
      items: [{ id: "-", label: "No subsystem", checked: !task.subsystem_id }, ...choices.map((x) => ({ id: x.id, label: x.name, checked: x.id === task.subsystem_id, note: x.subteam_id !== task.subteam_id ? "shared, on this computer" : undefined }))],
      onPick: (id) => act.setField([task], { subsystem_id: id === "-" ? null : id }, { commit: "Set the subsystem", done: `${task.title}: ${id === "-" ? "no subsystem" : (choices.find((x) => x.id === id)?.name ?? "subsystem set")}.` }, w),
    });
  } else openPopover(el, (close) => <DatesBox task={task} close={close} where={where} />, { label: "Dates", width: 260, align: "start" });
}

/**
 * A value in the list. On the row that is already selected a press opens its
 * picker; the press that selects the row only selects.
 */
export function CellPick({ field, task, row, children, direct }: { field: PickField; task: TaskRow; row: RowState; children: ReactNode; direct?: boolean }) {
  const armed = useRef(false);
  const on = (direct || (row.selected && !row.cold)) && !whyNotEdit(act.getRights());
  return (
    <span
      className="nx-pj-cellpick"
      data-on={on || undefined}
      data-tip={on ? `Change ${NAME[field].toLowerCase()}` : undefined}
      data-t={`cell-${field}`}
      // In the table a press on a value changes the value, it does not pick the row: nothing moves under the hand.
      // For somebody who cannot change it, it is a part of the row like any other.
      data-control={direct && on ? "" : undefined}
      role={direct && on ? "button" : undefined}
      aria-haspopup={direct && on ? "menu" : undefined}
      aria-label={direct && on ? `${NAME[field]}, ${task.title}` : undefined}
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
  const wrong = (s: string | null, d: string | null) => (s && d && d < s ? "Due is before the start." : null);
  const asIs = (s: string | null, d: string | null) => s === (task.start_date?.slice(0, 10) ?? null) && d === (task.due_date?.slice(0, 10) ?? null);
  const bad = wrong(start, due);
  const same = asIs(start, due);
  /** Enter hands over the day itself: the state does not have it yet. */
  const save = (s: string | null, d: string | null) => {
    if (wrong(s, d)) return;
    close();
    if (!asIs(s, d)) act.setDates(task, s, d, { where });
  };
  return (
    <div className="nx-pj-datesbox">
      <label><span className="nx-q">Start</span><DateField value={start} label="Start" onCommit={setStart} onEnter={(v) => save(v, due)} /></label>
      <label><span className="nx-q">Due</span><DateField value={due} label="Due" onCommit={setDue} onEnter={(v) => save(start, v)} /></label>
      {bad && <p className="nx-danger">{bad}</p>}
      <div className="nx-acts">
        <Button small why={bad ?? (same ? "Nothing changed" : null)} onClick={() => save(start, due)}>Set dates</Button>
      </div>
    </div>
  );
}
