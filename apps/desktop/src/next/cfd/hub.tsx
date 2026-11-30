/* One place that knows the designs, the open draft and how a run starts. Everything below reads it. */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { useCfd } from "../../modules/cfd/state/CfdContext";
import { useEditor } from "../../modules/cfd/editor/state/editor-context";
import { basename } from "../../modules/cfd/lib/cfdPath";
import { findPreset } from "../../modules/cfd/lib/presets";
import type { ExampleConfig, Study } from "../../modules/cfd/state/types";
import { useBusy, useModulePlace, useShell } from "../shell";
import { plural, readStored, useNote, useStored } from "../kit";
import { changes, type Change, type Raw } from "./model/fields";
import { designName, isLive, nextRunNo, runsOf, type Run } from "./model/runs";
import { DEFAULT_PREFS, runProblems, singleParams, sweepParams, type RunPrefs } from "./model/setup";
import { DESIGNS_KEY, HIDDEN_KEY, type CfdPlace, type CfdView, type Known } from "./place";

export interface RawState { raw: Raw | null; warnings: string[]; error: string | null; loading: boolean }
export interface Design {
  path: string;
  name: string;
  file: string;
  example: ExampleConfig | null;
  /** Newest sweep with a curve. */
  last: Run | null;
  runs: Run[];
  touched: number;
}

export interface Hub {
  studies: Study[];
  designs: Design[];
  examples: ExampleConfig[];
  examplesReady: boolean;
  rawOf: (path: string) => RawState | undefined;
  wantRaw: (path: string) => void;
  place: CfdPlace;
  go: (p: CfdPlace, o?: { replace?: boolean }) => void;
  cold: boolean;
  /** The design on screen, with its draft. Null until read. */
  open: OpenDesign | null;
  openError: string | null;
  openPath: string | null;
  retryOpen: () => void;
  prefs: RunPrefs;
  setPrefs: (p: Partial<RunPrefs>) => void;
  run: () => Promise<void>;
  runWhy: string | null;
  stop: (id: string) => Promise<void>;
  save: () => Promise<boolean>;
  saveCopy: (raw?: Raw, name?: string) => Promise<string | null>;
  discard: () => void;
  edit: (next: Raw, say?: string) => void;
  pickFile: () => Promise<void>;
  forget: (path: string) => void;
  remove: (s: Study) => void;
  note: ReturnType<typeof useNote>;
  running: Study[];
  starting: boolean;
}

export interface OpenDesign {
  path: string;
  name: string;
  file: string;
  example: boolean;
  /** What the file holds. */
  saved: Raw;
  draft: Raw;
  dirty: boolean;
  edits: Change[];
  errors: Record<string, string>;
  warnings: string[];
  saveError: string | null;
}

const Ctx = createContext<Hub | null>(null);
export function useHub(): Hub {
  const v = useContext(Ctx);
  if (!v) throw new Error("useHub outside CFD");
  return v;
}
const words = (e: unknown) => (e instanceof Error ? e.message : typeof e === "string" ? e : String(e));

/** Ctrl S inside a field: leave it first, so what was just typed is in the draft. */
function takeField(): void {
  const el = document.activeElement;
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return;
  flushSync(() => el.blur());
  if (el.isConnected) el.focus({ preventScroll: true });
}

export function HubProvider({ children }: { children: ReactNode }) {
  const cfd = useCfd();
  const editor = useEditor();
  const { bridge } = cfd;
  const shell = useShell();
  const note = useNote();
  const [place, goPlace, cold] = useModulePlace<CfdPlace>("cfd", { at: "designs" });
  const go = goPlace as Hub["go"];

  const studies = useMemo(() => Object.values(cfd.state.studies), [cfd.state.studies]);
  const running = useMemo(() => studies.filter(isLive), [studies]);

  /* ---------- designs ---------- */
  const [known, setKnown] = useStored<Known[]>(DESIGNS_KEY, []);
  const [hidden, setHidden] = useStored<string[]>(HIDDEN_KEY, []);
  const [examples, setExamples] = useState<ExampleConfig[]>([]);
  const [examplesReady, setReady] = useState(false);
  useEffect(() => {
    let off = false;
    bridge.listExamples().then((x) => !off && setExamples(x ?? [])).catch(() => {}).finally(() => !off && setReady(true));
    return () => { off = true; };
  }, [bridge]);

  const designs = useMemo(() => {
    const ex = new Map(examples.map((e) => [e.path, e]));
    const at = new Map<string, number>();
    for (const e of examples) at.set(e.path, 0);
    for (const k of known) at.set(k.path, Math.max(at.get(k.path) ?? 0, k.at));
    for (const s of studies) at.set(s.configPath, Math.max(at.get(s.configPath) ?? 0, s.startedAt));
    const last = cfd.state.lastConfigPath;
    if (last && !at.has(last)) at.set(last, 1);
    const out: Design[] = [];
    for (const [path, touched] of at) {
      const runs = runsOf(studies, path);
      if (hidden.includes(path) && !runs.length) continue;
      const curve = [...runs].reverse().find((r) => r.kind === "sweep" && r.points.length > 1) ?? null;
      out.push({ path, name: designName(path), file: basename(path), example: ex.get(path) ?? null, last: curve, runs, touched });
    }
    return out.sort((a, b) => Number(!!a.example) - Number(!!b.example) || b.touched - a.touched || a.name.localeCompare(b.name));
  }, [examples, known, studies, hidden, cfd.state.lastConfigPath]);

  /* ---------- reading configs ---------- */
  const [raws, setRaws] = useState<ReadonlyMap<string, RawState>>(new Map());
  const asked = useRef(new Set<string>());
  const read = useCallback(async (path: string) => {
    setRaws((m) => new Map(m).set(path, { raw: m.get(path)?.raw ?? null, warnings: m.get(path)?.warnings ?? [], error: null, loading: true }));
    try {
      const c = await bridge.loadConfig(path);
      setRaws((m) => new Map(m).set(path, { raw: c.raw, warnings: c.warnings ?? [], error: null, loading: false }));
      return c;
    } catch (e) {
      setRaws((m) => new Map(m).set(path, { raw: m.get(path)?.raw ?? null, warnings: [], error: words(e), loading: false }));
      return null;
    }
  }, [bridge]);
  const wantRaw = useCallback((path: string) => {
    if (asked.current.has(path)) return;
    asked.current.add(path);
    void read(path);
  }, [read]);
  const rawOf = useCallback((path: string) => raws.get(path), [raws]);

  /* ---------- the open design ---------- */
  const wanted = place.at === "design" ? place.path : null;
  const stash = useRef(new Map<string, Raw>());
  const ed = useRef(editor);
  ed.current = editor;
  const [openError, setOpenError] = useState<{ path: string; text: string } | null>(null);
  const loaded = cfd.state.loadedConfig;
  const setLoaded = cfd.setLoadedConfig;

  const keepDraft = useCallback(() => {
    const e = ed.current;
    if (e.isDirty && e.state.savedPath) stash.current.set(e.state.savedPath, e.state.draft);
  }, []);
  const load = useCallback(async (path: string) => {
    keepDraft();
    setOpenError(null);
    asked.current.add(path);
    const c = await read(path);
    if (!c) {
      setOpenError({ path, text: "" });
      return false;
    }
    setLoaded(c);
    const k = readStored<Known[]>(DESIGNS_KEY, []).filter((x) => x.path !== path);
    setKnown([{ path, at: Date.now() }, ...k].slice(0, 60));
    setHidden(readStored<string[]>(HIDDEN_KEY, []).filter((x) => x !== path));
    return true;
  }, [keepDraft, read, setLoaded, setKnown, setHidden]);

  const loading = useRef<string | null>(null);
  useEffect(() => {
    if (!wanted || loaded?.path === wanted || loading.current === wanted) return;
    loading.current = wanted;
    void load(wanted).finally(() => { loading.current = null; });
  }, [wanted, loaded?.path, load]);

  // A draft left behind comes back with its design.
  useEffect(() => {
    const p = editor.state.savedPath;
    const d = p ? stash.current.get(p) : undefined;
    if (!p || !d || loaded?.path !== p) return;
    stash.current.delete(p);
    editor.dispatch({ type: "restoreDraft", draft: d });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor.state.savedPath, loaded?.path]);

  const isExample = useCallback((path: string) => examples.some((e) => e.path === path), [examples]);
  const open = useMemo<OpenDesign | null>(() => {
    if (!wanted || !loaded || loaded.path !== wanted || editor.state.savedPath !== wanted) return null;
    const saved = editor.state.savedSnapshot as Raw;
    const draft = editor.state.draft as Raw;
    return {
      path: wanted, name: designName(wanted), file: basename(wanted), example: loaded.isExample || isExample(wanted),
      saved, draft, dirty: editor.isDirty, edits: editor.isDirty ? changes(saved, draft) : [],
      errors: editor.state.fieldErrors, warnings: loaded.warnings ?? [], saveError: editor.state.globalError,
    };
  }, [wanted, loaded, editor.state, editor.isDirty, isExample]);
  const openRef = useRef(open);
  openRef.current = open;

  const edit = useCallback((next: Raw, say?: string) => {
    const before = ed.current.state.draft as Raw;
    ed.current.dispatch({ type: "restoreDraft", draft: next });
    if (say) note.show({ text: say, action: { label: "Undo", run: () => ed.current.dispatch({ type: "restoreDraft", draft: before }) } });
  }, [note]);
  const discard = useCallback(() => {
    const o = openRef.current;
    if (!o?.dirty) return;
    stash.current.delete(o.path);
    const before = o.draft;
    ed.current.discard();
    note.show({ text: `Put back ${plural(o.edits.length, "change")} in ${o.name}`, action: { label: "Undo", run: () => ed.current.dispatch({ type: "restoreDraft", draft: before }) } });
  }, [note]);

  const save = useCallback(async (): Promise<boolean> => {
    takeField();
    const o = openRef.current;
    if (!o || !o.dirty) return true;
    const bad = Object.values(o.errors)[0];
    if (bad) {
      note.show({ text: `Not saved. ${bad}`, tone: "error" });
      return false;
    }
    try {
      await bridge.saveConfig(o.path, o.draft);
    } catch (e) {
      ed.current.dispatch({ type: "setGlobalError", message: words(e) });
      note.show({ text: `Not saved. ${words(e)}`, tone: "error" });
      return false;
    }
    // An older draft kept for this design must not come back over what was saved.
    stash.current.delete(o.path);
    ed.current.dispatch({ type: "saveSucceeded", path: o.path, isExample: false });
    const c = await read(o.path);
    if (c) setLoaded(c);
    return true;
  }, [bridge, note, read, setLoaded]);

  const saveCopy = useCallback(async (raw?: Raw, name?: string): Promise<string | null> => {
    takeField();
    const o = openRef.current;
    const from = raw ?? o?.draft;
    if (!from) return null;
    const dir = await bridge.defaultSaveDir().catch(() => null);
    const stem = name ?? (o ? `${o.file.replace(/\.json$/i, "")}_copy` : "new_design");
    let to: string | null;
    try {
      to = await saveDialog({ defaultPath: dir ? `${dir.replace(/[/\\]$/, "")}/${stem}.json` : `${stem}.json`, filters: [{ name: "Engine design", extensions: ["json"] }] });
    } catch (e) {
      note.show({ text: `No place to save was chosen. ${words(e)}`, tone: "error" });
      return null;
    }
    if (typeof to !== "string" || !to.trim()) return null;
    // Over the one that is open: that is saving it, and the editor must know.
    const same = (x: string) => x.replace(/\\/g, "/").toLowerCase();
    if (!raw && o && !o.example && same(to) === same(o.path)) return (await save()) ? o.path : null;
    try {
      await bridge.saveConfig(to, from);
    } catch (e) {
      note.show({ text: `Not saved. ${words(e)}`, tone: "error" });
      return null;
    }
    // The edits moved into the copy: the design they came from is as its file again.
    if (!raw && o) {
      ed.current.discard();
      stash.current.delete(o.path);
    }
    asked.current.delete(to);
    if (!(await load(to))) return null;
    go({ at: "design", path: to, view: "curves" });
    return to;
  }, [bridge, go, load, note, save]);

  const pickFile = useCallback(async () => {
    const dir = await bridge.defaultSaveDir().catch(() => null);
    try {
      const picked = await openDialog({ multiple: false, directory: false, defaultPath: dir ?? undefined, filters: [{ name: "Engine design", extensions: ["json"] }] });
      if (typeof picked === "string") go({ at: "design", path: picked, view: "curves" });
    } catch (e) {
      note.show({ text: `The file dialog did not open. ${words(e)}`, tone: "error" });
    }
  }, [bridge, go, note]);

  const forget = useCallback((path: string) => {
    const was = readStored<Known[]>(DESIGNS_KEY, []);
    setKnown(was.filter((k) => k.path !== path));
    setHidden([...readStored<string[]>(HIDDEN_KEY, []), path]);
    note.show({ text: `${designName(path)} is off the list. The file is untouched.`, action: { label: "Undo", run: () => { setKnown(was); setHidden(readStored<string[]>(HIDDEN_KEY, []).filter((p) => p !== path)); } } });
  }, [note, setHidden, setKnown]);

  const remove = useCallback((s: Study) => {
    if (isLive(s)) return;
    cfd.deleteStudy(s.id);
    note.show({ text: `Deleted ${s.name ?? (s.kind === "optimization" ? "a study" : "a run")} of ${designName(s.configPath)}`, action: { label: "Undo", run: () => void cfd.importStudies([s]) } });
  }, [cfd, note]);

  /* ---------- running ---------- */
  const [stored, setStored] = useStored<Partial<RunPrefs>>("helios.next.cfd.run", {});
  const prefs = useMemo<RunPrefs>(() => ({ ...DEFAULT_PREFS, ...stored }), [stored]);
  const setPrefs = useCallback((p: Partial<RunPrefs>) => setStored({ ...readStored<Partial<RunPrefs>>("helios.next.cfd.run", {}), ...p }), [setStored]);
  const [starting, setStarting] = useState(false);

  const busyKind = running.find((s) => s.kind === (prefs.kind === "sweep" ? "sweep" : "single-rpm"));
  const problem = runProblems(prefs)[0] ?? null;
  const runWhy = !open ? "Reading the design"
    : Object.values(open.errors)[0] ? `${Object.values(open.errors)[0]}`
    : problem ? problem
    : busyKind ? `${designName(busyKind.configPath)} is running. One at a time.`
    : null;

  const run = useCallback(async () => {
    if (starting) return;
    takeField();
    let o = openRef.current;
    if (!o) return;
    setStarting(true);
    try {
      let path = o.path;
      let raw = o.saved;
      if (o.dirty) {
        // A run reads the file. Edits that are not in it would not be in the result.
        if (o.example) {
          const to = await saveCopy();
          if (!to) return;
          path = to;
        } else if (!(await save())) return;
        raw = o.draft;
      }
      o = openRef.current;
      const opts = { config: structuredClone(raw), runNo: nextRunNo(runsOf(Object.values(cfd.state.studies), path)) };
      const overrides = findPreset(prefs.preset).overrides;
      const id = prefs.kind === "sweep" ? await cfd.startSweep(path, sweepParams(prefs, overrides), opts) : await cfd.startSingleRpm(path, singleParams(prefs, overrides), opts);
      note.clear();
      go({ at: "design", path, view: "curves", run: id }, { replace: true });
    } catch (e) {
      note.show({ text: `The run did not start. ${words(e)}`, tone: "error" });
    } finally {
      setStarting(false);
    }
  }, [starting, save, saveCopy, cfd, prefs, go, note]);

  const stop = useCallback(async (id: string) => {
    try {
      await cfd.cancelStudy(id);
    } catch (e) {
      note.show({ text: `It did not stop. ${words(e)}`, tone: "error" });
    }
  }, [cfd, note]);

  /* ---------- holds ---------- */
  useBusy("cfd-run", running.length ? `${designName(running[0]!.configPath)} is running in CFD` : null);
  const drafts = (editor.isDirty ? 1 : 0) + stash.current.size;
  useBusy("cfd-draft", drafts ? `Unsaved inputs in ${editor.isDirty && editor.state.savedPath ? designName(editor.state.savedPath) : plural(drafts, "design")}` : null);

  // A run that ends while you are elsewhere says so where you come back to.
  const was = useRef(new Map<string, string>());
  useEffect(() => {
    for (const s of studies) {
      const before = was.current.get(s.id);
      was.current.set(s.id, s.status);
      if (!before || before === s.status || !["running", "cancelling"].includes(before) || isLive(s)) continue;
      const here = place.at === "design" && place.path === s.configPath;
      if (here && shell.s.active === "cfd") continue;
      const what = s.kind === "optimization" ? "study" : "run";
      note.show({ text: `The ${what} of ${designName(s.configPath)} ${s.status === "done" ? "finished" : s.status === "error" ? "failed" : "stopped"}`, action: { label: "Open", run: () => go({ at: "design", path: s.configPath, view: s.kind === "optimization" ? "studies" : "curves", ...(s.kind === "optimization" ? { study: s.id } : { run: s.id }) }) } });
    }
  }, [studies, place, shell.s.active, note, go]);

  const value = useMemo<Hub>(() => ({
    studies, designs, examples, examplesReady, rawOf, wantRaw, place, go, cold, open,
    openError: wanted && openError?.path === wanted ? (raws.get(wanted)?.error ?? "The file could not be read") : null,
    openPath: wanted, retryOpen: () => wanted && void load(wanted),
    prefs, setPrefs, run, runWhy, stop, save, saveCopy, discard, edit, pickFile, forget, remove, note, running, starting,
  }), [studies, designs, examples, examplesReady, rawOf, wantRaw, place, go, cold, open, wanted, openError, raws, load, prefs, setPrefs, run, runWhy, stop, save, saveCopy, discard, edit, pickFile, forget, remove, note, running, starting]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export type { CfdView };
