import type { TaskRow } from "@helios/pm-ui";
import { usePmStore } from "@pm/lib/pmStore";
import { PRIORITY_ORDER, PRIORITY_WORD } from "@pm/lib/labels";
import { wouldCreateCycle } from "@pm/lib/taskGraph";
import { KEYS, MonthGrid, OS, openPopover, plural, type MenuItem } from "../../kit";
import { addWaiting, ask, askDelete, change, getRights, setDates, setField, setOwner, toggleDone } from "../actions";
import { ownerIds } from "../model/tasks";
import { whyNotCreate, whyNotDelete, whyNotEdit } from "../model/rules";
import { useUi } from "../state";
import { shortDay } from "../text";
import { statusItems } from "./bits";
import { openPersonPick, openTaskPick } from "./pickers";

const anchor = (id: string): Element | { x: number; y: number } => document.querySelector(`[data-scene="pm"] [data-id="${CSS.escape(id)}"]`) ?? { x: innerWidth / 2, y: innerHeight / 2 };

/** The right click menu on a row, a bar, a card and a span. The irrelevant is hidden, the refused is dimmed. */
export function taskMenu(tasks: readonly TaskRow[], o: { open?: (t: TaskRow) => void; goTo?: (t: TaskRow) => void; keys?: boolean } = {}): MenuItem[] {
  if (!tasks.length) return [];
  const rights = getRights();
  const edit = whyNotEdit(rights);
  const one = tasks.length === 1 ? tasks[0]! : null;
  const id = tasks[0]!.id;
  const done = tasks.every((t) => t.status === "done");
  const me = usePmStore.getState().currentUserId;
  const asked = one && ownerIds(one).length > 0 && !ownerIds(one).includes(me);
  return [
    one && o.open && { label: "Open", keys: "Enter", run: () => o.open!(one) },
    { label: done ? "Mark not done" : one ? "Mark done" : `Mark ${tasks.length} done`, keys: "Mod+Enter", why: edit, run: () => toggleDone(tasks) },
    { label: "Status", items: statusItems(tasks) },
    { label: "Priority", items: PRIORITY_ORDER.map((p) => ({ label: PRIORITY_WORD[p], checked: one?.priority === p, why: edit, run: () => setField(tasks, { priority: p }, { commit: `Set to ${PRIORITY_WORD[p].toLowerCase()} priority`, done: `${one ? one.title : plural(tasks.length, "task")}: ${PRIORITY_WORD[p].toLowerCase()} priority.` }) })) },
    "-",
    { label: "Owner...", why: edit, run: () => openPersonPick(anchor(id), { label: "Owner", subteamId: one?.subteam_id ?? tasks[0]!.subteam_id, current: one?.owner_id, none: "No owner", onPick: (u) => setOwner(tasks, u) }) },
    one
      ? { label: "Due...", why: edit, run: () => openPopover(anchor(id), (close) => <MonthGrid value={one.due_date?.slice(0, 10) ?? null} min={one.start_date?.slice(0, 10) ?? null} onPick={(d) => { close(); setDates(one, one.start_date, d); }} onClear={one.due_date ? () => { close(); setDates(one, one.start_date, null); } : undefined} />, { label: "Due", width: 248, align: "start" }) }
      : { label: "Move dates", items: [1, 7, -1, -7].map((n) => ({ label: `${Math.abs(n) === 7 ? "One week" : "One day"} ${n > 0 ? "later" : "earlier"}`, why: edit, run: () => moveBy(tasks, n) })) },
    one && {
      label: "Waiting on...",
      why: edit,
      run: () => {
        const { tasks: all, dependencies } = usePmStore.getState();
        const has = new Set(dependencies.filter((d) => d.successor_id === one.id).map((d) => d.predecessor_id));
        openTaskPick(anchor(id), {
          label: "Waiting on",
          tasks: all.filter((t) => t.id !== one.id && !has.has(t.id)),
          nearSubteamId: one.subteam_id,
          whyOf: (t) => (wouldCreateCycle(dependencies, t.id, one.id) ? "It would run in a circle." : null),
          onPick: (p) => p && addWaiting(p, one.id),
        });
      },
    },
    one && { label: "New subtask...", why: whyNotCreate(rights), run: () => useUi.getState().showSheet({ kind: "newTask", defaults: { parentId: one.id, subteamId: one.subteam_id, subsystemId: one.subsystem_id } }) },
    asked && { label: "Ask...", run: () => ask(one) },
    "-",
    one && o.goTo && { label: `Show in ${one.subteam?.name ?? "its subteam"}`, run: () => o.goTo!(one) },
    { label: one ? "Copy name" : "Copy names", run: () => void navigator.clipboard?.writeText(tasks.map((t) => t.title).join("\n")).catch(() => {}) },
    { label: one ? "Delete..." : `Delete ${tasks.length}...`, keys: OS === "win" ? "Delete" : KEYS.trash, why: tasks.map((t) => whyNotDelete(rights, t)).find((w) => w) ?? null, run: () => askDelete(tasks) },
  ];
}

/** Start and due of each by some days. Tasks with no dates stay. */
export function moveBy(tasks: readonly TaskRow[], days: number): void {
  const list = tasks.filter((t) => t.start_date || t.due_date);
  if (!list.length) return useUi.getState().say({ text: "These have no dates to move." });
  const iso = (d: string) => {
    const x = new Date(`${d.slice(0, 10)}T00:00:00Z`);
    x.setUTCDate(x.getUTCDate() + days);
    return x.toISOString().slice(0, 10);
  };
  const entries = list.map((t) => ({ id: t.id, patch: { ...(t.start_date ? { start_date: iso(t.start_date) } : {}), ...(t.due_date ? { due_date: iso(t.due_date) } : {}) } }));
  const word = `${plural(Math.abs(days), "day")} ${days > 0 ? "later" : "earlier"}`;
  change(entries, {
    commit: `Move ${list.length === 1 ? "it" : list.length} ${word}`,
    done: list.length === 1 ? `${list[0]!.title}: due ${list[0]!.due_date ? shortDay(iso(list[0]!.due_date)) : "unchanged"}.` : `Moved ${plural(list.length, "task")} ${word}.`,
  });
}
