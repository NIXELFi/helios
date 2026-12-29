/* What is on screen in Logs: which laps, which layout, which zoom. The runs are in lib/logs. */
import { createStore } from "zustand/vanilla";
import { useStore } from "zustand";
import { useMemo, useSyncExternalStore } from "react";
import { lapIndexAt, type LapRef, type LapSelection, type ViewState } from "@helios/lib";
import { logs, useLogs } from "../../lib/logs/logs-store";
import { autoPick, countedByTime, validRef } from "../../lib/logs/lap-selection";
import type { LoadedSession } from "../../lib/session";
import { stepToLapBoundary } from "../../lib/lap-step";
import { axisOf, type Axis, type AxisMode } from "./compute/axis";
import { subjectOf, type Subject } from "./compute/lap";
import type { MenuItem } from "../kit";
import { durationText } from "./names";
import { CURRENT_KEY, builtins, freeLabel, insertPane, loadLayouts, paneId, saveLayouts, type Layout, type Pane, type WidgetPane } from "./layouts";

export type StageTab = "findings" | "corners" | "gg";
export type PanelTab = "run" | "channel" | "math";
export type MapColor = "gap" | "speed" | "pedals" | { channel: string };

export interface UiState {
  layouts: Layout[];
  layoutId: string;
  /** The whole run instead of one lap. */
  whole: boolean;
  /** The run laid over a whole run, by the run it is laid over. Both are whole. */
  wholeRefs: Record<string, string>;
  axis: AxisMode;
  /** null: by the height of the window. */
  fold: boolean | null;
  sun: boolean;
  skim: boolean;
  tab: StageTab;
  mapColor: MapColor;
  mapLabels: boolean;
  sectors: number;
  panel: boolean;
  panelTab: PanelTab;
  /** Selected pane, for the keyboard and the details. */
  pane: string | null;
  /** The channel whose details are shown when it is not the pane's own. */
  channelId: string | null;
  finding: string | null;
  /** Picking a start line on the map. */
  picking: boolean;
  /** The line under the traces where a moment is named. */
  naming: number | null;
  /** Math channel being edited, by position. */
  mathAt: number | null;
  /** Storage was full: said once, in the place. */
  unsaved: boolean;
}

const PREFS_KEY = "helios.logs.view.v1";
type Prefs = Pick<UiState, "axis" | "fold" | "sun" | "skim" | "mapColor" | "mapLabels" | "sectors" | "panelTab">;

function loadPrefs(): Prefs {
  const d: Prefs = { axis: "distance", fold: null, sun: false, skim: true, mapColor: "gap", mapLabels: true, sectors: 3, panelTab: "run" };
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "null") as Partial<Prefs> | null;
    if (!p) return d;
    return {
      axis: p.axis === "time" ? "time" : "distance",
      fold: typeof p.fold === "boolean" ? p.fold : null,
      sun: p.sun === true,
      skim: p.skim !== false,
      mapColor: p.mapColor === "speed" || p.mapColor === "pedals" || (typeof p.mapColor === "object" && typeof p.mapColor?.channel === "string") ? p.mapColor : "gap",
      mapLabels: p.mapLabels !== false,
      sectors: Number.isInteger(p.sectors) && p.sectors! >= 2 && p.sectors! <= 6 ? p.sectors! : 3,
      panelTab: p.panelTab === "channel" || p.panelTab === "math" ? p.panelTab : "run",
    };
  } catch {
    return d;
  }
}

function firstLayout(layouts: readonly Layout[]): string {
  let saved: string | null = null;
  try { saved = localStorage.getItem(CURRENT_KEY); } catch { /* private window */ }
  return layouts.find((l) => l.id === saved)?.id ?? layouts[0]?.id ?? "driver";
}

export const ui = createStore<UiState>(() => {
  const layouts = loadLayouts();
  return {
    layouts, layoutId: firstLayout(layouts), whole: false, wholeRefs: {}, tab: "findings", panel: false, pane: null, channelId: null, finding: null,
    picking: false, naming: null, mathAt: null, unsaved: false, ...loadPrefs(),
  };
});
export const useUi = <T,>(f: (s: UiState) => T): T => useStore(ui, f);

export function setUi(p: Partial<UiState>): void {
  ui.setState(p);
  const s = ui.getState();
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ axis: s.axis, fold: s.fold, sun: s.sun, skim: s.skim, mapColor: s.mapColor, mapLabels: s.mapLabels, sectors: s.sectors, panelTab: s.panelTab } satisfies Prefs));
  } catch { /* a preference only */ }
}

/* ---------- undo: every act here is local and goes back ---------- */

export interface UndoEntry { text: string; undo: () => void }
const undoStack: UndoEntry[] = [];
let lastUndo: UndoEntry | null = null;
const undoSubs = new Set<() => void>();
const emitUndo = () => { for (const s of [...undoSubs]) s(); };

/** Say what was done, at the foot of the traces, with Undo. */
export function did(text: string, undo: () => void): void {
  lastUndo = { text, undo };
  undoStack.push(lastUndo);
  if (undoStack.length > 40) undoStack.shift();
  emitUndo();
}
export function undoLast(): boolean {
  const e = undoStack.pop();
  if (!e) return false;
  e.undo();
  lastUndo = null;
  emitUndo();
  return true;
}
export function takeBack(e: UndoEntry): void {
  const i = undoStack.indexOf(e);
  if (i < 0) return;
  undoStack.splice(i, 1);
  e.undo();
  if (lastUndo === e) lastUndo = null;
  emitUndo();
}
export function dismissUndo(): void {
  lastUndo = null;
  emitUndo();
}
export const useUndoNote = (): UndoEntry | null => useSyncExternalStore((cb) => {
  undoSubs.add(cb);
  return () => void undoSubs.delete(cb);
}, () => lastUndo, () => null);

/* ---------- layouts ---------- */

export const currentLayout = (s: UiState = ui.getState()): Layout => s.layouts.find((l) => l.id === s.layoutId) ?? s.layouts[0] ?? builtins()[0]!;

function putLayouts(layouts: Layout[], extra: Partial<UiState> = {}): void {
  ui.setState({ layouts, ...extra, unsaved: !saveLayouts(layouts) });
}
export function openLayout(id: string): void {
  if (!ui.getState().layouts.some((l) => l.id === id)) return;
  ui.setState({ layoutId: id, pane: null });
  try { localStorage.setItem(CURRENT_KEY, id); } catch { /* a preference only */ }
}
export function setPanes(panes: Pane[], text?: string): void {
  const { layouts, layoutId } = ui.getState();
  const before = currentLayout().panes;
  putLayouts(layouts.map((l) => (l.id === layoutId ? { ...l, panes } : l)));
  if (text) did(text, () => putLayouts(ui.getState().layouts.map((l) => (l.id === layoutId ? { ...l, panes: before } : l))));
}
export function addPane(pane: Pane, text?: string): void {
  setPanes(insertPane(currentLayout().panes, pane, ui.getState().pane), text);
  ui.setState({ pane: pane.id });
}
export function removePane(id: string, name: string): void {
  const panes = currentLayout().panes;
  const i = panes.findIndex((p) => p.id === id);
  if (i < 0) return;
  setPanes(panes.filter((p) => p.id !== id), `Removed ${name}.`);
  ui.setState({ pane: panes[i + 1]?.id ?? panes[i - 1]?.id ?? null });
}
export function movePane(id: string, to: number): void {
  const panes = [...currentLayout().panes];
  const i = panes.findIndex((p) => p.id === id);
  if (i < 0) return;
  const [p] = panes.splice(i, 1);
  panes.splice(Math.max(0, Math.min(panes.length, to)), 0, p!);
  setPanes(panes);
}
export function patchPane(id: string, f: (p: Pane) => Pane, text?: string): void {
  setPanes(currentLayout().panes.map((p) => (p.id === id ? f(p) : p)), text);
}
/** A shipped widget wherever it stands: alone or among gauges. */
export function patchWidget(id: string, f: (p: WidgetPane) => WidgetPane, text?: string): void {
  setPanes(currentLayout().panes.map((p) => (p.kind === "widget" && p.id === id ? f(p) : p.kind === "row" && p.items.some((x) => x.id === id) ? { ...p, items: p.items.map((x) => (x.id === id ? f(x) : x)) } : p)), text);
}
export function removeWidget(id: string, name: string): void {
  const row = currentLayout().panes.find((p) => p.kind === "row" && p.items.some((x) => x.id === id));
  if (!row || row.kind !== "row" || row.items.length === 1) return removePane(row?.id ?? id, name);
  setPanes(currentLayout().panes.map((p) => (p.id === row.id && p.kind === "row" ? { ...p, items: p.items.filter((x) => x.id !== id) } : p)), `Removed ${name}.`);
}
export function newLayout(label: string, panes: Pane[], after?: string): Layout {
  const { layouts } = ui.getState();
  const l: Layout = { id: paneId(), label: freeLabel(label, layouts), panes };
  const i = after ? layouts.findIndex((x) => x.id === after) : -1;
  putLayouts(i >= 0 ? [...layouts.slice(0, i + 1), l, ...layouts.slice(i + 1)] : [...layouts, l]);
  openLayout(l.id);
  return l;
}
export function addLayouts(list: Layout[]): void {
  const have = ui.getState().layouts;
  const add: Layout[] = [];
  for (const l of list) add.push({ ...l, label: freeLabel(l.label, [...have, ...add]), id: have.some((x) => x.id === l.id) ? paneId() : l.id });
  putLayouts([...have, ...add]);
  if (add[0]) openLayout(add[0].id);
}
export function renameLayout(id: string, label: string): void {
  const t = label.trim().slice(0, 120);
  if (t) putLayouts(ui.getState().layouts.map((l) => (l.id === id ? { ...l, label: t } : l)));
}
export function moveLayout(id: string, by: number): void {
  const list = [...ui.getState().layouts];
  const i = list.findIndex((l) => l.id === id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= list.length) return;
  const [l] = list.splice(i, 1);
  list.splice(j, 0, l!);
  putLayouts(list);
}
export function removeLayout(id: string): void {
  const { layouts, layoutId } = ui.getState();
  if (layouts.length <= 1) return;
  const i = layouts.findIndex((l) => l.id === id);
  const gone = layouts[i];
  if (!gone) return;
  const rest = layouts.filter((l) => l.id !== id);
  putLayouts(rest);
  if (layoutId === id) openLayout((rest[i] ?? rest[i - 1] ?? rest[0]!).id);
  did(`Removed the layout ${gone.label}.`, () => {
    const now = ui.getState().layouts.filter((l) => l.id !== id);
    putLayouts([...now.slice(0, i), gone, ...now.slice(i)]);
    if (layoutId === id) openLayout(id);
  });
}
export function resetLayout(id: string): void {
  const fresh = builtins().find((l) => l.id === id);
  const { layouts } = ui.getState();
  const was = layouts.find((l) => l.id === id);
  if (!fresh || !was) return;
  putLayouts(layouts.map((l) => (l.id === id ? { ...l, panes: fresh.panes } : l)));
  did(`Put ${was.label} back as it came.`, () => putLayouts(ui.getState().layouts.map((l) => (l.id === id ? was : l))));
}

/* ---------- which laps ---------- */

export interface Pair {
  run: LoadedSession | null;
  main: Subject | null;
  mainRef: LapRef | null;
  /** A lap, or a whole run when main is one too; then `refRef` is null. */
  ref: Subject | null;
  refRef: LapRef | null;
  overlays: { subject: Subject; ref: LapRef }[];
}

const same = (a: LapRef | null, b: LapRef | null) => !!a && !!b && a.sessionId === b.sessionId && a.lapIndex === b.lapIndex;

export function pairOf(sessions: readonly LoadedSession[], primaryId: string | null, sel: LapSelection, whole: boolean, wholeRef: string | null = null): Pair {
  const run = sessions.find((s) => s.id === primaryId) ?? null;
  const empty: Pair = { run, main: null, mainRef: null, ref: null, refRef: null, overlays: [] };
  if (!run) return empty;
  let mainRef = sel.main?.sessionId === run.id ? validRef(sel.main, sessions) : null;
  if (!mainRef && !whole) mainRef = autoPick(run).main;
  if (whole || !mainRef) {
    const over = wholeRef && wholeRef !== run.id ? sessions.find((s) => s.id === wholeRef) : undefined;
    return { ...empty, main: subjectOf(run, null), ref: over ? subjectOf(over, null) : null };
  }
  const sub = (r: LapRef): Subject | null => {
    const s = sessions.find((x) => x.id === r.sessionId);
    return s ? subjectOf(s, r.lapIndex) : null;
  };
  const refRef = same(sel.ref, mainRef) ? null : validRef(sel.ref, sessions);
  const overlays = sel.overlays
    .map((r) => validRef(r, sessions))
    .filter((r): r is LapRef => !!r && !same(r, mainRef) && !same(r, refRef))
    .map((ref) => ({ ref, subject: sub(ref) }))
    .filter((x): x is { ref: LapRef; subject: Subject } => !!x.subject);
  return { run, main: sub(mainRef), mainRef, ref: refRef ? sub(refRef) : null, refRef, overlays };
}

export function currentPair(): Pair {
  const s = logs.get();
  const u = ui.getState();
  return pairOf(s.sessions, s.primaryId, s.selection, u.whole, u.wholeRefs[s.primaryId ?? ""]);
}

export function usePair(): Pair {
  const sessions = useLogs((s) => s.sessions);
  const primaryId = useLogs((s) => s.primaryId);
  const selection = useLogs((s) => s.selection);
  const whole = useUi((s) => s.whole);
  const wholeRef = useUi((s) => s.wholeRefs[primaryId ?? ""]);
  // A remap or a math channel changes the data under the same runs; math says so only through its errors.
  useLogs((s) => s.mathErrors);
  const revision = sessions.reduce((a, s) => a + s.store.revision, 0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => pairOf(sessions, primaryId, selection, whole, wholeRef), [sessions, primaryId, selection, whole, wholeRef, revision]);
}

export const axisFor = (p: Pair, want: AxisMode = ui.getState().axis): Axis | null => (p.main ? axisOf(p.main, p.main.lap ? want : "time") : null);

/** A run has laps worth comparing. An untouched guess that found fewer than two is not a start line. */
export function lapsUsable(s: LoadedSession | null): boolean {
  return countedByTime(s?.laps ?? null).length > 0;
}

/** Stay at the same point of the lap, and keep the same part of it on screen, when the main lap changes. */
function carry(change: () => void): void {
  const before = currentPair();
  const a = axisFor(before);
  const z = logs.view.get().zoomRange;
  const f = a && before.main?.lap ? a.xOf(logs.cursor.get()) / a.len : null;
  const zf = a && before.main?.lap && z ? [a.xOf(z.startUs) / a.len, a.xOf(z.endUs) / a.len] : null;
  change();
  const after = currentPair();
  const b = axisFor(after);
  if (!b || after.main?.key === before.main?.key) return;
  if (f !== null && after.main?.lap) logs.cursor.emit(Math.round(b.usOf(Math.max(0, Math.min(1, f)) * b.len)));
  else if (after.main && (logs.cursor.get() < after.main.startUs || logs.cursor.get() > after.main.endUs)) logs.cursor.emit(Math.round(after.main.startUs));
  if (after.main?.lap) {
    const inside = zf && zf[1]! - zf[0]! > 1e-4 && zf[1]! - zf[0]! < 0.9999;
    logs.view.set({ ...logs.view.get(), zoomRange: inside ? { startUs: Math.round(b.usOf(Math.max(0, zf[0]!) * b.len)), endUs: Math.round(b.usOf(Math.min(1, zf[1]!) * b.len)) } : null });
  }
}

export function setMain(r: LapRef): void {
  carry(() => {
    const cur = logs.lapSelection.get();
    const was = currentPair();
    if (logs.get().primaryId !== r.sessionId) logs.setCurrent(r.sessionId);
    // Taking the reference as main trades places.
    const ref = same(cur.ref, r) ? was.mainRef : cur.ref;
    logs.lapSelection.set({ main: r, ref, overlays: cur.overlays.filter((o) => !same(o, r)) });
    if (ui.getState().whole) ui.setState({ whole: false });
  });
}
export function setRef(r: LapRef | null): void {
  const cur = logs.lapSelection.get();
  const p = currentPair();
  if (r && same(r, p.mainRef)) return;
  logs.lapSelection.set({ main: p.mainRef ?? cur.main, ref: r, overlays: r ? cur.overlays.filter((o) => !same(o, r)) : cur.overlays });
}
export function toggleOverlay(r: LapRef): void {
  const p = currentPair();
  if (same(r, p.mainRef) || same(r, p.refRef)) return;
  const cur = logs.lapSelection.get();
  if (!cur.main && p.mainRef) logs.lapSelection.set({ ...cur, main: p.mainRef });
  logs.lapSelection.toggleOverlay(r);
}
export function swapPair(): void {
  const p = currentPair();
  if (p.mainRef && p.refRef) setMain(p.refRef);
  else if (p.run && p.main && p.ref && !p.mainRef) {
    // Stay at the same time since the start, in the other run.
    const by = p.ref.startUs - p.main.startUs;
    const at = logs.cursor.get() + by;
    const z = logs.view.get().zoomRange;
    const { startUs, endUs, session } = p.ref;
    ui.setState({ wholeRefs: { ...ui.getState().wholeRefs, [session.id]: p.run.id } });
    openRun(session.id);
    ui.setState({ whole: true });
    moveTo(at);
    const a = z ? Math.max(startUs, z.startUs + by) : 0, b = z ? Math.min(endUs, z.endUs + by) : 0;
    logs.view.set({ ...logs.view.get(), zoomRange: b - a > 20_000 ? { startUs: Math.round(a), endUs: Math.round(b) } : null });
  }
}
/** Lay a whole run over the whole run on screen; null takes it off. A lap on screen gives way to its run. */
export function compareWhole(id: string | null): void {
  const p = currentPair();
  if (!p.run || id === p.run.id) return;
  if (id && p.mainRef) showWhole(true);
  const next = { ...ui.getState().wholeRefs };
  if (id) next[p.run.id] = id;
  else delete next[p.run.id];
  ui.setState({ wholeRefs: next });
}
export function clearRef(): void {
  if (currentPair().mainRef) setRef(null);
  else compareWhole(null);
}
/** Runs that can be laid over the one on screen, and what goes with it. */
export function wholeMenu(p: Pair): MenuItem[] {
  const others = logs.get().sessions.filter((x) => x.id !== p.run?.id);
  const on = p.mainRef ? null : p.ref?.session.id;
  return [
    { head: "By time, from the start of each run" },
    ...others.map((x) => { const e = x.store.extentUs(); return { label: x.label, fact: durationText(e.endUs - e.startUs), checked: x.id === on, run: () => compareWhole(x.id) }; }),
    ...(on ? ["-" as const, { label: "Swap the two", keys: "x", run: swapPair }, { label: "Clear the reference", run: clearRef }] : []),
  ];
}
export function showWhole(on: boolean): void {
  carry(() => ui.setState({ whole: on }));
}

const lastPair = new Map<string, LapSelection>();
/** Bring a run on screen with the laps it was left with, or its best. */
export function openRun(id: string): void {
  const s = logs.get();
  if (s.primaryId === id) return;
  const run = s.sessions.find((x) => x.id === id);
  if (!run) return;
  const sel = logs.lapSelection.get();
  if (sel.main?.sessionId === id && validRef(sel.main, s.sessions)) {
    // The laps chosen before are of this run: only bring it on screen.
    logs.setCurrent(id);
    ui.setState({ whole: false, finding: null });
    return;
  }
  const was = currentPair();
  // The two trade places, unless this run already has one of its own.
  const refs = ui.getState().wholeRefs;
  if (was.run && !was.mainRef && was.ref?.session.id === id && !refs[id]) ui.setState({ wholeRefs: { ...refs, [id]: was.run.id } });
  if (was.run) lastPair.set(was.run.id, { main: was.mainRef, ref: was.refRef, overlays: was.overlays.map((o) => o.ref) });
  logs.setCurrent(id);
  const kept = lastPair.get(id);
  const keptMain = validRef(kept?.main, logs.get().sessions);
  if (kept && keptMain) logs.setLapsQuietly({ main: keptMain, ref: validRef(kept.ref, logs.get().sessions), overlays: kept.overlays.filter((o) => validRef(o, logs.get().sessions)) });
  else if (was.refRef?.sessionId === id && was.mainRef) logs.setLapsQuietly({ main: was.refRef, ref: was.mainRef, overlays: [] });
  else {
    const pick = autoPick(run);
    if (pick.main) logs.setLapsQuietly(pick);
  }
  ui.setState({ whole: false, finding: null, picking: false, naming: null });
}

/** A file that was just opened shows its own best two laps, not a comparison left over from another run. */
export function showOpened(opened: readonly LoadedSession[]): void {
  const run = logs.get().sessions.find((x) => x.id === opened[0]?.id);
  if (!run) return;
  ui.setState({ whole: false, finding: null, picking: false, naming: null });
  const sel = logs.lapSelection.get();
  if (sel.main?.sessionId === run.id && validRef(sel.main, logs.get().sessions)) return;
  const pick = autoPick(run);
  if (pick.main) {
    logs.setLapsQuietly(pick);
    moveTo(logs.get().sessions.find((x) => x.id === run.id)!.laps!.laps[pick.main.lapIndex]!.startUs);
  }
}

/* ---------- moving about ---------- */

export function moveTo(us: number): void {
  const p = currentPair();
  if (!p.run) return;
  const ext = p.run.store.extentUs();
  logs.cursor.emit(Math.round(Math.max(ext.startUs, Math.min(ext.endUs, us))));
}

/** To a moment anywhere in the run: the lap that holds it comes on screen, zoomed out if it was hidden. */
export function jumpTo(us: number, lapIndex?: number): void {
  const p = currentPair();
  if (!p.run) return;
  const i = lapIndex ?? (p.run.laps ? lapIndexAt(p.run.laps, us) : -1);
  if (p.main?.lap && (us < p.main.startUs || us > p.main.endUs)) {
    if (i >= 0) setMain({ sessionId: p.run.id, lapIndex: i });
    else showWhole(true);
  }
  const z = logs.view.get().zoomRange;
  if (z && (us < z.startUs || us > z.endUs)) logs.view.setZoom(null);
  moveTo(us);
}

/** The window the arrows and playback walk: the zoom, else the lap, else the run. */
export function windowOf(p: Pair = currentPair()): { startUs: number; endUs: number } | null {
  if (!p.main) return null;
  const z = logs.view.get().zoomRange;
  if (z && z.endUs > p.main.startUs && z.startUs < p.main.endUs) return { startUs: Math.max(z.startUs, p.main.startUs), endUs: Math.min(z.endUs, p.main.endUs) };
  return { startUs: p.main.startUs, endUs: p.main.endUs };
}

export function nudge(dir: 1 | -1, big: boolean): void {
  const w = windowOf();
  if (!w) return;
  const lo = Math.ceil(w.startUs);
  const hi = Math.floor(w.endUs);
  if (hi <= lo) return;
  const cur = logs.cursor.get();
  const next = Math.max(lo, Math.min(hi, Math.round(cur + (dir * (w.endUs - w.startUs)) / (big ? 50 : 500))));
  if (next !== cur) logs.cursor.emit(next);
}

/** `[` and `]`: the lap before or after, at the same point of it; a lap boundary when the whole run is on screen. */
export function stepLap(dir: 1 | -1): void {
  const p = currentPair();
  if (!p.run?.laps?.laps.length) return;
  if (p.mainRef) {
    const i = p.mainRef.lapIndex + dir;
    if (i >= 0 && i < p.run.laps.laps.length) setMain({ sessionId: p.run.id, lapIndex: i });
    return;
  }
  const t = stepToLapBoundary(p.run.laps.laps.map((l) => l.startUs), p.run.store.extentUs().startUs, logs.cursor.get(), dir === 1 ? "next" : "prev");
  if (t !== null) moveTo(t);
}

/** M and R: the lap under the cursor. */
export function pickUnderCursor(role: "main" | "ref"): void {
  const p = currentPair();
  if (!p.run?.laps) return;
  const i = lapIndexAt(p.run.laps, logs.cursor.get());
  if (i < 0) return;
  const r = { sessionId: p.run.id, lapIndex: i };
  if (role === "main") setMain(r);
  else setRef(r);
}

/* ---------- zoom ---------- */

let gestureAt = 0;
/** One turn of the wheel is one step back with U, however many ticks it had. */
export function zoomTo(startUs: number, endUs: number, gesture = false): void {
  const p = currentPair();
  if (!p.main) return;
  const a = Math.round(Math.max(p.main.startUs, Math.min(startUs, endUs)));
  const b = Math.round(Math.min(p.main.endUs, Math.max(startUs, endUs)));
  const full = a <= p.main.startUs + 1 && b >= p.main.endUs - 1;
  if (!full && b - a < 20_000) return;
  const next = full ? null : { startUs: a, endUs: b };
  const now = performance.now();
  if (gesture && now - gestureAt < 500) logs.view.set({ ...logs.view.get(), zoomRange: next });
  else logs.view.setZoom(next);
  gestureAt = gesture ? now : 0;
}

export function zoomBy(factor: number, aroundUs?: number, gesture = false): void {
  const w = windowOf();
  const p = currentPair();
  const ax = axisFor(p);
  if (!w || !ax) return;
  // In the axis' own unit, so the point under the pointer stays put.
  const x0 = ax.xOf(w.startUs), x1 = ax.xOf(w.endUs);
  const at = ax.xOf(aroundUs ?? Math.max(w.startUs, Math.min(w.endUs, logs.cursor.get())));
  const n0 = Math.max(0, at - (at - x0) * factor), n1 = Math.min(ax.len, at + (x1 - at) * factor);
  zoomTo(ax.usOf(n0), ax.usOf(n1), gesture);
}

export function panBy(fraction: number): void {
  const z = logs.view.get().zoomRange;
  const p = currentPair();
  const ax = axisFor(p);
  if (!z || !ax) return;
  const x0 = ax.xOf(z.startUs), x1 = ax.xOf(z.endUs), w = x1 - x0;
  const n0 = Math.max(0, Math.min(ax.len - w, x0 + w * fraction));
  logs.view.set({ ...logs.view.get(), zoomRange: { startUs: Math.round(ax.usOf(n0)), endUs: Math.round(ax.usOf(n0 + w)) } });
}

export const useViewState = (): ViewState => useSyncExternalStore((cb) => logs.view.subscribe(() => cb()), () => logs.view.get(), () => logs.view.get());
export const usePlayback = (): { playing: boolean; speed: number } => {
  const playing = useSyncExternalStore(logs.playback.subscribe, () => logs.playback.playing, () => false);
  const speed = useSyncExternalStore(logs.playback.subscribe, () => logs.playback.speed, () => 1);
  return { playing, speed };
};

/* ---------- skimming: the pointer reads, the cursor stays ---------- */

let skimUs: number | null = null;
const skimSubs = new Set<() => void>();
export const readUs = (): number => skimUs ?? logs.cursor.get();
export const skimming = (): boolean => skimUs !== null;
export function setSkim(us: number | null): void {
  if (us === skimUs) return;
  skimUs = us;
  for (const s of [...skimSubs]) s();
}
/** Called for every move of the cursor, the skimmer or the zoom. Draw, never set state. */
export function onRead(cb: () => void): () => void {
  skimSubs.add(cb);
  const a = logs.cursor.subscribe(() => cb());
  const b = logs.view.subscribe(() => cb());
  return () => {
    skimSubs.delete(cb);
    a();
    b();
  };
}
