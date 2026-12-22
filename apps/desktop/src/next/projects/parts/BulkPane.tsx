import { useMemo } from "react";
import type { TaskRow } from "@helios/pm-ui";
import { usePmStore } from "@pm/lib/pmStore";
import { PRIORITY_ORDER, PRIORITY_WORD, TYPE_ORDER, TYPE_WORD } from "@pm/lib/labels";
import { recallSharing, subsystemsForSubteam } from "@pm/lib/subsystemSharing";
import { Button, MonthGrid, TaskRing, openMenu, openPopover, plural } from "../../kit";
import * as act from "../actions";
import { ringState } from "../model/tasks";
import { whyNotDelete, whyNotEdit, type Rights } from "../model/rules";
import { shortDay } from "../text";
import { Due, statusItems } from "./bits";
import { moveBy } from "./menu";
import { openPersonPick, openPick, openSubteamPick } from "./pickers";

/** Several tasks. What each button touches is the first number on it; rows of other subteams stay out. */
/** Only what is so: nothing that counts zero is said. */
function bulkFact(tasks: readonly TaskRow[]): string {
  const done = tasks.filter((t) => t.status === "done").length;
  const none = tasks.filter((t) => !t.owner_id).length;
  const t = [done ? `${done} done` : "", none ? `${none} without an owner` : ""].filter(Boolean).join(", ");
  return t ? `${t}.` : "";
}

export function BulkPane({ tasks, outside, rights, today, onGo, offline }: { tasks: readonly TaskRow[]; outside: ReadonlySet<string>; rights: Rights; today: string; onGo: (id: string) => void; offline: boolean }) {
  const subsystems = usePmStore((s) => s.subsystems);
  const projectId = usePmStore((s) => s.projectId);
  const list = useMemo(() => tasks.filter((t) => !outside.has(t.id)), [tasks, outside]);
  const left = tasks.length - list.length;
  const why = whyNotEdit(rights) ?? (list.length === 0 ? "These belong to other subteams" : offline ? "Needs the server" : null);
  const n = list.length;
  const teams = new Set(list.map((t) => t.subteam_id));
  const oneTeam = teams.size === 1 ? list[0]!.subteam_id : null;
  const del = list.map((t) => whyNotDelete(rights, t)).find((w) => w) ?? null;
  return (
    <div className="nx-pj-pane" data-t="bulk-pane">
      <div className="nx-pj-panehead nx-pj-plainhead">
        <div className="nx-h-obj">{tasks.length} selected</div>
      </div>
      <p className="nx-q nx-pj-why">
        {left > 0 ? `${n} in this list. ${plural(left, "task")} of other subteams ${left === 1 ? "stays" : "stay"} as ${left === 1 ? "it is" : "they are"}.` : why && rights.role !== null ? why : bulkFact(tasks)}
      </p>
      {/* A menu item runs after the press is over, and by then the event has no currentTarget: the button is kept. */}
      <div className="nx-actions nx-pj-bulkacts">
        <Button why={why} testId="bulk-owner" onClick={(e) => openPersonPick(e.currentTarget, { label: "Owner", subteamId: oneTeam, none: "No owner", onPick: (u) => act.setOwner(list, u, { where: "pane" }) })}>Give {n} to...</Button>
        <Button why={why} aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, statusItems(list, "pane"), { label: "Status" })}>Status...</Button>
        <Button why={why} aria-haspopup="menu" onClick={(e) => { const el = e.currentTarget; openMenu(el, [
          { label: "One day later", run: () => moveBy(list, 1) },
          { label: "One week later", run: () => moveBy(list, 7) },
          { label: "Two weeks later", run: () => moveBy(list, 14) },
          "-",
          { label: "One day earlier", run: () => moveBy(list, -1) },
          { label: "One week earlier", run: () => moveBy(list, -7) },
          "-",
          { label: "Due on...", run: () => openPopover(el, (close) => <MonthGrid value={null} onPick={(d) => { close(); due(list, d); }} />, { label: "Due", width: 248, align: "start" }) },
          { label: "Clear the due date...", run: () => due(list, null) },
        ], { label: "Move" }); }}>Move...</Button>
        <Button why={why} aria-haspopup="menu" onClick={(e) => { const el = e.currentTarget; openMenu(el, [
          { label: "Priority", items: PRIORITY_ORDER.map((p) => ({ label: PRIORITY_WORD[p], run: () => act.setField(list, { priority: p }, { commit: `Set ${n} to ${PRIORITY_WORD[p].toLowerCase()} priority`, done: `${plural(n, "task")}: ${PRIORITY_WORD[p].toLowerCase()} priority.` }, { where: "pane" }) })) },
          { label: "Type", items: TYPE_ORDER.map((t) => ({ label: TYPE_WORD[t], run: () => act.setField(list, { type: t }, { commit: `Call ${n} ${TYPE_WORD[t].toLowerCase()}`, done: `${plural(n, "task")}: ${TYPE_WORD[t].toLowerCase()}.` }, { where: "pane" }) })) },
          { label: "Subsystem...", why: oneTeam ? null : "These are of different subteams", run: () => {
            const choices = subsystemsForSubteam(subsystems, oneTeam!, recallSharing(projectId));
            openPick(el, { label: "Subsystem", placeholder: "Find a subsystem", empty: "No subsystem by that name.", width: 260, items: [{ id: "-", label: "No subsystem" }, ...choices.map((s) => ({ id: s.id, label: s.name }))], onPick: (id) => act.setField(list, { subsystem_id: id === "-" ? null : id }, { commit: `Set the subsystem of ${n}`, done: `${plural(n, "task")}: ${id === "-" ? "no subsystem" : choices.find((s) => s.id === id)?.name}.` }, { where: "pane" }) });
          } },
          { label: "Move to a subteam...", run: () => openSubteamPick(el, { label: "Subteam", current: oneTeam, onPick: (id) => toTeam(list, id) }) },
          "-",
          { label: "Copy names", run: () => void navigator.clipboard?.writeText(list.map((t) => t.title).join("\n")).catch(() => {}) },
          "-",
          { label: `Delete ${n}...`, why: del, run: () => act.askDelete(list) },
        ], { label: "More", align: "end" }); }}>More...</Button>
      </div>
      <div className="nx-pj-bulklist">
        {tasks.map((t) => (
          <button key={t.id} type="button" className="nx-pj-bulkrow" onClick={() => onGo(t.id)}>
            <TaskRing state={ringState[t.status]} code={t.subteam?.code} />
            <span>
              <span className="nx-cut nx-block">{t.title}</span>
              <span className="nx-q nx-s12 nx-cut nx-block">{outside.has(t.id) ? `${t.subteam?.name} changes this` : <>{t.owner?.name ?? "No owner"}{t.due_date ? <>, <Due task={t} today={today} /></> : null}</>}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

function due(list: readonly TaskRow[], d: string | null) {
  const bad = d ? list.filter((t) => t.start_date && t.start_date.slice(0, 10) > d) : [];
  const ok = list.filter((t) => !bad.includes(t));
  if (!ok.length) return;
  act.change(ok.map((t) => ({ id: t.id, patch: { due_date: d } })), {
    where: "pane",
    commit: d ? `Make ${ok.length} due ${shortDay(d)}` : `Clear ${plural(ok.length, "due date")}`,
    done: `${plural(ok.length, "task")} ${d ? `due ${shortDay(d)}` : "without a due date"}.${bad.length ? ` ${plural(bad.length, "task")} would start after that and stayed.` : ""}`,
  });
}

function toTeam(list: readonly TaskRow[], id: string) {
  const team = usePmStore.getState().subteams.find((s) => s.id === id);
  if (!team) return;
  const move = list.filter((t) => t.subteam_id !== id);
  if (!move.length) return;
  const clears = move.filter((t) => t.subsystem_id).length;
  act.change(move.map((t) => ({ id: t.id, patch: { subteam_id: id } })), {
    where: "pane",
    commit: `Move ${move.length} to ${team.name}`,
    sentence: () => <>Move {plural(move.length, "task")} to {team.name}.{clears > 0 && ` ${plural(clears, "subsystem")} ${clears === 1 ? "is" : "are"} cleared.`}<act.TaskLines tasks={move} /></>,
    done: `${plural(move.length, "task")} moved to ${team.name}.`,
  });
}
