/* Everything Logs knows about its runs, outside React.
 *
 * One store for the window, used by both interfaces: changing the look keeps
 * the loaded runs. State is read and written synchronously, so two files that
 * finish at once cannot drop each other, and nothing needs a mirror in a ref. */

import { createStore, type StoreApi } from "zustand/vanilla";
import { useStore } from "zustand";
import {
  CursorEmitter, GpsPickerEmitter, LapSelectionEmitter, ViewStateEmitter, detectLaps,
  type LapDetectionConfig, type LapSelection,
} from "@helios/lib";
import { loadAllSessions, type LoadProgress } from "../load-sample";
import { applySessionMeta, colorForIndex, type LoadedSession } from "../session";
import { classifyPaths, labelFromPath, loadUserSession, userSessionIdFor } from "../load-user-session";
import {
  addRecentSession, loadLapSelection, loadRecentSessions, loadSessionMeta, removeRecentSession, removeSessionMeta,
  saveLapSelection, saveSessionMeta, type SavedLapSelection,
} from "../app-state";
import { planRecentsBoot } from "../boot-order";
import { lapInputsFor, saveLapConfig } from "../lap-config";
import { saveChannelOverrides } from "../channel-overrides";
import { applyMathChannels, computeMathChannelsUpdate, loadMathChannels, saveMathChannels, type MathChannel } from "../math-channels";
import { computeOverrideChange, mergeSessionsWithColors } from "./session-list";
import { afterLapsChanged, autoPick, fullyResolved, resolveSaved } from "./lap-selection";
import { bindViewState } from "./view-persistence";
import { Playback } from "./playback";

/** A run that is not loaded: remembered, being read, gone, or refused. */
export interface RunEntry {
  path: string;
  id: string;
  label: string;
  status: "later" | "loading" | "missing" | "failed";
  reason?: string;
}

export interface OpenFailure { path: string; reason: string }

export interface LogsState {
  phase: "idle" | "booting" | "ready";
  progress: LoadProgress;
  sessions: LoadedSession[];
  primaryId: string | null;
  /** Remembered or wanted, not loaded. In the order they were remembered. */
  runs: RunEntry[];
  /** Of the last open. Cleared by the next one. */
  failures: OpenFailure[];
  mathChannels: MathChannel[];
  mathErrors: Map<string, Map<string, string>>;
  selection: LapSelection;
}

export interface AddOptions {
  /** False for a dropped copy: not reopened at the next launch. */
  remember?: boolean;
  labels?: (string | undefined)[];
}

export interface LogsLoaders {
  bundled: (onProgress: (p: LoadProgress) => void) => Promise<LoadedSession[]>;
  user: (path: string, color: string) => Promise<LoadedSession>;
}

const guard = <T>(what: string, f: () => T): T | undefined => {
  try {
    return f();
  } catch (e) {
    // A full localStorage must not lose the run on screen.
    console.warn(`Logs: could not save ${what}`, e);
    return undefined;
  }
};

const isMissing = (m: string) => /no such file|os error 2\b|os error 3\b|not found|cannot find the (file|path)|does not exist/i.test(m);

export function createLogs(loaders: LogsLoaders = { bundled: loadAllSessions, user: loadUserSession }) {
  const cursor = new CursorEmitter();
  const view = new ViewStateEmitter();
  const lapSelection = new LapSelectionEmitter();
  const picker = new GpsPickerEmitter();

  const store: StoreApi<LogsState> = createStore<LogsState>(() => ({
    phase: "idle",
    progress: { label: "Starting...", loaded: 0, total: 1 },
    sessions: [],
    primaryId: null,
    runs: [],
    failures: [],
    mathChannels: loadMathChannels(),
    mathErrors: new Map(),
    selection: lapSelection.get(),
  }));
  const get = store.getState;
  const set = store.setState;

  const current = (): LoadedSession | null => {
    const s = get();
    return s.sessions.find((x) => x.id === s.primaryId) ?? null;
  };
  const playback = new Playback(cursor, view, () => current()?.store.extentUs() ?? null);

  /** The classic look is on screen: what it does with runs, laps and the view is what v6.7.2 did. */
  let classic = false;

  /* ---- lap selection: kept as saved until somebody picks ---- */
  let wanted: SavedLapSelection | null = null;
  let picked = false;
  let quiet = 0;
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  const flushSelection = () => {
    if (saveTimer === null) return;
    clearTimeout(saveTimer);
    saveTimer = null;
    guard("the laps", () => saveLapSelection(lapSelection.get()));
  };
  lapSelection.subscribe((sel) => {
    set({ selection: sel });
    if (!quiet) picked = true;
    // Classic keeps every selection, also the ones nobody made.
    if (quiet && !classic) return;
    if (saveTimer !== null) clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSelection, 400);
  });
  /** Set laps without calling it a pick: nothing is saved over what a person chose. */
  const setQuietly = (sel: LapSelection) => {
    quiet++;
    try {
      lapSelection.set(sel);
    } finally {
      quiet--;
    }
  };
  const restoreSelection = () => {
    if (picked) return;
    const runs = get().sessions;
    const got = resolveSaved(wanted, runs);
    if (got) return setQuietly(got);
    const cur = lapSelection.get();
    if (!cur.main && !cur.ref && cur.overlays.length === 0) {
      const pick = autoPick(current());
      if (pick.main) setQuietly(pick);
    }
  };

  /* ---- the run on screen owns the cursor, the zoom and the markers ---- */
  let bound: { id: string; off: () => void } | null = null;
  const bind = () => {
    const s = current();
    if (bound?.id === s?.id) return;
    bound?.off();
    bound = null;
    if (!s) {
      playback.pause();
      if (!classic) view.replace({ zoomRange: null, datums: [] });
      return;
    }
    const best = s.laps && s.laps.bestLapIndex >= 0 ? s.laps.laps[s.laps.bestLapIndex]!.startUs : undefined;
    bound = { id: s.id, off: bindViewState(s.id, s.store, cursor, view, classic ? { carry: true } : { start: best }) };
  };
  const setPrimary = (id: string | null) => {
    if (get().primaryId !== id) set({ primaryId: id });
    bind();
  };

  /* ---- math ---- */
  const applyMath = (s: LoadedSession): Map<string, string> => {
    try {
      return applyMathChannels(s.store, get().mathChannels, s.laps).errors;
    } catch (e) {
      return new Map([["*", String(e)]]);
    }
  };
  const putErrors = (id: string, errors: Map<string, string>) => {
    const next = new Map(get().mathErrors);
    next.set(id, errors);
    set({ mathErrors: next });
  };
  /** Laps and remaps change what math reads. */
  const recompute = (s: LoadedSession) => {
    for (const m of get().mathChannels) s.store.removeChannel(m.id);
    putErrors(s.id, applyMath(s));
  };

  /** Cut a run into laps again, and everything that depends on them. */
  const recut = (id: string, cfg: LapDetectionConfig) => {
    const before = get().sessions.find((s) => s.id === id);
    if (!before) return;
    const laps = cfg.mode === "none" ? null : detectLaps(cfg, lapInputsFor(before.store));
    const next: LoadedSession = { ...before, lapConfig: cfg, laps };
    set({ sessions: get().sessions.map((s) => (s.id === id ? next : s)) });
    recompute(next);
    if (classic) {
      // The picks in this run point at laps that may be gone: none, until somebody picks again.
      const cur = lapSelection.get();
      const mine = (r: { sessionId: string } | null) => r?.sessionId === id;
      if (mine(cur.main) || mine(cur.ref) || cur.overlays.some(mine)) {
        lapSelection.set({ main: mine(cur.main) ? null : cur.main, ref: mine(cur.ref) ? null : cur.ref, overlays: cur.overlays.filter((r) => !mine(r)) });
      }
      return;
    }
    let sel = afterLapsChanged(lapSelection.get(), next, before.laps);
    // Laps where there were none: offer the best of them.
    if (!sel.main && id === get().primaryId) sel = { ...autoPick(next), overlays: sel.overlays };
    if (sel !== lapSelection.get()) setQuietly(sel);
  };

  const merge = (incoming: LoadedSession[]) => {
    const sessions = applySessionMeta(mergeSessionsWithColors(get().sessions, incoming));
    const ids = new Set(incoming.map((s) => s.id));
    set({ sessions, runs: get().runs.filter((r) => !ids.has(r.id)) });
  };
  const putRun = (r: RunEntry) => {
    const runs = get().runs;
    set({ runs: runs.some((x) => x.id === r.id) ? runs.map((x) => (x.id === r.id ? r : x)) : [r, ...runs] });
  };
  const entry = (path: string, status: RunEntry["status"], reason?: string): RunEntry => {
    const id = userSessionIdFor(path);
    return { path, id, label: loadSessionMeta(id)?.label?.trim() || labelFromPath(path), status, reason };
  };
  const refuse = (path: string, e: unknown): string => {
    const reason = e instanceof Error ? e.message : String(e);
    if (!get().sessions.some((s) => s.id === userSessionIdFor(path))) putRun(entry(path, isMissing(reason) ? "missing" : "failed", reason));
    return reason;
  };

  /** Classic: a remembered run that could not be read is not remembered. */
  const forget = (path: string) => {
    guard("the list of runs", () => removeRecentSession(path));
    set({ runs: get().runs.filter((r) => r.path !== path) });
  };
  const adopt = () => {
    const { sessions, primaryId } = get();
    if (!sessions.some((s) => s.id === primaryId)) setPrimary((sessions.find((s) => s.visible) ?? sessions[0])?.id ?? null);
  };

  /* ---- boot: one run before the first paint, the rest behind it ---- */
  let booting: Promise<void> | null = null;
  async function bootInner(): Promise<void> {
    set({ phase: "booting" });
    wanted = guard("the laps", loadLapSelection) ?? null;
    let bundled: LoadedSession[] = [];
    try {
      bundled = await loaders.bundled((progress) => set({ progress }));
    } catch (e) {
      set({ failures: [{ path: "", reason: String(e) }] });
    }
    const recents = loadRecentSessions();
    const plan = planRecentsBoot(recents, (p) => loadSessionMeta(userSessionIdFor(p))?.visible === false);
    set({ runs: recents.filter((p) => !get().sessions.some((s) => s.id === userSessionIdFor(p))).map((p) => entry(p, p === plan.first || plan.rest.includes(p) ? "loading" : "later")) });
    const total = bundled.length + 3;
    const first: LoadedSession[] = [];
    if (plan.first !== null) {
      set({ progress: { label: classic ? `Re-opening ${plan.first.split(/[\\/]/).pop() ?? plan.first}` : `Reading ${labelFromPath(plan.first)}`, loaded: bundled.length, total } });
      try {
        first.push(await loaders.user(plan.first, colorForIndex(bundled.length)));
      } catch (e) {
        if (classic) forget(plan.first);
        else refuse(plan.first, e);
      }
    }
    const arrive = (s: LoadedSession) => {
      const errors = applyMath(s);
      merge([s]);
      putErrors(s.id, errors);
    };
    for (const s of [...bundled, ...first]) if (!get().sessions.some((x) => x.id === s.id)) arrive(s);
    adopt();
    restoreSelection();
    set({ phase: "ready", progress: { label: "Ready", loaded: total, total } });
    if (classic) return restTogether(plan.rest);
    for (const p of plan.rest) {
      if (get().sessions.some((s) => s.id === userSessionIdFor(p))) continue;
      try {
        const s = await loaders.user(p, colorForIndex(0));
        // Removed while it was being read.
        if (!get().runs.some((r) => r.id === s.id)) continue;
        arrive(s);
        adopt();
        restoreSelection();
      } catch (e) {
        refuse(p, e);
      }
    }
  }

  /** Classic: the rest is read at once and appears together. Lap picks were settled before it. */
  async function restTogether(paths: readonly string[]): Promise<void> {
    const todo = paths.filter((p) => !get().sessions.some((s) => s.id === userSessionIdFor(p)));
    const got = await Promise.allSettled(todo.map((p) => loaders.user(p, colorForIndex(0))));
    const arrived: LoadedSession[] = [];
    got.forEach((r, i) => {
      if (r.status === "rejected") forget(todo[i]!);
      // Not when it was opened by hand or removed in the meantime.
      else if (get().runs.some((x) => x.id === r.value.id)) arrived.push(r.value);
    });
    if (arrived.length === 0) return;
    for (const s of arrived) putErrors(s.id, applyMath(s));
    merge(arrived);
    adopt();
  }

  const api = {
    store,
    get,
    cursor,
    view,
    lapSelection,
    picker,
    playback,
    current,

    boot(): Promise<void> {
      booting ??= bootInner().catch((e) => {
        console.error("Logs: boot failed", e);
        set({ phase: "ready", failures: [{ path: "", reason: String(e) }] });
      });
      return booting;
    },

    /**
     * Who is on screen. The new look is the default; the classic one says so
     * while it is mounted, and then runs, laps and the view behave as in v6.7.2.
     */
    setClassic(on: boolean): void {
      classic = on;
    },

    /**
     * Read files. The first new one becomes the run on screen (classic: the one
     * on screen stays, and all that were read appear together). Nothing is dropped silently.
     */
    async add(paths: readonly string[], opts: AddOptions = {}): Promise<{ opened: LoadedSession[]; failures: OpenFailure[] }> {
      const { accepted, rejected } = classifyPaths([...paths]);
      const failures: OpenFailure[] = rejected.slice();
      const opened: LoadedSession[] = [];
      const together: LoadedSession[] = [];
      set({ failures: [] });
      for (const a of accepted) {
        const id = userSessionIdFor(a.path);
        if (!get().sessions.some((s) => s.id === id)) putRun({ ...entry(a.path, "loading"), label: opts.labels?.[paths.indexOf(a.path)] ?? entry(a.path, "loading").label });
      }
      for (const a of accepted) {
        try {
          let s = await loaders.user(a.path, colorForIndex(0));
          const label = opts.labels?.[paths.indexOf(a.path)];
          if (label) s = { ...s, label };
          if (opts.remember === false) s = { ...s, temporary: true };
          const errors = applyMath(s);
          guard("the run", () => {
            // Opening it is wanting to see it.
            saveSessionMeta(s.id, { visible: true });
            if (opts.remember !== false) addRecentSession(a.path);
          });
          if (classic) {
            putErrors(s.id, errors);
            together.push(s);
            continue;
          }
          merge([s]);
          putErrors(s.id, errors);
          opened.push(get().sessions.find((x) => x.id === s.id) ?? s);
          if (opened.length === 1) {
            // A reload of the run on screen keeps its view, but reads the new data.
            if (bound?.id === s.id) bound = (bound.off(), null);
            setPrimary(s.id);
            restoreSelection();
          }
        } catch (e) {
          const reason = refuse(a.path, e);
          failures.push({ path: a.path, reason });
        }
      }
      if (together.length) {
        merge(together);
        adopt();
        for (const s of together) opened.push(get().sessions.find((x) => x.id === s.id) ?? s);
      }
      set({ failures });
      return { opened, failures };
    },

    /** Read one that is remembered but not loaded (beyond the dozen, or it failed before). */
    async load(id: string): Promise<boolean> {
      const r = get().runs.find((x) => x.id === id);
      if (!r || r.status === "loading") return false;
      return (await api.add([r.path])).opened.length > 0;
    },

    setCurrent(id: string): void {
      if (get().sessions.some((s) => s.id === id)) setPrimary(id);
    },

    setVisible(id: string, visible: boolean): void {
      guard("the run", () => saveSessionMeta(id, { visible }));
      const sessions = get().sessions.map((s) => (s.id === id ? { ...s, visible } : s));
      set({ sessions });
      if (!sessions.find((s) => s.id === get().primaryId)?.visible) {
        const other = sessions.find((s) => s.visible);
        if (other) setPrimary(other.id);
      }
      lapSelection.prune(new Set(sessions.filter((s) => s.visible).map((s) => s.id)));
    },

    rename(id: string, label: string | null): void {
      guard("the name", () => saveSessionMeta(id, { label: label ?? undefined }));
      const runs = get().runs.map((r) => (r.id === id ? { ...r, label: label ?? labelFromPath(r.path) } : r));
      set({ sessions: applySessionMeta(get().sessions), runs });
    },

    recolor(id: string, color: string | null): void {
      guard("the color", () => saveSessionMeta(id, { color: color ?? undefined }));
      set({ sessions: applySessionMeta(get().sessions) });
    },

    /** Take a run off the list. The file is never touched. Returns how to put it back. */
    remove(id: string): () => void {
      const before = get();
      const at = before.sessions.findIndex((s) => s.id === id);
      const run = before.runs.find((r) => r.id === id);
      const gone = before.sessions[at];
      const path = gone?.sourcePath ?? run?.path;
      const meta = loadSessionMeta(id);
      const recents = loadRecentSessions();
      const sel = lapSelection.get();
      const wasPicked = picked;
      const sessions = before.sessions.filter((s) => s.id !== id);
      const mathErrors = new Map(before.mathErrors);
      mathErrors.delete(id);
      set({ sessions, runs: before.runs.filter((r) => r.id !== id), mathErrors });
      if (before.primaryId === id) setPrimary((sessions.find((s) => s.visible) ?? sessions[0])?.id ?? null);
      lapSelection.prune(new Set(sessions.map((s) => s.id)));
      guard("the run", () => {
        if (path) removeRecentSession(path);
        removeSessionMeta(id);
      });
      return () => {
        guard("the run", () => {
          if (meta) saveSessionMeta(id, meta);
          // Back where it stood, not on top.
          if (path && recents.includes(path)) for (const p of [...recents].reverse()) if (p === path || loadRecentSessions().includes(p)) addRecentSession(p);
        });
        if (gone) {
          const now = get().sessions.filter((s) => s.id !== id);
          const list = [...now.slice(0, at), gone, ...now.slice(at)];
          set({ sessions: applySessionMeta(list) });
          putErrors(id, applyMath(gone));
          if (before.primaryId === id) setPrimary(id);
          if (wasPicked) lapSelection.set(sel);
          else setQuietly(sel);
        } else if (run) putRun(run);
      };
    },

    setLapConfig(id: string, cfg: LapDetectionConfig): void {
      recut(id, cfg);
      guard("the lap setup", () => saveLapConfig(id, cfg));
    },

    setOverride(id: string, channelId: string, sourceHeader: string | null): void {
      const { next, saved } = computeOverrideChange(get().sessions, id, channelId, sourceHeader);
      set({ sessions: next });
      guard("the channel", () => saveChannelOverrides(id, saved));
      const s = next.find((x) => x.id === id);
      // Classic: the laps stay until the lap setup is saved or the run is read again.
      if (s && classic) recompute(s);
      else if (s) recut(id, s.lapConfig);
    },

    setMath(next: MathChannel[]): void {
      const old = get().mathChannels;
      set({ mathChannels: next });
      guard("the math channels", () => saveMathChannels(next));
      const { errors } = computeMathChannelsUpdate(get().sessions, old, next, get().mathErrors);
      const merged = new Map(get().mathErrors);
      for (const [k, v] of errors) merged.set(k, v);
      set({ mathErrors: merged });
    },

    clearFailures(): void {
      if (get().failures.length) set({ failures: [] });
    },

    /** A pick nobody made: never saved over one that somebody did. */
    setLapsQuietly: setQuietly,
    /** A saved pair whose runs are still on their way. */
    waitingForSelection: () => !picked && !fullyResolved(wanted, resolveSaved(wanted, get().sessions)),
    flush(): void {
      flushSelection();
    },
  };
  return api;
}

export type Logs = ReturnType<typeof createLogs>;

/** The window's one. */
export const logs: Logs = createLogs();

export function useLogs<T>(pick: (s: LogsState) => T, from: Logs = logs): T {
  return useStore(from.store, pick);
}
