import type { ReactNode } from "react";
import type { TaskRow, TaskStatus } from "@helios/pm-ui";
import { usePmStore, type PmCommand } from "@pm/lib/pmStore";
import { readPmWorkspaceState } from "@pm/lib/usePmWorkspace";
import { ghostCascade, wouldCreateCycle, type Shift } from "@pm/lib/taskGraph";
import { STATUS_WORD } from "@pm/lib/labels";
import { Button, Command, TaskRing, firstName, isUnreached, plural, readDraft, writeDraft } from "../kit";
import { dayOf, spanText } from "./text";
import { ahead, ownerIds, ringState } from "./model/tasks";
import { nameList, reachedBy, sees, told } from "./model/people";
import { backOf } from "./model/follow";
import { whyNotCreate, whyNotDelete, whyNotEdit, type Rights } from "./model/rules";
import { DUPLICATE_MAX, duplicatePlan, duplicateUndoWhyNot } from "./model/duplicate";
import { dropNudge, flushNudge, keepDone, useUi, type ReachSpec, type Trial } from "./state";

/*
 * Every change to a task goes through here, so one rule holds everywhere: what
 * is mine or nobody's is saved at once with Undo; what is someone else's opens a
 * line that names the task and the people, and Enter commits. Offline nothing is
 * written. A refused write is taken back by the store and said in the same place.
 */

const pm = () => usePmStore.getState();
const ui = () => useUi.getState();
const me = () => pm().currentUserId;
export const personName = (id: string | null | undefined): string => (id ? (pm().users.find((u) => u.id === id)?.name ?? "Someone who left") : "No owner");
const taskOf = (id: string) => pm().tasks.find((t) => t.id === id);

let rights: Rights = { me: "", role: null, can: () => false, canAnywhere: () => false, checking: true };
/** The view tells the actions what this person may do. The server decides. */
export const setRights = (r: Rights): void => {
  rights = r;
};
export const getRights = (): Rights => rights;

export const offlineNow = (): boolean => (typeof navigator !== "undefined" && navigator.onLine === false) || readPmWorkspaceState().offlineSince !== null;

function refuse(text: string, action?: { label: string; run: () => void }) {
  ui().say({ text, tone: "error", action });
}

/** Can a write go out? If not, says so where the person is looking. */
export function ready(): boolean {
  if (offlineNow()) {
    // Ask again: the next try may find the server back.
    readPmWorkspaceState().refresh();
    refuse("Not saved. The server cannot be reached.");
    return false;
  }
  if (!pm().hydrated) return false;
  return true;
}

function mayEdit(): boolean {
  const why = whyNotEdit(rights);
  if (why) refuse(why);
  return !why;
}

const lastError = (): string => pm().lastWriteError?.message ?? "The server refused it.";

/** A partial save must stay on screen until it is reloaded; any other error is said here and then cleared. */
function said(): string {
  const text = lastError();
  if (!pm().lastWriteError?.needsReload) pm().clearWriteError();
  return text;
}

export interface ChangeOpts {
  /** After it is saved: `Done.`, `Moved to Dec 4 to 11.` Past, one sentence. */
  done: string;
  /** In the line: `Set to Done`. The words on its button. */
  commit: string;
  /** In the line, before the names. Defaults to the commit words and the task. */
  sentence?: () => ReactNode;
  where?: "foot" | "pane";
  then?: () => void;
  /** The server answered: did it save? */
  settled?: (ok: boolean) => void;
  /** The change was waiting for a yes and did not get one. */
  cancelled?: () => void;
  /** Two words for `Undo`'s line. */
  quiet?: boolean;
}

type Entry = { id: string; patch: Partial<TaskRow> };

const write = (list: Entry[]): Promise<boolean> => {
  // A subsystem belongs to its subteam. One task goes out without the store adding this, so it is said here.
  const entries = list.map((e) => (e.patch.subteam_id !== undefined && !("subsystem_id" in e.patch) && e.patch.subteam_id !== taskOf(e.id)?.subteam_id ? { ...e, patch: { ...e.patch, subsystem_id: null } } : e));
  if (entries.length === 1) return pm().updateTask(entries[0]!.id, entries[0]!.patch);
  const first = JSON.stringify(entries[0]!.patch);
  if (entries.every((e) => JSON.stringify(e.patch) === first)) return pm().bulkUpdateTasks(entries.map((e) => e.id), entries[0]!.patch);
  return pm().applyTaskPatches(entries);
};

/** One change to one or more tasks. Everything on this screen that edits a task calls it. */
export function change(entries: Entry[], o: ChangeOpts): void {
  const here = entries.filter((e) => taskOf(e.id));
  // The value it already has is no change: no write, no question, nobody told.
  const list = here.filter((e) => Object.entries(e.patch).some(([k, v]) => ((taskOf(e.id) as unknown as Record<string, unknown>)[k] ?? null) !== (v ?? null)));
  if (here.length && !list.length) {
    o.then?.();
    o.settled?.(true);
    return;
  }
  if (!list.length || !mayEdit() || !ready()) {
    o.cancelled?.();
    return;
  }
  if (reachedIds(list).length === 0) {
    void save(list, o, []);
    return;
  }
  askNamed({
    id: `change:${list.map((e) => e.id).join(",")}:${o.commit}`,
    where: o.where ?? "foot",
    commit: o.commit,
    onCancel: o.cancelled,
    reached: () => reachedIds(list),
    text: () => o.sentence?.() ?? <TaskSentence verb={o.commit} tasks={tasksOf(list)} />,
    go: async (names) => {
      if (!ready()) return "The server cannot be reached. Nothing was changed.";
      const live = list.filter((e) => taskOf(e.id));
      if (!live.length) return list.length === 1 ? "It is gone." : "They are gone.";
      return (await save(live, { ...o, cancelled: undefined }, names)) ? undefined : "";
    },
  });
}

const tasksOf = (entries: readonly Entry[]): TaskRow[] => entries.map((e) => taskOf(e.id)).filter((t): t is TaskRow => !!t);
/** Whom these patches reach as things are now. */
const reachedIds = (entries: readonly Entry[]): string[] => [...new Set(entries.flatMap((e) => {
  const t = taskOf(e.id);
  return t ? reachedBy([t], e.patch, me()) : [];
}))];

interface NamedLine extends Pick<ReachSpec, "id" | "where" | "commit" | "onCancel"> {
  reached: () => string[];
  text: () => ReactNode;
  /** Gets the names the line named. */
  go: (names: string[]) => Promise<void | string>;
}
/**
 * A line that names people. Who they are is worked out again when it is answered:
 * when somebody else has the task by then, Enter reaches nobody, the line takes
 * the new names and asks again.
 */
function askNamed(l: NamedLine): void {
  const open = (again: boolean): void => {
    const ids = l.reached();
    const names = ids.map(personName);
    const spec: ReachSpec = {
      id: l.id, where: l.where, commit: l.commit, onCancel: l.onCancel,
      text: <>{l.text()} <span className="nx-q">{names.length ? sees(names) : "Nobody else is told now."}</span></>,
      run: () => {
        const now = l.reached();
        if (now.length !== ids.length || now.some((id) => !ids.includes(id))) {
          open(true);
          return "Whose this is changed while this was open. Look at the names again.";
        }
        return l.go(names);
      },
    };
    if (again) useUi.setState({ reach: spec });
    else ui().openReach(spec);
  };
  open(false);
}

export function TaskSentence({ verb, tasks }: { verb: string; tasks: readonly TaskRow[] }) {
  if (tasks.length === 1) return <>{verb}: <b className="nx-b6">{tasks[0]!.title}</b>.</>;
  return (
    <>
      {verb}, {plural(tasks.length, "task")}:
      <TaskLines tasks={tasks} />
    </>
  );
}

/** Every task a line touches, by name, with whose it is. */
export function TaskLines({ tasks, right }: { tasks: readonly TaskRow[]; right?: (t: TaskRow) => ReactNode }) {
  return (
    <ul className="nx-pj-lines nx-scroll">
      {tasks.map((t) => (
        <li key={t.id}>
          <TaskRing state={ringState[t.status]} code={t.subteam?.code} size={14} />
          <span className="nx-cut">{t.title}</span>
          <span className="nx-q nx-cut">{ownerIds(t).length ? nameList(ownerIds(t).map(personName)) : "No owner"}</span>
          {right && <span className="nx-num nx-pj-right">{right(t)}</span>}
        </li>
      ))}
    </ul>
  );
}

async function save(entries: Entry[], o: ChangeOpts, names: string[]): Promise<boolean> {
  for (const e of entries) {
    if (e.patch.status === "done" && taskOf(e.id)?.status !== "done") keepDone(e.id, true);
    else if (e.patch.status) keepDone(e.id, false);
  }
  const before = entries.map((e) => ({ id: e.id, patch: inverse(taskOf(e.id)!, e.patch) }));
  const co = sharersMoved(entries);
  const run = write(entries);
  const command = pm().undoStack[pm().undoStack.length - 1];
  if (co.length && command) sharersOf.set(command, co);
  if (!o.quiet) {
    ui().say({
      text: names.length ? `${o.done} ${told(names)}` : o.done,
      action: { label: names.length ? "Undo..." : "Undo", run: () => undoChange(entries, before, command, co) },
    });
  }
  o.then?.();
  const ok = await run;
  if (!ok) {
    for (const e of entries) keepDone(e.id, false);
    refuse(`Not saved. ${said()}`);
  }
  o.settled?.(ok);
  return ok;
}

/*
 * A co-owner who is made the owner stops being a co-owner, on the server too. Putting
 * the old owner back would take them off the task, so undo adds them again. The same
 * for a subteam that shared a task and is made the one that leads it.
 */
type Sharer = { id: string; user: string } | { id: string; team: string };
const sharersOf = new WeakMap<object, Sharer[]>();
const sharersMoved = (entries: readonly Entry[]): Sharer[] => entries.flatMap((e) => {
  const t = taskOf(e.id);
  if (!t) return [];
  const out: Sharer[] = [];
  const to = e.patch.owner_id;
  if (to && to !== t.owner_id && ownerIds(t).includes(to)) out.push({ id: e.id, user: to });
  const team = e.patch.subteam_id;
  if (team && team !== t.subteam_id && (t.subteams ?? []).some((s) => s.id === team)) out.push({ id: e.id, team });
  return out;
});
/** Null, or who is still missing and why. Call it when the old owner or subteam is back. */
async function sharersBack(list: readonly Sharer[], undone: (id: string) => boolean): Promise<string | null> {
  const bad: string[] = [];
  for (const x of list) {
    const t = taskOf(x.id);
    if (!t || !undone(x.id)) continue;
    if ("user" in x) {
      if (ownerIds(t).includes(x.user)) continue;
      if (!(await pm().addTaskOwner(x.id, x.user))) bad.push(`Undone, but ${personName(x.user)} is not on ${t.title} any more. ${said()}`);
    } else {
      if ((t.subteams ?? []).some((s) => s.id === x.team)) continue;
      if (!(await pm().addTaskSubteam(x.id, x.team))) bad.push(`Undone, but ${pm().subteams.find((s) => s.id === x.team)?.name ?? "the other subteam"} no longer shares ${t.title}. ${said()}`);
    }
  }
  return bad.length ? `${bad[0]}${bad.length > 1 ? ` ${bad.length - 1} more did not come back either.` : ""}` : null;
}

function inverse(t: TaskRow, patch: Partial<TaskRow>): Partial<TaskRow> {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(patch)) out[k] = (t as Record<string, unknown>)[k];
  if ("subteam_id" in patch && !("subsystem_id" in patch)) out.subsystem_id = t.subsystem_id;
  return out as Partial<TaskRow>;
}

/**
 * For a change made somewhere else (Today): what was there before, put back only
 * where what this wrote still stands. Call it right before the write, `wrote()`
 * right after. `undo` answers null, or why nothing was put back.
 */
export function remember(entries: Entry[]): { wrote: () => void; undo: () => Promise<string | null> } {
  const before = entries.flatMap((e) => {
    const t = taskOf(e.id);
    return t ? [{ id: e.id, patch: inverse(t, e.patch) }] : [];
  });
  const co = sharersMoved(entries);
  let command: PmCommand | null = null;
  return {
    wrote: () => {
      command = pm().undoStack[pm().undoStack.length - 1] ?? null;
      if (co.length && command) sharersOf.set(command, co);
    },
    undo: async () => {
      if (offlineNow()) return "Not undone. The server cannot be reached.";
      const still = before.filter((b) => {
        const t = taskOf(b.id) as unknown as Record<string, unknown> | undefined;
        const patch = entries.find((e) => e.id === b.id)!.patch;
        return t && Object.entries(patch).every(([k, v]) => (t[k] ?? null) === (v ?? null));
      });
      if (!still.length) return "Changed since, so it was left alone.";
      for (const e of before) keepDone(e.id, false);
      const named = pm().undoStack.find((c) => c === command);
      if (named) {
        const { applied, skipped, saved } = pm().replay("undo", named);
        if (!applied) return "Changed since, so it was left alone.";
        return (await saved) ? sharersBack(co, (id) => !skipped.some((s) => s.id === id)) : `Not undone. ${said()}`;
      }
      return (await pm().applyTaskPatches(still, { withHistory: false })) ? sharersBack(co, (id) => still.some((s) => s.id === id)) : `Not undone. ${said()}`;
    },
  };
}

/* ---------- milestones, events, the season ---------- */

export type ThingTable = "milestones" | "calendar_events" | "projects";
/** The row as the server has it now, `null` when it is gone. Throws when it could not be read. */
export async function readThing(table: ThingTable, id: string): Promise<Record<string, unknown> | null> {
  const client = pm().client;
  if (!client) throw new Error("Not connected.");
  const { data, error } = await client.schema("pm").from(table).select("*").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return (data as Record<string, unknown> | null) ?? null;
}

const THING_WORD: Record<string, string> = { name: "name", title: "name", target_date: "date", date: "date", type: "kind", description: "notes", all_subteams: "people", subteam_ids: "subteams", type_tags: "tags", recurrence: "repeat", recurrence_end: "end" };
export const thingWord = (k: string): string => THING_WORD[k] ?? k.replace(/_/g, " ");

export interface ThingUndo {
  table: ThingTable;
  id: string;
  /** What the save sent, and what those fields held before. */
  wrote: Record<string, unknown>;
  was: Record<string, unknown>;
  /** Fields that go back together or not at all. */
  pairs?: readonly (readonly string[])[];
  write: (patch: Record<string, unknown>) => Promise<boolean>;
}
let undoingThing = false;
/** Looks at the row on the server first and puts back only what still holds what was saved. Says what happened. */
export async function undoThing(u: ThingUndo): Promise<void> {
  if (undoingThing || !ready()) return;
  undoingThing = true;
  ui().say({ text: "Looking first." });
  try {
    let now: Record<string, unknown> | null;
    try {
      now = await readThing(u.table, u.id);
    } catch {
      return refuse("Not undone. Could not look first, so nothing was changed.", { label: "Undo", run: () => void undoThing(u) });
    }
    if (!now) return refuse("Not undone. It is gone.");
    const { patch, left } = backOf(now, u.wrote, u.was, u.pairs);
    const words = [...new Set(left.map(thingWord))];
    const rest = words.length ? `The ${words.join(" and the ")} ${words.length > 1 ? "were" : "was"} changed since, so ${words.length > 1 ? "they were" : "it was"} left alone.` : "";
    if (!Object.keys(patch).length) return left.length ? refuse(rest) : ui().say({ text: "It is as it was already." });
    if (!(await u.write(patch))) return refuse(`Not undone. ${said()}`, { label: "Undo", run: () => void undoThing(u) });
    ui().say({ text: ["Undone.", rest].filter(Boolean).join(" "), tone: left.length ? "error" : "plain" });
  } finally {
    undoingThing = false;
  }
}

function undoChange(entries: Entry[], before: Entry[], command: unknown, co: readonly Sharer[]) {
  const go = async (): Promise<void | string> => {
    if (!ready()) return "The server cannot be reached. Nothing was changed.";
    for (const e of before) keepDone(e.id, false);
    const named = pm().undoStack.find((c) => c === command);
    if (named) return replayed("undo", named);
    // Something else was done since. Only what still holds what we wrote goes back.
    const still = before.filter((b, i) => {
      const t = taskOf(b.id) as unknown as Record<string, unknown> | undefined;
      return t && Object.entries(entries[i]!.patch).every(([k, v]) => (t[k] ?? null) === (v ?? null));
    });
    if (still.length === 0) return "Changed since, so it was left alone.";
    ui().say({ text: "Changing back." });
    if (!(await pm().applyTaskPatches(still, { withHistory: false }))) return notUndone();
    const missing = await sharersBack(co, (id) => still.some((s) => s.id === id));
    if (missing) return refuse(missing);
    ui().say({ text: "Undone." });
  };
  // Who has it now, not who had it when it was changed.
  if (!reachedIds(before).length) return alone(go);
  askNamed({
    id: `undo:${entries.map((e) => e.id).join(",")}`,
    where: "foot",
    commit: "Change back",
    reached: () => reachedIds(before),
    text: () => <TaskSentence verb="Change back" tasks={tasksOf(entries)} />,
    go,
  });
}

/** Without a line the reason goes to the note. */
function alone(go: () => Promise<void | string>): void {
  void go().then((bad) => { if (bad) refuse(bad); });
}
function notUndone(): string {
  ui().say(null);
  return `Not undone. ${said()}`;
}
/** Undone is said when the server said so. Until then the note says it is under way and offers nothing. */
async function replayed(dir: "undo" | "redo", cmd: PmCommand): Promise<void | string> {
  const co = sharersOf.get(cmd) ?? [];
  const { applied, skipped, saved } = pm().replay(dir, cmd);
  // What was replayed is a new command: it takes along who has to be put back.
  const next = (dir === "undo" ? pm().redoStack : pm().undoStack).at(-1);
  if (applied && co.length && next) sharersOf.set(next, co);
  if (applied) {
    ui().say({ text: dir === "undo" ? "Changing back." : "Changing again." });
    if (!(await saved)) {
      ui().say(null);
      return `${dir === "undo" ? "Not undone." : "Not done again."} ${said()}`;
    }
    const missing = dir === "undo" ? await sharersBack(co, (id) => !skipped.some((s) => s.id === id)) : null;
    if (missing) return refuse(missing);
  }
  report(dir === "undo" ? "Undone." : "Done again.", applied, skipped);
}

function report(text: string, applied: number, skipped: { title: string }[]) {
  if (skipped.length === 0) return ui().say({ text });
  const which = skipped.length === 1 ? `${skipped[0]!.title} was changed since, so it was left alone.` : `${plural(skipped.length, "task")} were changed since, so they were left alone.`;
  ui().say({ text: applied ? `${text} ${which}` : which, tone: applied ? "plain" : "error" });
}

/** Mod Z and Mod Shift Z. Asks first when the task is someone else's. Also for Today. */
export function undoPm(dir: "undo" | "redo" = "undo"): boolean {
  const stack = dir === "undo" ? pm().undoStack : pm().redoStack;
  const cmd = stack[stack.length - 1];
  if (!cmd) return false;
  if (!ready()) return true;
  // The line names this one. It, and nothing that happened since, is what Enter takes back.
  const go = async (): Promise<void | string> => {
    if (!ready()) return "The server cannot be reached. Nothing was changed.";
    const now = dir === "undo" ? pm().undoStack : pm().redoStack;
    if (!now.includes(cmd)) {
      refuse("Something else changed since, so nothing was changed back.");
      return;
    }
    for (const e of cmd.entries) keepDone(e.id, false);
    return replayed(dir, cmd);
  };
  const patches: Entry[] = cmd.entries.map((e) => ({ id: e.id, patch: dir === "undo" ? e.before : e.after }));
  if (!reachedIds(patches).length) {
    alone(go);
    return true;
  }
  askNamed({
    id: `${dir}:${cmd.entries.map((e) => e.id).join(",")}`,
    where: "foot",
    commit: dir === "undo" ? "Change back" : "Change again",
    reached: () => reachedIds(patches),
    text: () => <TaskSentence verb={dir === "undo" ? "Change back" : "Change again"} tasks={tasksOf(patches)} />,
    go,
  });
  return true;
}

/* ---------- the verbs ---------- */

type Where = { where?: "foot" | "pane" };

export function setStatus(tasks: readonly TaskRow[], status: TaskStatus, w: Where = {}): void {
  const list = tasks.filter((t) => t.status !== status);
  if (!list.length) return;
  const one = list.length === 1 ? list[0]! : null;
  change(list.map((t) => ({ id: t.id, patch: { status } })), {
    ...w,
    commit: status === "done" ? (one ? "Mark done" : `Mark ${list.length} done`) : `Set ${one ? "" : `${list.length} `}to ${STATUS_WORD[status]}`,
    done: one ? `${one.title}: ${STATUS_WORD[status].toLowerCase()}.` : `${plural(list.length, "task")}: ${STATUS_WORD[status].toLowerCase()}.`,
  });
}

/** Mod Enter and the ring. Not done returns to In progress, the state it most likely had. */
export function toggleDone(tasks: readonly TaskRow[], w: Where = {}): void {
  if (tasks.every((t) => t.status === "done")) setStatus(tasks, "in_progress", w);
  else setStatus(tasks.filter((t) => t.status !== "done"), "done", w);
}

export function setOwner(tasks: readonly TaskRow[], ownerId: string | null, w: Where = {}): void {
  const list = tasks.filter((t) => t.owner_id !== ownerId);
  if (!list.length) return;
  const one = list.length === 1 ? list[0]! : null;
  const who = ownerId ? personName(ownerId) : null;
  const mine = ownerId === me();
  const commit = who === null ? "Leave without an owner" : mine ? (one ? "Take it" : `Take ${list.length}`) : `Give ${one ? "" : `${list.length} `}to ${firstName(who)}`;
  // Changing the owner drops the one who had it; co-owners stay. As it is when the line is read.
  const dropped = () => [...new Set(list.map((t) => taskOf(t.id)?.owner_id).filter((id): id is string => !!id && id !== ownerId && id !== me()))];
  change(list.map((t) => ({ id: t.id, patch: { owner_id: ownerId } })), {
    ...w,
    commit,
    sentence: () => one ? (
      <>
        {who === null ? <>Leave <b className="nx-b6">{one.title}</b> without an owner.</> : mine ? <>Take <b className="nx-b6">{one.title}</b>.</> : <>Give <b className="nx-b6">{one.title}</b> to {who}.</>}
        {dropped().length > 0 && <> {nameList(dropped().map(personName))} no longer {dropped().length === 1 ? "has" : "have"} it.</>}
      </>
    ) : (
      <>
        {who === null ? `Leave these ${list.length} without an owner.` : `Give these ${list.length} to ${who}.`}
        <TaskLines tasks={list} />
      </>
    ),
    done: one ? (who === null ? `${one.title} has no owner.` : mine ? `${one.title} is yours.` : `${one.title} is ${who}'s.`) : who === null ? `${plural(list.length, "task")} without an owner.` : `${plural(list.length, "task")} given to ${who}.`,
  });
}

/** Any other field, one or many. */
export function setField(tasks: readonly TaskRow[], patch: Partial<TaskRow>, words: { commit: string; done: string; sentence?: () => ReactNode }, w: Where & { then?: () => void; settled?: (ok: boolean) => void; cancelled?: () => void } = {}): void {
  change(tasks.map((t) => ({ id: t.id, patch })), { ...w, ...words });
}

/** Puts a trial up. What comes back takes down that one and no other: by then another task's may be up. */
function putTrial(t: Trial): () => void {
  ui().setTrial(t);
  return () => {
    if (ui().trial === t) ui().setTrial(null);
  };
}

const MOVE = "Move it";
/**
 * `task` is the task as it was when the dates were begun (a drag, the keys, the Dates box). Only an end
 * that was moved is sent: the other may have been changed by somebody meanwhile.
 */
export function setDates(task: TaskRow, start: string | null, due: string | null, w: Where & { cascade?: boolean } = {}): void {
  // Moved with the keys a moment ago: another task's is sent first, this one's is what this replaces.
  if (!dropNudge(task.id)) flushNudge();
  // A question about its dates that is still open asks about older ones.
  if (ui().reach?.id === `change:${task.id}:${MOVE}`) ui().closeReach();
  const off = () => {
    if (ui().trial?.id === task.id) ui().setTrial(null);
  };
  if (start === task.start_date && due === task.due_date) return off();
  if (start && due && due < start) {
    off();
    return refuse("It cannot be due before it starts.");
  }
  const patch: Partial<TaskRow> = {};
  if (start !== task.start_date) patch.start_date = start;
  if (due !== task.due_date) patch.due_date = due;
  const now = { ...(taskOf(task.id) ?? task), ...patch };
  if (now.start_date && now.due_date && now.due_date < now.start_date) {
    off();
    return refuse("Not moved. Its dates were changed meanwhile, and now it would be due before it starts.");
  }
  const words = spanText(now.start_date, now.due_date);
  // Until the line is answered the bar stays where it was dropped, and nothing is saved.
  const clear = putTrial({ id: task.id, start: now.start_date, due: now.due_date, ghosts: [], live: false, base: task });
  change([{ id: task.id, patch }], {
    where: w.where,
    commit: MOVE,
    sentence: () => <>Move <b className="nx-b6">{task.title}</b> to {words}.</>,
    done: `${task.title}: ${words}.`,
    cancelled: clear,
    then: () => {
      clear();
      if (w.cascade !== false && patch.due_date) tooEarly(task.id);
    },
  });
}

/** What would have to move if this task ended `due`. Only what the plan did not already break is news. */
export function ghostsFor(taskId: string, due: string | null): Shift[] {
  return ghostCascade(pm().tasks, pm().dependencies, taskId, due);
}

/** The milestone the last of the shifted work no longer makes, and by how many days. */
export function pastMilestone(shifts: readonly Shift[], today: string): { name: string; days: number; task: TaskRow } | null {
  let worst: { name: string; days: number; task: TaskRow } | null = null;
  const next = ahead(pm().milestones, today);
  for (const s of shifts) {
    const t = taskOf(s.id);
    if (!t?.due_date || !s.due) continue;
    const m = next.find((x) => t.due_date! <= x.target_date.slice(0, 10));
    if (!m) continue;
    const over = daysBetween(m.target_date.slice(0, 10), s.due);
    if (over > 0 && (!worst || over > worst.days)) worst = { name: m.name, days: over, task: t };
  }
  return worst;
}
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86_400_000);

/** After a drop: what now starts too early, whose it is, and what to do about it. */
export function tooEarly(taskId: string, asked: ReadonlySet<string> = new Set()): void {
  const task = taskOf(taskId);
  if (!task?.due_date) return;
  const shifts = ghostsFor(taskId, task.due_date);
  if (!shifts.length) return;
  const all = shifts.map((s) => ({ s, t: taskOf(s.id)! })).filter((x) => x.t);
  const mine = all.filter(({ t }) => ownerIds(t).length === 0 || ownerIds(t).every((id) => id === me()));
  const theirs = all.filter((x) => !mine.includes(x));
  const past = pastMilestone(shifts, dayOf());
  const clear = putTrial({ id: taskId, start: task.start_date, due: task.due_date, ghosts: shifts, live: false });
  const shift = (list: typeof all) => list.map(({ s }) => ({ id: s.id, patch: { start_date: s.start, ...(s.due ? { due_date: s.due } : {}) } as Partial<TaskRow> }));
  const names = [...new Set(theirs.flatMap(({ t }) => ownerIds(t)).filter((id) => id !== me()))].map(personName);
  // One question per person, on the first of theirs: a comment lands on one task.
  const asks = [...new Map(theirs.map((x) => [x.t.owner_id ?? ownerIds(x.t)[0] ?? "", x] as const)).entries()].filter(([id]) => id && id !== me() && !asked.has(id)).slice(0, 4);
  const list = (
    <TaskLines
      tasks={all.map((x) => x.t)}
      right={(t) => {
        const s = shifts.find((x) => x.id === t.id)!;
        return spanText(s.start, s.due);
      }}
    />
  );
  const text = (
    <>
      <b className="nx-b6">{plural(all.length, "task")} now {all.length === 1 ? "starts" : "start"} too early.</b>
      {past && <> {past.task.title} would end {plural(past.days, "day")} past {past.name}.</>}
      {list}
    </>
  );
  const moveMine = mine.length > 0;
  ui().openReach({
    id: `early:${taskId}`,
    where: "foot",
    text,
    commit: moveMine ? (mine.length === all.length ? (all.length === 1 ? "Move it" : `Move all ${all.length}`) : `Move ${mine.length} of mine`) : `Move ${plural(all.length, "task")}...`,
    extra: theirs.length > 0 && (
      <div className="nx-pj-also">
        {asks.map(([id, { t, s }]) => (
          <Button key={id} small data-tip={t.title.length > 34 ? t.title : undefined} onClick={() => {
            ui().setTrial(null);
            useUi.setState({ reach: null });
            // Answered or not, the list of what would move comes back: the others are still to be asked.
            ask(t, `Can this move to ${spanText(s.start, s.due)}? ${task.title} now ends ${spanText(null, task.due_date)}.`, "foot", (sent) => setTimeout(() => ui().reach === null && tooEarly(taskId, sent ? new Set([...asked, id]) : asked), 0));
          }}>
            Ask {firstName(personName(id))} about {t.title.length > 34 ? `${t.title.slice(0, 32).trimEnd()}...` : `${t.title}...`}
          </Button>
        ))}
        {moveMine && (
          <Command onClick={() => { useUi.setState({ reach: null }); clear(); moveOthers(all, shift, names, taskId); }}>
            Move all {all.length}...
          </Command>
        )}
      </div>
    ),
    onCancel: clear,
    run: () => {
      if (!moveMine) {
        clear();
        // The line for other people's tasks names them and is answered on its own.
        setTimeout(() => moveOthers(all, shift, names, taskId), 0);
        return;
      }
      clear();
      const rest = theirs.length;
      change(shift(mine), {
        commit: "Move",
        done: `Moved ${plural(mine.length, "task")}.`,
        then: () => rest > 0 && setTimeout(() => tooEarly(taskId), 0),
      });
    },
  });
}

function moveOthers(all: { s: Shift; t: TaskRow }[], shift: (l: { s: Shift; t: TaskRow }[]) => Entry[], names: string[], _from: string) {
  change(shift(all), {
    commit: `Move ${plural(all.length, "task")}`,
    sentence: () => (
      <>
        Move these {all.length}.
        <TaskLines tasks={all.map((x) => x.t)} right={(t) => { const s = all.find((x) => x.t.id === t.id)!.s; return spanText(s.start, s.due); }} />
      </>
    ),
    done: `Moved ${plural(all.length, "task")}.${names.length ? "" : ""}`,
  });
}

/* ---------- ask ---------- */

/** A comment on the task. It posts in the team Slack; there is no answer state to show. */
export function ask(task: TaskRow, words?: string, where: "foot" | "pane" = "foot", after?: (sent: boolean) => void): void {
  const who = personName(task.owner_id ?? ownerIds(task)[0]);
  const key = `pm:ask:${task.id}`;
  if (words && !readDraft(key)) writeDraft(key, words);
  ui().openReach({
    id: `ask:${task.id}`,
    where,
    text: <>Ask {who} about <b className="nx-b6">{task.title}</b>. <span className="nx-q">Adds a comment there. Posts in the team Slack.</span></>,
    commit: "Ask",
    field: { label: "What do you need?", draftKey: key, required: "Write what you need." },
    onCancel: after && (() => after(false)),
    run: async (text) => {
      const bad = await comment(task.id, text);
      if (bad) return bad;
      after?.(true);
      ui().say({ text: `Asked on ${task.title}.` });
    },
  });
}

const tryKey = (taskId: string) => `pm:try:${taskId}`;
interface Try { id: string; body: string }
const readTry = (taskId: string): Try | null => {
  try {
    const t = JSON.parse(readDraft(tryKey(taskId)) || "null") as Try | null;
    return t && typeof t.id === "string" && typeof t.body === "string" ? t : null;
  } catch {
    return null;
  }
};
/** The comment a lost answer was about: its words when it is there, null when it is not. */
async function arrived(id: string): Promise<string | null | "unread"> {
  try {
    const { data, error } = await pm().client!.schema("pm").from("task_comments").select("id,body").eq("id", id).maybeSingle();
    return error ? "unread" : data ? `=${(data as { body: string }).body}` : null;
  } catch {
    return "unread";
  }
}
export const MAYBE_SENT = "No answer from the server. It may or may not have gone. Your words are kept; posting again cannot make a second one.";
const DID_ARRIVE = "The first try did arrive, with the words it had then. It is on the task. What is here now was not posted.";

/**
 * Posts a comment. Resolves to the reason when it was refused: the caller keeps the words.
 * Every post tells the team Slack, so one that got no answer keeps its id until it has
 * one: the next try meets the first one's key instead of making a second comment.
 */
export async function comment(taskId: string, words: string): Promise<string | null> {
  const body = words.trim();
  const before = readTry(taskId);
  if (offlineNow()) return before ? MAYBE_SENT : "The server cannot be reached. Your words are kept.";
  /** Null: it is there as typed. */
  const there = async (id: string): Promise<string | null | undefined> => {
    const r = await arrived(id);
    if (r === "unread") return MAYBE_SENT;
    if (r === null) return undefined;
    writeDraft(tryKey(taskId), "");
    readPmWorkspaceState().refresh();
    return r === `=${body}` ? null : DID_ARRIVE;
  };
  if (before) {
    const r = await there(before.id);
    if (r !== undefined) return r;
  }
  const id = before?.id ?? crypto.randomUUID();
  writeDraft(tryKey(taskId), JSON.stringify({ id, body } satisfies Try));
  const ok = await pm().addComment({ id, task_id: taskId, author_id: me(), body, kind: "general", created_at: new Date().toISOString() });
  if (ok) {
    writeDraft(tryKey(taskId), "");
    return null;
  }
  const why = said();
  if (/it already exists/i.test(why)) {
    const r = await there(id);
    return r === undefined ? MAYBE_SENT : r;
  }
  if (isUnreached(why) || /\b50[24]\b|gateway|timed out/i.test(why)) return MAYBE_SENT;
  writeDraft(tryKey(taskId), "");
  return why;
}

/* ---------- waiting on ---------- */

/** `successor` waits on `predecessor`. Silent: nobody is told. */
export function addWaiting(predecessorId: string, successorId: string): void {
  if (!mayEdit() || !ready()) return;
  const a = taskOf(predecessorId);
  const b = taskOf(successorId);
  if (!a || !b) return;
  if (pm().dependencies.some((d) => d.predecessor_id === a.id && d.successor_id === b.id)) return;
  const loop = wouldCreateCycle(pm().dependencies, a.id, b.id);
  if (loop) {
    const names = loop.slice(0, -1).map((id) => taskOf(id)?.title ?? "a task");
    return refuse(a.id === b.id ? "A task cannot wait on itself." : `Waiting would run in a circle: ${names.join(", then ")}.`);
  }
  const run = pm().addDependency({ predecessor_id: a.id, successor_id: b.id, dep_type: "FS", lag_days: 0 });
  ui().say({ text: `${b.title} waits on ${a.title}.`, action: { label: "Undo", run: () => removeWaiting(a.id, b.id, true) } });
  void run.then((ok) => !ok && refuse(`Not saved. ${said()}`));
}

export function removeWaiting(predecessorId: string, successorId: string, undoing = false): void {
  if (!mayEdit() || !ready()) return;
  const a = taskOf(predecessorId);
  const b = taskOf(successorId);
  const dep = pm().dependencies.find((d) => d.predecessor_id === predecessorId && d.successor_id === successorId);
  if (!dep) return;
  const run = pm().removeDependency(predecessorId, successorId);
  if (undoing) {
    ui().say({ text: "Changing back." });
    void run.then((ok) => (ok ? ui().say({ text: "Undone." }) : refuse(`Not undone. ${said()}`)));
    return;
  }
  ui().say({
    text: `${b?.title ?? "It"} no longer waits on ${a?.title ?? "it"}.`,
    action: { label: "Undo", run: () => void (ready() && pm().addDependency(dep).then((ok) => (ok ? ui().say({ text: "Undone." }) : refuse(`Not undone. ${said()}`)))) },
  });
  void run.then((ok) => !ok && refuse(`Not saved. ${said()}`));
}

/* ---------- co-owners, subteams, links, comments ---------- */

const inverseNote = (text: string, run: Promise<boolean>, undo: () => Promise<boolean>) => {
  ui().say({ text, action: { label: "Undo", run: () => void (ready() && undo().then((ok) => (ok ? ui().say({ text: "Undone." }) : refuse(`Not undone. ${said()}`)))) } });
  void run.then((ok) => !ok && refuse(`Not saved. ${said()}`));
};

export function addCoOwner(task: TaskRow, userId: string): void {
  if (!mayEdit() || !ready()) return;
  const go = () => inverseNote(`${personName(userId)} is on ${task.title} too.`, pm().addTaskOwner(task.id, userId), () => pm().removeTaskOwner(task.id, userId));
  if (userId === me()) return go();
  ui().openReach({
    id: `co:${task.id}:${userId}`,
    where: "pane",
    text: <>Put {personName(userId)} on <b className="nx-b6">{task.title}</b> too. <span className="nx-q">It shows in their tasks.</span></>,
    commit: "Add",
    run: () => void (ready() && go()),
  });
}
export function removeCoOwner(task: TaskRow, userId: string): void {
  if (!mayEdit() || !ready()) return;
  const go = () => inverseNote(`${personName(userId)} is no longer on ${task.title}.`, pm().removeTaskOwner(task.id, userId), () => pm().addTaskOwner(task.id, userId));
  if (userId === me()) return go();
  ui().openReach({
    id: `unco:${task.id}:${userId}`,
    where: "pane",
    text: <>Take {personName(userId)} off <b className="nx-b6">{task.title}</b>. <span className="nx-q">It leaves their tasks.</span></>,
    commit: "Take off",
    run: () => void (ready() && go()),
  });
}

export function addSubteam(task: TaskRow, subteamId: string): void {
  if (!mayEdit() || !ready()) return;
  const name = pm().subteams.find((s) => s.id === subteamId)?.name ?? "The subteam";
  inverseNote(`${name} shares ${task.title}.`, pm().addTaskSubteam(task.id, subteamId), () => pm().removeTaskSubteam(task.id, subteamId));
}
export function removeSubteam(task: TaskRow, subteamId: string): void {
  if (!mayEdit() || !ready()) return;
  const name = pm().subteams.find((s) => s.id === subteamId)?.name ?? "The subteam";
  inverseNote(`${name} no longer shares ${task.title}.`, pm().removeTaskSubteam(task.id, subteamId), () => pm().addTaskSubteam(task.id, subteamId));
}
/** Which subteam leads a task. Announced; the subsystem of the old one cannot stay. */
export function leadBy(task: TaskRow, subteamId: string, keepOld: boolean): void {
  if (!mayEdit() || !ready() || subteamId === task.subteam_id) return;
  const to = pm().subteams.find((s) => s.id === subteamId);
  if (!to) return;
  const clears = task.subsystem && task.subsystem.subteam_id !== subteamId ? task.subsystem.name : null;
  ui().openReach({
    id: `lead:${task.id}:${subteamId}`,
    where: "pane",
    text: (
      <>
        {keepOld ? <>{to.name} leads <b className="nx-b6">{task.title}</b>. {task.subteam?.name} still shares it.</> : <>Move <b className="nx-b6">{task.title}</b> from {task.subteam?.name} to {to.name}.</>}
        {clears && <> Its subsystem, {clears}, is cleared.</>} <span className="nx-q">Posts in the team Slack.</span>
      </>
    ),
    commit: keepOld ? `Let ${to.name} lead` : `Move to ${to.name}`,
    run: async () => {
      if (!ready()) return "The server cannot be reached. Nothing was changed.";
      const ok = keepOld
        ? (await pm().setPrimarySubteam(task.id, subteamId)) && (clears ? await pm().updateTask(task.id, { subsystem_id: null }, { withHistory: false }) : true)
        : await pm().reassignPrimarySubteam(task.id, subteamId);
      if (!ok) return said();
      ui().say({ text: keepOld ? `${to.name} leads ${task.title}.` : `${task.title} is ${to.name}'s.` });
    },
  });
}

export async function addLink(taskId: string, url: string, label: string | null): Promise<string | null> {
  if (offlineNow()) return "The server cannot be reached. Your words are kept.";
  const id = crypto.randomUUID();
  const ok = await pm().addLink({ id, task_id: taskId, url, label, created_at: new Date().toISOString(), created_by: me() });
  if (!ok) return said();
  ui().say({ text: "Link added.", action: { label: "Undo", run: () => void (ready() && pm().deleteLink(id).then((ok) => (ok ? ui().say({ text: "Undone." }) : refuse(`Not undone. ${said()}`)))) } });
  return null;
}
export function removeLink(id: string): void {
  if (!mayEdit() || !ready()) return;
  const link = pm().links.find((l) => l.id === id);
  if (!link) return;
  inverseNote("Link removed.", pm().deleteLink(id), () => pm().addLink(link));
}
/** The server posts every comment that is added in the team Slack, one that comes back too. So putting it back asks. */
export function removeComment(id: string): void {
  if (!ready()) return;
  const c = pm().comments.find((x) => x.id === id);
  if (!c) return;
  ui().say({ text: "Comment removed.", action: { label: "Put it back...", run: () => putCommentBack(c) } });
  void pm().deleteComment(id).then((ok) => !ok && refuse(`Not saved. ${said()}`));
}
function putCommentBack(c: ReturnType<typeof pm>["comments"][number]): void {
  const task = taskOf(c.task_id);
  if (!task) return refuse("The task is gone, so the comment was not put back.");
  ui().openReach({
    id: `comment:${c.id}`,
    where: "foot",
    text: <>Put your comment on <b className="nx-b6">{task.title}</b> back. <span className="nx-q">It posts in the team Slack again.</span></>,
    commit: "Put it back",
    run: async () => {
      if (!ready()) return "The server cannot be reached. Nothing was changed.";
      if (pm().comments.some((x) => x.id === c.id)) return void ui().say({ text: "It is there already." });
      if (!(await pm().addComment(c))) return `Not put back. ${said()}`;
      ui().say({ text: "The comment is back." });
    },
  });
}

/* ---------- delete ---------- */

/** Nothing can bring a task back, so this is the one that asks in a dialog. */
/**
 * A copy of the task and every subtask under it, saved one after another (a
 * parent before its children), all Not started. Undo deletes the copies while
 * nobody has changed them.
 */
export async function duplicateTask(task: TaskRow): Promise<void> {
  const why = whyNotCreate(rights);
  if (why) return refuse(why);
  if (!ready()) return;
  const plan = duplicatePlan(task, pm().tasks);
  if (!plan) return refuse(`It has more than ${DUPLICATE_MAX} tasks under it. Copy a smaller part.`);
  const copies: TaskRow[] = [];
  let failed = false;
  for (const t of plan) {
    // Others are told of their copies as of any new task.
    const saved = await pm().addTask(t, {
      extraSubteamIds: (t.subteams ?? []).map((x) => x.id).filter((id) => id !== t.subteam_id),
      onPartial: (committed) => copies.push(committed),
    });
    if (!saved) {
      failed = true;
      break;
    }
    copies.push(t);
  }
  const made = copies.length;
  const top = plan[0]!;
  if (!made) return refuse(`Not copied. ${lastError()}`);
  ui().select({ ids: new Set([top.id]), anchor: top.id, lead: top.id, hand: true });
  useUi.setState({ fresh: top.id });
  ui().say({
    text: failed ? `Copied ${made} of ${plan.length}. ${said()}` : plan.length === 1 ? `${top.title} added.` : `${top.title} added, with ${plural(plan.length - 1, "subtask")}.`,
    tone: failed ? "error" : undefined,
    action: {
      label: "Undo",
      run: () => {
        if (!ready()) return;
        // Only what was made, exactly as made: anything changed or added since is somebody's work.
        const no = duplicateUndoWhyNot(copies, pm().tasks, pm().comments, pm().links, pm().dependencies, pm().buildRecords);
        if (no) return refuse(no);
        void pm().deleteTaskTree(top.id).then((gone) => ui().say(gone ? { text: "Undone." } : { text: `Not undone. ${said()}`, tone: "error" }));
      },
    },
  });
}

export function askDelete(tasks: readonly TaskRow[]): void {
  const why = tasks.map((t) => whyNotDelete(rights, t)).find((w) => w) ?? null;
  if (why) return refuse(why);
  if (!ready()) return;
  ui().setDeleting({ ids: tasks.map((t) => t.id) });
}
