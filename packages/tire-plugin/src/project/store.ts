// The open project, what is selected, and the automatic changelog. Every
// change goes through `mutate`, which stamps modified times and records the
// change; quick repeated edits to one item merge into one changelog entry.

import { useSyncExternalStore } from "react";
import type { RawTable } from "@helios/tire-core";
import type { BlockKind, ChangeEntry, ChangeKind, ItemBase, Selection, TireProject } from "./types";
import { HISTORY_LIMIT, keepDisplay, type HistoryEntry } from "./history";
import { LIST_KEY } from "./types";

let seq = 0;
export const uid = (p: string) => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;

export function emptyProject(name = "Untitled tire project"): TireProject {
  const now = Date.now();
  return {
    format: "tirelab",
    version: 2,
    id: uid("prj"),
    meta: { name, tire: "", size: "", rim: "", compound: "", testSource: "", owner: "", description: "", tags: [], vehicle: null, created: now, modified: now },
    datasets: [],
    collections: [],
    models: [],
    fits: [],
    plots: [],
    compares: [],
    changelog: [{ id: uid("chg"), at: now, kind: "create", item: null, summary: "Created the project" }],
  };
}

interface UiState {
  project: TireProject;
  selection: Selection;
  dirty: boolean;
  fileName: string | null;
  /** Steps back and forward, newest last (memory only: gone when the add-on closes). */
  past: HistoryEntry[];
  future: HistoryEntry[];
  /** One-line message for the note bar. */
  note: { text: string; tone: "info" | "warn" | "error" } | null;
}

let st: UiState = { project: emptyProject(), selection: { kind: "project" }, dirty: false, fileName: null, past: [], future: [], note: null };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export const getUi = (): UiState => st;
export const getProject = (): TireProject => st.project;

export function useUi<T>(sel: (s: UiState) => T): T {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => sel(st),
  );
}
export const useProject = <T,>(sel: (p: TireProject) => T): T => useUi((s) => sel(s.project));

function setUi(patch: Partial<UiState>) {
  st = { ...st, ...patch };
  emit();
}

export function select(selection: Selection): void {
  setUi({ selection });
}

export function setNote(text: string | null, tone: "info" | "warn" | "error" = "info"): void {
  setUi({ note: text ? { text, tone } : null });
}

/** Replace the whole project (open / new / restore). With `undoable`, undo brings the replaced one back. */
export function loadProject(p: TireProject, fileName: string | null, dirty = false, undoable?: string): void {
  const past = undoable ? [...st.past, { project: st.project, label: undoable, item: null, file: { fileName: st.fileName, dirty: st.dirty } }].slice(-HISTORY_LIMIT) : [];
  groupOpen = false;
  st = { ...st, project: p, selection: { kind: "project" }, dirty, fileName, past, future: [] };
  emit();
}

/** Put loaded columns back into data sets that lost them, by id, in every undo step too (or undo would
 *  drop them again). Not an edit: nothing is logged and the project stays as edited as it was. */
export function fillData(raws: Map<string, RawTable["columns"]>): void {
  const fill = (p: TireProject): TireProject =>
    p.datasets.some((d) => !d.raw.columns.length && raws.has(d.id))
      ? { ...p, datasets: p.datasets.map((d) => (!d.raw.columns.length && raws.has(d.id) ? { ...d, raw: { ...d.raw, columns: raws.get(d.id)! } } : d)) }
      : p;
  const steps = (h: HistoryEntry[]) => h.map((e) => ({ ...e, project: fill(e.project) }));
  st = { ...st, project: fill(st.project), past: steps(st.past), future: steps(st.future) };
  emit();
}

export function markSaved(fileName: string): void {
  setUi({ dirty: false, fileName });
}

// ── changes ────────────────────────────────────────────────────────────────

export type ItemRef = NonNullable<ChangeEntry["item"]>;

export function refOf(kind: BlockKind, item: Pick<ItemBase, "id" | "name">): ItemRef {
  return { kind, id: item.id, name: item.name };
}

export interface Change {
  kind: ChangeKind;
  item?: ItemRef | null;
  summary?: string;
  /** Edited fields: entries for the same item within a minute merge. */
  fields?: string[];
}

const MERGE_MS = 60_000;

const ACTION = /^(added|removed|moved) /;

/** "Edited PDY1, PKY1" — action phrases ("added step …") are listed as they are. */
function editSummary(fields: string[]): string {
  const list = (xs: string[]) => xs.slice(0, 8).join(", ") + (xs.length > 8 ? ` and ${xs.length - 8} more` : "");
  const acts = fields.filter((f) => ACTION.test(f));
  const edits = fields.filter((f) => !ACTION.test(f));
  const parts = [...(acts.length ? [list(acts)] : []), ...(edits.length ? [`edited ${list(edits)}`] : [])].join("; ");
  return parts.charAt(0).toUpperCase() + parts.slice(1);
}

function logChange(log: ChangeEntry[], c: Change, now: number): ChangeEntry[] {
  const last = log[log.length - 1];
  const item = c.item ?? null;
  if (c.kind === "edit" && c.fields && last && last.kind === "edit" && last.fields && now - last.at < MERGE_MS && (last.item?.id ?? null) === (item?.id ?? null)) {
    const fields = [...new Set([...last.fields, ...c.fields])];
    return [...log.slice(0, -1), { ...last, at: now, item: item ?? last.item, fields, summary: editSummary(fields) }];
  }
  const summary = c.summary ?? (c.fields ? editSummary(c.fields) : "Changed");
  return [...log, { id: uid("chg"), at: now, kind: c.kind, item, summary, ...(c.fields ? { fields: c.fields } : {}) }];
}

// Changes made in one go (a click that adds a model and a fit result) are one
// step back: the group closes once the code handling the click has finished.
let groupOpen = false;

function remember(label: string, item: ItemRef | null): HistoryEntry[] {
  if (groupOpen && st.past.length) {
    const top = st.past[st.past.length - 1];
    return [...st.past.slice(0, -1), { ...top, label, item: item ?? top.item }];
  }
  groupOpen = true;
  queueMicrotask(() => (groupOpen = false));
  return [...st.past, { project: st.project, label, item }].slice(-HISTORY_LIMIT);
}

/** Apply a change to the project and record it. */
export function mutate(change: Change, fn: (p: TireProject) => TireProject): void {
  const now = Date.now();
  const next = fn(st.project);
  const text = change.summary ?? (change.fields ? editSummary(change.fields) : "Changed");
  st = {
    ...st,
    past: remember(change.summary || !change.item ? text : `${text} on “${change.item.name}”`, change.item ?? null),
    future: [],
    dirty: true,
    project: { ...next, meta: { ...next.meta, modified: now }, changelog: logChange(next.changelog, change, now) },
  };
  emit();
}

/** Change display state (log views): marks the project edited, no changelog entry. */
export function mutateQuiet(fn: (p: TireProject) => TireProject): void {
  st = { ...st, dirty: true, project: fn(st.project) };
  emit();
}

/** Record something that didn't change project content (export, save). */
export function logOnly(change: Change): void {
  st = { ...st, project: withEntry(st.project, change) };
  emit();
}

/** The project with one more changelog entry. */
export const withEntry = (p: TireProject, change: Change): TireProject => ({ ...p, changelog: logChange(p.changelog, change, Date.now()) });

// ── item helpers ───────────────────────────────────────────────────────────

type ListOf<K extends BlockKind> = TireProject[(typeof LIST_KEY)[K]];
type ItemOf<K extends BlockKind> = ListOf<K>[number];

export function itemsOf<K extends BlockKind>(p: TireProject, kind: K): ItemOf<K>[] {
  return p[LIST_KEY[kind]] as ItemOf<K>[];
}

export function findItem<K extends BlockKind>(p: TireProject, kind: K, id: string | null | undefined): ItemOf<K> | undefined {
  if (!id) return undefined;
  return itemsOf(p, kind).find((x) => x.id === id);
}

/** Update one item in place (stamps `modified`). */
export function patchItem<K extends BlockKind>(p: TireProject, kind: K, id: string, fn: (it: ItemOf<K>) => ItemOf<K>): TireProject {
  const key = LIST_KEY[kind];
  const list = (p[key] as ItemBase[]).map((x) => (x.id === id ? { ...(fn(x as ItemOf<K>) as ItemBase), modified: Date.now() } : x));
  return { ...p, [key]: list };
}

export function addItem<K extends BlockKind>(p: TireProject, kind: K, item: ItemOf<K>): TireProject {
  const key = LIST_KEY[kind];
  return { ...p, [key]: [...(p[key] as ItemBase[]), item] };
}

/** Unique name within a list: "Collection", "Collection 2", … */
export function uniqueName(existing: { name: string }[], base: string): string {
  const names = new Set(existing.map((x) => x.name));
  if (!names.has(base)) return base;
  for (let i = 2; ; i++) if (!names.has(`${base} ${i}`)) return `${base} ${i}`;
}

export function base(id: string, name: string): ItemBase {
  const now = Date.now();
  return { id, name, notes: "", created: now, modified: now };
}

// ── undo and redo ──────────────────────────────────────────────────────────

function step(from: "past" | "future", verb: "Undid" | "Redid"): string | null {
  const to = from === "past" ? "future" : "past";
  const e = st[from][st[from].length - 1];
  if (!e) return null;
  const now = Date.now();
  const back: HistoryEntry = { project: st.project, label: e.label, item: e.item, ...(e.file ? { file: { fileName: st.fileName, dirty: st.dirty } } : {}) };
  let project: TireProject;
  if (e.file) project = e.project; // another project altogether, with its own changelog
  else {
    const p = keepDisplay(e.project, st.project);
    // The changelog is a record of what happened, so it only ever grows.
    const change: Change = { kind: "edit", item: e.item, summary: `${verb}: ${e.label}` };
    project = { ...p, meta: { ...p.meta, modified: now }, changelog: logChange(st.project.changelog, change, now) };
  }
  const has = (r: { kind: string; id?: string }) => !!r.id && itemsOf(project, r.kind as BlockKind).some((x) => x.id === r.id);
  const sel = st.selection;
  const selection: Selection = e.item && has(e.item) ? { kind: e.item.kind, id: e.item.id } : "id" in sel && !has(sel) ? { kind: "project" } : sel;
  groupOpen = false;
  st = {
    ...st,
    project,
    selection,
    dirty: e.file ? e.file.dirty : true,
    fileName: e.file ? e.file.fileName : st.fileName,
    [from]: st[from].slice(0, -1),
    [to]: [...st[to], back],
    note: { text: `${verb}: ${e.label}`, tone: "info" },
  };
  emit();
  return e.label;
}

/** Step back over the last change. Returns what it was, or null when there is nothing to undo. */
export const undo = (): string | null => step("past", "Undid");
export const redo = (): string | null => step("future", "Redid");
