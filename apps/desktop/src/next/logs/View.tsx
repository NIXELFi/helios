import "./logs.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { IconAdjustmentsHorizontal, IconFileExport, IconFileOff, IconFileText, IconFlag, IconFolderOpen, IconLayoutRows, IconRoute, IconX } from "@tabler/icons-react";
import { Button, Command, Icon, Mark, NoteBar, OS, Pie, ReachLine, ToolButton, cx, dateText, openMenu, openPopover, keyText, useLate, useMedia, useSize, type MenuItem } from "../kit";
import { ModuleBar, ModulePlaces, Place, PlaceHead, useCommands, useModuleActive, useModuleKeys, useModuleLive, useModulePlace, useOpenFiles, useSearchSource, useShell, useWantsWidth, matchScore, type SearchHit } from "../shell";
import { logs, useLogs, type RunEntry } from "../../lib/logs/logs-store";
import { labelForPath, resolveOpenSelection, useOpenInLogs } from "../../lib/open-in-logs";
import { loadSessionMeta, saveSessionMeta } from "../../lib/app-state";
import { userSessionIdFor } from "../../lib/load-user-session";
import { countedByTime } from "../../lib/logs/lap-selection";
import type { LoadedSession } from "../../lib/session";
import { layOver, type Laid } from "./plot";
import { Traces, Triangle, addMarker, cornersFor } from "./Traces";
import { StageMap, MiniMap } from "./StageMap";
import { Laps, NoLaps } from "./Laps";
import { FindingsPane, GG, useFindings } from "./FindingsPane";
import { Transport } from "./Transport";
import { Panel } from "./Panel";
import { openChannelSearch } from "./ChannelSearch";
import { exportCsv, exportKml, exportLayouts, importLayouts, openBundles } from "./exports";
import { dropFiles, findRun, loadRun, openLog, openPaths, refusal, removeRun } from "./runs";
import { copyPicture } from "./picture";
import { notes, useLogsNote } from "./note";
import { rememberRun } from "./summary";
import { putMoment, removeMoment } from "./moments";
import { layoutForWorkspace, builtins, skippedText } from "./layouts";
import { newMath, openMath } from "./MathPanel";
import { EmptyLogs } from "./EmptyLogs";
import { cleanTrack } from "./compute/geo";
import { lapName } from "./compute/lap";
import { channelName, cutMiddle, durationText, lapTime, pairName, shortRunName } from "./names";
import {
  axisFor, currentLayout, currentPair, did, dismissUndo, lapsUsable, moveLayout, moveTo, newLayout, nudge, openLayout, openRun, pickUnderCursor, removeLayout, renameLayout, resetLayout,
  clearRef, compareWhole, setMain, setRef, setUi, showOpened, showWhole, stepLap, swapPair, takeBack, ui, undoLast, usePair, useUi, useUndoNote, useViewState, wholeMenu, windowOf, zoomBy, type Pair,
} from "./model";

interface LogsPlace { run?: string | null; path?: string; layout?: string }

export function View() {
  const { s: shell } = useShell();
  const active = useModuleActive();
  const live = useModuleLive();
  const [place, go] = useModulePlace<LogsPlace>("logs", {});
  const phase = useLogs((x) => x.phase);
  const sessions = useLogs((x) => x.sessions);
  const runs = useLogs((x) => x.runs);
  const failures = useLogs((x) => x.failures);
  const primaryId = useLogs((x) => x.primaryId);
  const pair = usePair();
  const u = useUi((x) => x);
  const layout = currentLayout(u);
  const [box, size] = useSize<HTMLDivElement>();
  const short = useMedia("(max-height: 799px)");
  const small = useMedia("(max-width: 1300px)");
  const [drop, setDrop] = useState(false);
  const openedFirst = useRef(false);

  useEffect(() => { void logs.boot().then(() => setTimeout(() => { openedFirst.current = true; }, 0)); return () => logs.flush(); }, []);
  useWantsWidth("logs", active && small && sessions.length > 0);

  /* ---- playback: never while hidden, and the updater is told the truth ---- */
  useEffect(() => {
    logs.playback.window = () => windowOf();
    const tell = () => shell.setLogsPlaying(logs.playback.playing);
    tell();
    const off = logs.playback.subscribe(tell);
    return () => {
      off();
      logs.playback.pause();
      logs.playback.window = null;
      shell.setLogsPlaying(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { if (!live) logs.playback.pause(); }, [live]);
  useEffect(() => { if (!pair.run) logs.playback.pause(); }, [pair.run]);

  /* ---- where we are, for Back ---- */
  const wantRun = place.run ?? null;
  const handled = useRef<string | null>(null);
  const waiting = !!wantRun && wantRun !== primaryId && runs.some((r) => r.id === wantRun && r.status === "loading");
  useEffect(() => {
    if (phase !== "ready") return;
    if (place.layout) openLayout(place.layout);
    const key = `${wantRun ?? ""}|${place.path ?? ""}`;
    if (handled.current === key || waiting) return;
    const have = logs.get();
    if (wantRun && wantRun !== have.primaryId && have.sessions.some((x) => x.id === wantRun)) openRun(wantRun);
    else if (wantRun && wantRun !== have.primaryId && have.runs.some((r) => r.id === wantRun)) void logs.load(wantRun).then((ok) => { if (ok) showOpened(logs.get().sessions.filter((x) => x.id === wantRun)); });
    else if (place.path && !have.sessions.some((x) => x.sourcePath === place.path)) void openPaths([place.path]);
    handled.current = key;
    // Only when the place changes, or the run it names has arrived.
  }, [wantRun, place.path, place.layout, phase, waiting]);
  useEffect(() => {
    if (phase !== "ready" || !primaryId || waiting || primaryId === place.run) return;
    handled.current = `${primaryId}|`;
    go({ run: primaryId }, { replace: !openedFirst.current });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [primaryId, phase, waiting]);

  /* ---- files from elsewhere ---- */
  useOpenInLogs(useCallback((detail) => {
    detail.paths.forEach((p, i) => {
      const label = labelForPath(detail, i);
      const id = userSessionIdFor(p);
      try {
        if (label && !loadSessionMeta(id)?.label) saveSessionMeta(id, { label });
      } catch { /* a name only */ }
    });
    void logs.add(detail.paths).then(({ opened }) => {
      showOpened(opened);
      const sel = detail.selection;
      if (!sel) return;
      const r = resolveOpenSelection(sel, opened);
      const l = sel.workspace ? layoutForWorkspace(sel.workspace, ui.getState().layouts) : undefined;
      if (l) openLayout(l.id);
      if (r.primaryId) logs.setCurrent(r.primaryId);
      if (r.main || r.ref) {
        const cur = logs.lapSelection.get();
        logs.lapSelection.set({ ...cur, main: r.main ?? cur.main, ref: r.ref ?? cur.ref });
      }
      if (r.zoom) logs.view.setZoom(r.zoom);
      const at = r.zoom?.startUs ?? currentPair().main?.startUs;
      if (at !== undefined) moveTo(at);
      ui.setState({ whole: !!r.zoom && !r.main });
    });
  }, []), { drainsPending: true });
  useOpenFiles(useCallback((paths: string[]) => {
    const bundles = paths.filter((p) => /\.helios$/i.test(p));
    const data = paths.filter((p) => !/\.helios$/i.test(p));
    if (bundles.length) void openBundles(bundles);
    if (data.length) void openPaths(data);
  }, []));

  /* ---- what is drawn ---- */
  const revision = sessions.reduce((a, x) => a + x.store.revision, 0);
  const laid: Laid | null = useMemo(() => {
    const ax = axisFor(pair, u.axis);
    return ax ? layOver(ax, pair.ref, pair.overlays.map((o) => o.subject)) : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pair, u.axis, revision]);
  // Another lap is on screen (cut again, handed over, undone): the cursor and the zoom belong inside it.
  const mainKey = pair.main ? `${pair.main.key}:${pair.main.startUs}:${pair.main.endUs}` : "";
  useEffect(() => {
    const m = currentPair().main;
    if (!m?.lap) return;
    const z = logs.view.get().zoomRange;
    if (z && (z.endUs <= m.startUs || z.startUs >= m.endUs)) logs.view.set({ ...logs.view.get(), zoomRange: null });
    const c = logs.cursor.get();
    if (c < m.startUs || c > m.endUs) logs.cursor.emit(Math.ceil(m.startUs));
  }, [mainKey]);
  const folded = u.sun || (u.fold ?? short);
  const usable = lapsUsable(pair.run);
  const narrow = size.w > 0 && size.w - (u.panel && pair.run ? 320 : 0) < 1000;

  /* ---- keys ---- */
  const none = sessions.length === 0;
  useModuleKeys({
    " ": none ? null : (e) => {
      const t = e.target as HTMLElement | null;
      // Space presses a button, opens a menu, picks an option.
      if (t?.closest("button, a, [role=menuitem], [role=tab], [role=radio], [role=checkbox], [role=option], summary")) return false;
      logs.playback.toggle();
    },
    ArrowLeft: none ? null : [(e) => arrow(e, -1, false), { repeat: true }],
    ArrowRight: none ? null : [(e) => arrow(e, 1, false), { repeat: true }],
    "Shift+ArrowLeft": none ? null : [(e) => arrow(e, -1, true), { repeat: true }],
    "Shift+ArrowRight": none ? null : [(e) => arrow(e, 1, true), { repeat: true }],
    "[": none ? null : () => stepLap(-1),
    "]": none ? null : () => stepLap(1),
    m: none ? null : () => pickUnderCursor("main"),
    r: none ? null : () => pickUnderCursor("ref"),
    x: none ? null : () => swapPair(),
    u: none ? null : () => void logs.view.popZoom(),
    "+": none ? null : () => zoomBy(0.5),
    "-": none ? null : () => zoomBy(2),
    f: none ? null : () => setUi({ fold: !folded }),
    a: none ? null : () => openChannelSearch(document.querySelector(".nx-logs-rl .nx-tb:last-child") ?? document.body),
    "Shift+s": none ? null : () => setUi({ sun: !u.sun }),
    s: none ? null : () => setUi({ skim: !u.skim }),
    n: none ? null : () => setUi({ naming: logs.cursor.get() }),
    d: none ? null : () => addMarker(logs.cursor.get()),
    "?": () => openKeys(),
    "Mod+O": () => void openLog(),
    // Logs' own undo owns the key, even with nothing left to take back.
    "Mod+Z": () => { undoLast(); },
    Escape: u.picking ? () => setUi({ picking: false }) : null,
    ...Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`Mod+${i + 1}`, u.layouts[i] ? () => openLayout(u.layouts[i]!.id) : null])),
  });

  /* ---- search ---- */
  useCommands(() => [
    { id: "logs.open", title: "Open a log...", also: "csv file motec link", keys: "Mod+O", module: "logs", icon: IconFolderOpen, run: () => void openLog() },
    ...u.layouts.map((l, i) => ({ id: `logs.layout.${l.id}`, title: `Layout ${l.label}`, also: "workspace", keys: i < 9 ? `Mod+${i + 1}` : undefined, module: "logs" as const, fact: l.id === u.layoutId ? "On screen" : undefined, run: () => openLayout(l.id) })),
    { id: "logs.import", title: "Open layouts from a file...", also: "import workspace helios bundle", module: "logs", run: () => void importLayouts() },
    { id: "logs.math", title: "New math channel...", also: "formula expression", module: "logs", run: newMath },
    ...(none ? [] : [
      { id: "logs.mathlist", title: "Math channels...", also: "formula expression edit list", module: "logs" as const, run: () => setUi({ panel: true, panelTab: "math" }) },
      { id: "logs.channel", title: "Add a channel...", also: "trace pane tile", keys: "a", module: "logs" as const, run: () => openChannelSearch(document.querySelector(".nx-logs-rl .nx-tb:last-child") ?? document.body) },
      { id: "logs.moment", title: "Name this moment...", also: "marker datum annotate", keys: "n", module: "logs" as const, run: () => setUi({ naming: logs.cursor.get() }) },
      { id: "logs.marker", title: "Put a marker at the cursor", also: "datum", keys: "d", module: "logs" as const, run: () => addMarker(logs.cursor.get()) },
      { id: "logs.clearmarkers", title: "Remove all markers", also: "clear datums", module: "logs" as const, run: clearMarkers },
      { id: "logs.resetzoom", title: "Show the whole lap", also: "reset zoom", module: "logs" as const, run: () => logs.view.resetZoom() },
      { id: "logs.zoomout", title: "Zoom out one step", keys: "u", also: "undo zoom back", module: "logs" as const, run: () => void logs.view.popZoom() },
      { id: "logs.whole", title: u.whole ? "Show one lap" : "Show the whole run", module: "logs" as const, run: () => showWhole(!u.whole) },
      { id: "logs.csv", title: "Save the run as CSV...", also: "export", module: "logs" as const, run: () => pair.run && void exportCsv(pair.run, false) },
      { id: "logs.kml", title: "Save the track as KML...", also: "export google earth", module: "logs" as const, run: () => pair.run && void exportKml(pair.run) },
      { id: "logs.line", title: "Set the start line...", also: "lap detection beacon", module: "logs" as const, run: () => setUi({ picking: true, fold: false }) },
      { id: "logs.setup", title: "How laps are found...", also: "lap detection config", module: "logs" as const, run: () => setUi({ panel: true, panelTab: "run" }) },
      { id: "logs.swap", title: "Swap main and reference", module: "logs" as const, why: pair.ref ? null : pair.mainRef ? "No reference lap" : "No reference", run: swapPair },
      { id: "logs.noref", title: "Clear the reference", also: "hide delta", module: "logs" as const, why: pair.ref ? null : pair.mainRef ? "No reference lap" : "No reference", run: clearRef },
      ...sessions.filter((x) => x.id !== pair.run?.id).slice(0, 12).map((x) => ({ id: `logs.whole.${x.id}`, title: `Compare the whole run with ${x.label}`, also: "overlay reference", module: "logs" as const, run: () => compareWhole(x.id) })),
      ...lapCommands(pair),
    ]),
  ], [u.layouts, u.layoutId, u.whole, none, pair, sessions]);
  useSearchSource({
    id: "logs-channels", label: "Channels", scope: "In the run on screen",
    search: (q) => (logs.current()?.store.list() ?? []).map((m): SearchHit => ({
      id: `ch:${m.id}`, kind: "channel", title: channelName(m), fact: m.group, score: matchScore(q, channelName(m)) || matchScore(q, m.id) * 0.8,
      open: () => { shell.activate("logs"); setUi({ panel: true, panelTab: m.source === "math" ? "math" : "channel", channelId: m.id, pane: null }); if (m.source === "math") openMath(m.id); },
    })).filter((h) => h.score > 0).slice(0, 12),
  });

  // For Today: the last run seen here, without its file.
  useEffect(() => {
    const run = pair.run;
    if (!run || !active) return;
    const t = setTimeout(() => rememberRun(run), 1500);
    return () => clearTimeout(t);
  }, [pair.run, active]);

  const note = useLogsNote();
  const undo = useUndoNote();
  useEffect(() => { if (undo) notes.clear(); }, [undo]);

  const facts = pair.run ? runLine(pair.run, sessions) : undefined;
  const panelW = size.w > 1500 ? 360 : 320;
  const showPanel = u.panel && !!pair.run;

  return (
    <div ref={box} className={cx("nx-logs", folded && "nx-folded", drop && "nx-dropping", u.sun && "nx-logs-sunlight", narrow && "nx-narrow")} data-os={OS}
      onDragOver={(e) => { if (![...e.dataTransfer.types].includes("Files")) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; setDrop(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop(false); }}
      onDrop={(e) => { if (!e.dataTransfer.files.length) return; e.preventDefault(); e.stopPropagation(); setDrop(false); void dropFiles(e.dataTransfer); }}>
      <ModuleBar title={pair.run ? pair.run.label : "Logs"} titleTail={!!pair.run} sub={facts}
        titleMenu={pair.run ? () => titleMenu(pair.run!, sessions) : undefined}
        center={sessions.length ? <Transport pair={pair} /> : undefined}
        commands={sessions.length ? (
          <span className="nx-logs-cmds" data-no-window-drag>
            <Button className="nx-logs-nmb" onClick={() => setUi({ naming: logs.cursor.get() })}>Name moment...</Button>
            <span className="nx-logs-nmi"><ToolButton icon={IconFlag} label="Name moment..." onClick={() => setUi({ naming: logs.cursor.get() })} /></span>
            <span className="nx-logs-exp"><ToolButton icon={IconFileExport} label="Export" menu onClick={(e) => openMenu(e.currentTarget, exportMenu(pair), { align: "end", label: "Export" })} /></span>
            <ToolButton icon={IconAdjustmentsHorizontal} label="More" menu onClick={(e) => openMenu(e.currentTarget, moreMenu(pair, shell.appVersion), { align: "end" })} />
          </span>
        ) : undefined}
        inspector={pair.run ? { shown: u.panel, onChange: (panel) => setUi({ panel }) } : undefined} />
      <ModulePlaces label="Logs">
        <RunPlaces sessions={sessions} runs={runs} primaryId={primaryId} />
        <Place label="Open a log..." icon={IconFolderOpen} onOpen={() => void openLog()} testId="open-log" />
        <PlaceHead>Layouts</PlaceHead>
        {u.layouts.map((l, i) => !l.from && <LayoutPlace key={l.id} id={l.id} label={l.label} at={i} current={l.id === u.layoutId && sessions.length > 0} />)}
        <Place label="New layout" icon={IconLayoutRows} onOpen={() => newLayout("Layout", [])} />
        {/* What the shipped workspaces hold. They keep their own widgets. */}
        {u.layouts.some((l) => l.from) && <PlaceHead>Classic layouts</PlaceHead>}
        {u.layouts.map((l, i) => l.from && <LayoutPlace key={l.id} id={l.id} label={l.label} shown={l.label.replace(/^From /, "")} at={i} current={l.id === u.layoutId && sessions.length > 0} />)}
      </ModulePlaces>

      <div className="nx-logs-main">
        <Banner failures={failures} pair={pair} usable={usable} folded={folded} />
        {sessions.length === 0 ? (
          <FirstPaint phase={phase} runs={runs} />
        ) : pair.run && laid ? (
          <>
            {!folded ? (
              <div className="nx-logs-stage">
                <StageMap pair={pair} laid={laid} />
                {narrow ? <OneColumn pair={pair} laid={laid} usable={usable} /> : <>
                  {usable ? <Laps pair={pair} /> : <NoLaps pair={pair} hasTrack={!!cleanTrack(pair.run)} />}
                  <FindingsPane pair={pair} laid={laid} />
                </>}
                {size.w >= 1440 && <GGCol pair={pair} laid={laid} />}
              </div>
            ) : <FoldLine pair={pair} />}
            {u.picking && folded && <p className="nx-logs-line2 nx-q">The track is folded away. <Command onClick={() => setUi({ fold: false })}>Show it</Command></p>}
            <Traces pair={pair} laid={laid} layout={layout} compact={short} />
            {pair.ref && !pair.mainRef && <WholeLine pair={pair} />}
            {layout.skipped?.length ? <Skipped n={layout.skipped} id={layout.id} /> : null}
          </>
        ) : null}
        {u.naming !== null && pair.run && <MomentLine key={u.naming} us={u.naming} pair={pair} />}
        {note ? <NoteBar note={{ text: note.text, tone: note.tone }} onClear={notes.clear} /> : undo ? <NoteBar note={{ text: undo.text, action: { label: "Undo", run: () => takeBack(undo), keep: true } }} onClear={dismissUndo} /> : u.unsaved ? <NoteBar note={{ text: "This computer's storage for Helios is full. Changes to layouts last until Helios closes.", tone: "error" }} onClear={() => ui.setState({ unsaved: false })} /> : null}
      </div>
      {showPanel && <div className="nx-logs-side" style={{ width: panelW }}><Panel pair={pair} /></div>}
    </div>
  );
}

function arrow(e: KeyboardEvent, dir: 1 | -1, big: boolean): boolean | void {
  const t = e.target as HTMLElement | null;
  if (t?.closest("[role=tab], [role=radiogroup], [role=separator], [role=listbox][aria-orientation=horizontal]")) return false;
  nudge(dir, big);
}

function clearMarkers(): void {
  const before = logs.view.get().datums.slice();
  if (!before.length) return;
  logs.view.clearDatums();
  did(`Removed ${before.length === 1 ? "the marker" : `${before.length} markers`}.`, () => before.forEach((d) => logs.view.addDatum(d)));
}

/** The second line: only what the file says. */
function runLine(run: LoadedSession, all: readonly LoadedSession[]): string {
  const f = run.facts ?? {};
  const parts = [f.date ? dateText(f.date) : "", f.venue ?? f.event ?? "", window.innerWidth >= 1600 ? (f.car ?? "") : ""].filter(Boolean);
  if (!parts.length) {
    const ext = run.store.extentUs();
    parts.push(durationText(ext.endUs - ext.startUs));
    const n = countedByTime(run.laps).length;
    if (n) parts.push(`${n} ${n === 1 ? "lap" : "laps"}`);
    else if (all.length < 1) parts.push("");
  }
  return parts.join(", ");
}

function titleMenu(run: LoadedSession, all: readonly LoadedSession[]): MenuItem[] {
  return [
    ...all.map((x) => ({ label: x.label, checked: x.id === run.id, run: () => openRun(x.id) })),
    "-" as const,
    { label: "Details of this run", run: () => setUi({ panel: true, panelTab: "run" as const }) },
    { label: "Open a log...", keys: "Mod+O", run: () => void openLog() },
  ];
}

export function runMenu(x: LoadedSession, sessions: readonly LoadedSession[]): MenuItem[] {
  const cur = logs.get().primaryId === x.id;
  const best = x.laps && x.laps.bestLapIndex >= 0 ? { sessionId: x.id, lapIndex: x.laps.bestLapIndex } : null;
  const now = currentPair();
  // Laps are compared by lap. Without one on both sides, the whole runs are laid over each other by time.
  const hasLap = lapsUsable(now.run);
  const byLap = !!best && hasLap;
  const on = !now.mainRef && now.ref?.session.id === x.id;
  return [
    { label: "Open", run: () => openRun(x.id) },
    (byLap || cur) && { label: best ? `Compare with its ${lapName(x.laps!.laps, best.lapIndex).toLowerCase()}` : "Compare", why: !best ? "It has no counted lap" : cur ? "It is on screen" : null, run: () => best && setRef(best) },
    !cur && (!byLap || !now.mainRef) && { label: byLap || now.mainRef ? "Compare the whole runs" : "Compare", checked: on, run: () => compareWhole(on ? null : x.id) },
    "-",
    { label: "Details", run: () => { openRun(x.id); setUi({ panel: true, panelTab: "run" }); } },
    { label: "Save as CSV...", run: () => void exportCsv(x, false) },
    "-",
    { label: "Remove from this list", why: sessions.length ? null : "", run: () => removeRun(x.id) },
  ];
}

function RunPlaces({ sessions, runs, primaryId }: { sessions: readonly LoadedSession[]; runs: readonly RunEntry[]; primaryId: string | null }) {
  return (
    <>
      {sessions.map((x) => (
        <Place key={x.id} label={cutMiddle(x.label, OS === "win" ? 14 : 17)} icon={IconRoute} current={x.id === primaryId} onOpen={() => openRun(x.id)} menu={() => runMenu(x, sessions)} testId="run" onClose={() => removeRun(x.id)} />
      ))}
      {runs.map((r) => (
        <Place key={r.id} label={cutMiddle(r.label, OS === "win" ? 14 : 17)} lead={r.status === "loading" ? <Pie value={null} label="Reading" /> : <Icon as={r.status === "missing" || r.status === "failed" ? IconFileOff : IconFileText} />}
          why={r.status === "loading" ? "It is being read" : null}
          onOpen={() => (r.status === "missing" ? void findRun(r.id) : void loadRun(r.id))}
          menu={() => [
            r.status === "missing" ? { label: "Find the file...", run: () => void findRun(r.id) } : { label: "Open", why: r.status === "loading" ? "It is being read" : null, run: () => void loadRun(r.id) },
            (r.status === "missing" || r.status === "failed") && { label: "Try again", run: () => void loadRun(r.id) },
            "-",
            { label: "Remove from this list", run: () => removeRun(r.id) },
          ]} onClose={() => removeRun(r.id)} />
      ))}
    </>
  );
}

function LayoutPlace({ id, label, shown, at, current }: { id: string; label: string; shown?: string; at: number; current: boolean }) {
  const n = useUi((s) => s.layouts.length);
  const shipped = builtins().some((b) => b.id === id);
  return (
    <Place label={shown ?? label} icon={IconLayoutRows} current={current} onOpen={() => openLayout(id)} menu={() => [
      { label: "Open", keys: at < 9 ? `Mod+${at + 1}` : undefined, run: () => openLayout(id) },
      { label: "Rename...", run: () => renameLine(id, label) },
      { label: "Duplicate", run: () => { const l = ui.getState().layouts.find((x) => x.id === id); if (l) newLayout(l.label, JSON.parse(JSON.stringify(l.panes)), id); } },
      { label: "Save to a file...", run: () => { const l = ui.getState().layouts.find((x) => x.id === id); if (l) void exportLayouts([l], appVersion); } },
      "-",
      { label: "Move up", why: at ? null : "It is the first", run: () => moveLayout(id, -1) },
      { label: "Move down", why: at < n - 1 ? null : "It is the last", run: () => moveLayout(id, 1) },
      "-",
      shipped && { label: "Put it back as it came", run: () => resetLayout(id) },
      { label: "Remove", why: n > 1 ? null : "The last layout stays", run: () => removeLayout(id) },
    ]} />
  );
}
let appVersion = "dev";

function renameLine(id: string, label: string): void {
  const at = [...document.querySelectorAll<HTMLElement>(".nx-pl")].find((e) => e.textContent === label || e.textContent === label.replace(/^From /, "")) ?? document.body;
  openPopover(at, (close) => <RenameBox value={label} onDone={(v) => { close(); if (v) renameLayout(id, v); }} />, { label: "Rename the layout", width: 260, align: "start" });
}
function RenameBox({ value, onDone }: { value: string; onDone: (v: string | null) => void }) {
  const [v, set] = useState(value);
  return (
    <label className="nx-field">
      <input data-autofocus value={v} aria-label="Layout name" maxLength={120} onChange={(e) => set(e.target.value)} onFocus={(e) => e.currentTarget.select()} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); onDone(v.trim() || null); } }} />
    </label>
  );
}

function exportMenu(pair: Pair): MenuItem[] {
  return [
    { label: "The run as CSV...", run: () => pair.run && void exportCsv(pair.run, false) },
    { label: "The zoomed part as CSV...", why: logs.view.get().zoomRange ? null : "Nothing is zoomed", run: () => pair.run && void exportCsv(pair.run, true) },
    { label: "The track as KML...", why: pair.run && cleanTrack(pair.run) ? null : "No position in this run", run: () => pair.run && void exportKml(pair.run) },
  ];
}

function moreMenu(pair: Pair, version: string): MenuItem[] {
  appVersion = version;
  const s = ui.getState();
  const marks = logs.view.get().datums.length;
  return [
    { label: "Open a log...", keys: "Mod+O", run: () => void openLog() },
    { label: "Add a channel...", keys: "a", run: () => openChannelSearch(document.querySelector(".nx-logs-rl .nx-tb:last-child") ?? document.body) },
    { label: "New math channel...", run: newMath },
    { label: "Math channels...", run: () => setUi({ panel: true, panelTab: "math" }) },
    "-",
    { label: "Whole run", checked: s.whole, run: () => showWhole(!s.whole) },
    { label: "Compare the whole run with", items: logs.get().sessions.length > 1 ? wholeMenu(pair) : undefined, why: logs.get().sessions.length > 1 ? null : "Open another run first" },
    { label: "Distance across", checked: s.axis === "distance" && !s.whole, why: s.whole ? "The whole run is by time" : pair.main?.dist ? null : "No channel here gives a speed", run: () => setUi({ axis: s.axis === "distance" ? "time" : "distance" }) },
    { label: "Fold the track and laps", keys: "f", checked: s.sun || (s.fold ?? window.innerHeight < 800), run: () => setUi({ fold: !(s.fold ?? window.innerHeight < 800) }) },
    { label: "For bright sun", keys: "Shift+S", checked: s.sun, run: () => setUi({ sun: !s.sun }) },
    { label: "Skim with the pointer", keys: "s", checked: s.skim, run: () => setUi({ skim: !s.skim }) },
    "-",
    { label: "Laid over", items: pair.overlays.length ? [...pair.overlays.map((o) => ({ label: pairName(o.subject.session, o.ref.lapIndex, logs.get().sessions), checked: true, run: () => logs.lapSelection.toggleOverlay(o.ref) })), "-" as const, { label: "Clear", run: () => logs.lapSelection.clearOverlays() }] : undefined, why: pair.overlays.length ? null : "No laps are laid over. Shift click a lap" },
    { label: "Remove all markers", why: marks ? null : "No markers", run: clearMarkers },
    "-",
    { label: "Copy picture", run: () => void copyPicture(pair) },
    { label: "Export", items: exportMenu(pair) },
    { label: "Layouts", items: [
      { label: "Open from a file...", run: () => void importLayouts() },
      { label: "Save this one...", run: () => void exportLayouts([currentLayout()], version) },
      { label: "Save all...", run: () => void exportLayouts(ui.getState().layouts, version) },
    ] },
    "-",
    { label: "Edit tiles in the classic view", why: "Settings, General, Interface: Classic", run: () => {} },
    { label: "Keys", keys: "?", run: openKeys },
  ];
}

function lapCommands(pair: Pair) {
  const run = pair.run;
  if (!run?.laps) return [];
  const order = countedByTime(run.laps);
  const out: { id: string; title: string; fact?: string; also?: string; module: "logs"; run: () => void }[] = [];
  const at = (i: number) => ({ sessionId: run.id, lapIndex: i });
  if (order[0] !== undefined) out.push({ id: "logs.best", title: "Best lap as main", fact: lapTime(run.laps.laps[order[0]]!.durationS), module: "logs", run: () => setMain(at(order[0]!)) });
  if (order[1] !== undefined) out.push({ id: "logs.second", title: "Second best as reference", fact: lapTime(run.laps.laps[order[1]]!.durationS), module: "logs", run: () => setRef(at(order[1]!)) });
  for (const i of [...order].sort((a, b) => a - b).slice(0, 30)) {
    const n = lapName(run.laps.laps, i);
    const t = lapTime(run.laps.laps[i]!.durationS);
    out.push({ id: `logs.m${i}`, title: `${n} as main`, fact: t, module: "logs", run: () => setMain(at(i)) }, { id: `logs.r${i}`, title: `${n} as reference`, fact: t, module: "logs", run: () => setRef(at(i)) });
  }
  return out;
}

function openKeys(): void {
  const rows: [string, string][] = [
    ["Space", "Play and stop"], ["ArrowLeft", "Step back, with Shift ten times as far"], ["ArrowRight", "Step on"], ["[", "Lap before"], ["]", "Lap after"],
    ["m", "Lap under the cursor is main"], ["r", "Lap under the cursor is the reference"], ["x", "Swap the two"], ["o", "Lay a lap over, in the lap list"],
    ["u", "Zoom out one step"], ["+", "Zoom in"], ["-", "Zoom out"], ["n", "Name this moment"], ["d", "Put a marker"], ["a", "Add a channel"], ["f", "Fold the track and laps"], ["s", "Skim with the pointer"], ["Shift+S", "For bright sun"],
    ["Mod+1", "First layout, to Mod 9"], ["Mod+O", "Open a log"], ["Mod+Z", "Take back"],
  ];
  // Under More. Without it (no run yet, or no room for it) in the middle.
  const more = [...document.querySelectorAll<HTMLElement>(".nx-logs-cmds .nx-tb[aria-haspopup]")].find((e) => e.getBoundingClientRect().width > 0);
  const width = Math.min(720, window.innerWidth - 32);
  openPopover(more ?? { x: Math.round((window.innerWidth - width) / 2), y: Math.round(Math.max(60, window.innerHeight * 0.16)) }, (close) => (
    <div>
    <div className="nx-logs-pph nx-logs-keysh"><span className="nx-b6">Keys in Logs</span><ToolButton icon={IconX} label="Close" onClick={close} /></div>
    <div className="nx-logs-keys">
      {rows.map(([k, t]) => [<kbd key={k}>{k === "+" || k === "-" ? k : keyText(k)}</kbd>, <span key={`${k}t`}>{t.replace("Mod 9", keyText("Mod+9"))}</span>])}
      <kbd>Drag</kbd><span>Moves the cursor. On the ruler, or with Shift: zoom</span>
      <kbd>Double click</kbd><span>All of it again</span>
      <kbd>{keyText("Mod+E").replace("E", "wheel")}</kbd><span>Zoom at the pointer. On the ruler, the wheel alone</span>
      <kbd>Shift click</kbd><span>Marker on a trace, lay over in the lap list</span>
      <kbd>{OS === "mac" ? "Option click" : "Alt click"}</kbd><span>Remove the marker</span>
    </div>
    </div>
  ), { label: "Keys in Logs", width, align: "end" });
}

/* ---------- pieces ---------- */

function Banner({ failures, pair, usable, folded }: { failures: readonly { path: string; reason: string }[]; pair: Pair; usable: boolean; folded: boolean }) {
  const bad = failures.filter((f) => f.path).map((f) => refusal(f.path, f.reason));
  if (bad.length) {
    return (
      <div className="nx-logs-line" role="alert">
        <Icon as={IconFileText} />
        <div className="nx-logs-linet">
          {bad.slice(0, 3).map((b) => <div key={b.name}><b className="nx-b6">{b.name}</b> {b.words}</div>)}
          {bad.length > 3 && <div className="nx-q">{bad.length - 3} more could not be opened.</div>}
        </div>
        <Button small onClick={() => void openLog()}>Open a log...</Button>
        <ToolButton icon={IconX} label="Dismiss" size={14} onClick={() => logs.clearFailures()} />
      </div>
    );
  }
  if (pair.run && !usable && folded) {
    return <div className="nx-logs-line"><Mark name="ask" title="" className="nx-logs-hide" /><span>No start line{pair.run.facts?.venue ? ` for ${pair.run.facts.venue}` : ""}. The run is shown by time.</span><Button small onClick={() => setUi({ fold: false, picking: !!cleanTrack(pair.run!), panel: !cleanTrack(pair.run!) })}>Set it...</Button></div>;
  }
  return null;
}

function FirstPaint({ phase, runs }: { phase: string; runs: readonly RunEntry[] }) {
  const late = useLate(phase !== "ready");
  if (phase === "ready" || (phase !== "booting" && phase !== "idle")) return <EmptyLogs runs={runs} />;
  return (
    <div className="nx-logs-boot" role="status">
      {late && <><div className="nx-logs-bootmap nx-stage"><p className="nx-q">Reading {runs.find((r) => r.status === "loading")?.label ?? "the last run"}</p></div><div className="nx-logs-bootrows">{Array.from({ length: 5 }, (_, i) => <i key={i} />)}</div></>}
    </div>
  );
}

/** Half a screen: laps and what was found share a column. */
function OneColumn({ pair, laid, usable }: { pair: Pair; laid: Laid; usable: boolean }) {
  const [tab, setTab] = useState<"laps" | "found">("laps");
  const f = useFindings(pair);
  const tabs = (
    <div className="nx-logs-tabs nx-logs-tabsin" role="tablist" aria-label="Laps and findings">
      <button type="button" role="tab" aria-selected={tab === "laps"} onClick={() => setTab("laps")}>Laps</button>
      <button type="button" role="tab" aria-selected={tab === "found"} onClick={() => setTab("found")}>{f?.list.length ? `Findings ${f.list.length}` : "Findings"}</button>
    </div>
  );
  if (tab === "found") return <div className="nx-logs-laps"><div className="nx-logs-h">{tabs}</div><FindingsPane pair={pair} laid={laid} tabs={false} /></div>;
  return usable ? <Laps pair={pair} extra={tabs} /> : <div className="nx-logs-laps"><div className="nx-logs-h">{tabs}</div><NoLaps pair={pair} hasTrack={!!cleanTrack(pair.run!)} /></div>;
}

function GGCol({ pair, laid }: { pair: Pair; laid: Laid }) {
  if (window.innerWidth < 1700 || !pair.run || !pair.run.store.get("imu.lat_g") || !pair.run.store.get("imu.long_g")) return null;
  return <aside className="nx-logs-gg" aria-label="G-G"><GG pair={pair} laid={laid} head /></aside>;
}

/** The stage folded to one line: the track, the laps, what was found. */
function FoldLine({ pair }: { pair: Pair }) {
  const f = useFindings(pair);
  const run = pair.run!;
  const laps = run.laps?.laps ?? [];
  const red = f?.list.some((x) => x.red);
  const row = useRef<HTMLDivElement>(null);
  const cur = pair.mainRef?.lapIndex ?? -1;
  useEffect(() => { row.current?.querySelector(`[data-chip="${cur}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [cur, run.id]);
  return (
    <div className="nx-logs-fold" role="group" aria-label="Laps">
      <button type="button" className="nx-logs-mini" aria-label="Show the track and laps" data-tip="Show the track and laps" data-chord="f" onClick={() => setUi({ fold: false, sun: false })}>{cleanTrack(run) ? <MiniMap pair={pair} /> : <span className="nx-q nx-s12">Laps</span>}</button>
      <div ref={row} className="nx-logs-chips" onWheel={(e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY; }}>
        {laps.map((l, i) => {
          const ref = { sessionId: run.id, lapIndex: i };
          const on = i === cur;
          const isRef = pair.refRef?.sessionId === run.id && pair.refRef.lapIndex === i;
          return (
            <button key={i} type="button" data-chip={i} className={cx("nx-logs-chip", on && "nx-on", !l.trusted && "nx-dim")} aria-pressed={on} onClick={(e) => (e.metaKey || e.ctrlKey ? setRef(ref) : setMain(ref))}>
              <span className="nx-logs-cn2">{lapName(laps, i).replace(/^Lap /, "")}</span><span className={cx("nx-num", run.laps?.bestLapIndex === i && "nx-b6")}>{lapTime(l.durationS)}</span>{isRef && <i className="nx-logs-mr" aria-label="Reference" />}
            </button>
          );
        })}
        {laps.length === 0 && <span className="nx-q">No laps</span>}
      </div>
      <Command className={cx("nx-logs-foldf", red && "nx-danger")} onClick={() => setUi({ fold: false, sun: false, tab: "findings" })}>{red && <Triangle />}{f?.list.length ? `${f.list.length} ${f.list.length === 1 ? "finding" : "findings"}` : "Findings"}</Command>
    </div>
  );
}

/** Two whole runs on screen: how they are lined up, and what that leaves out. */
export function WholeLine({ pair }: { pair: Pair }) {
  const sessions = useLogs((s) => s.sessions);
  const { main, ref } = pair;
  if (!main || !ref) return null;
  const a = shortRunName(main.session, sessions), b = shortRunName(ref.session, sessions);
  const more = ref.endUs - ref.startUs - (main.endUs - main.startUs);
  const ends = more > 5e5 ? ` ${b} runs ${durationText(more)} longer; swap the two to see its end.` : more < -5e5 ? ` ${b} ends ${durationText(-more)} earlier.` : "";
  return (
    <div className="nx-logs-line2 nx-q nx-s12 nx-logs-whline" data-t="whole-line">
      <span>{`${b} is laid over ${a} by time, both from their start.${ends} Distance and the delta need laps.`}</span>
      <Command onClick={swapPair}>Swap</Command>
      <Command onClick={clearRef}>Clear</Command>
    </div>
  );
}

function Skipped({ n, id }: { n: readonly string[]; id: string }) {
  const [gone, setGone] = useState(false);
  if (gone) return null;
  return <div className="nx-logs-line2 nx-q nx-s12"><span className="nx-cut">{skippedText(n)}</span><Command onClick={() => { setGone(true); ui.setState({ layouts: ui.getState().layouts.map((l) => (l.id === id ? { ...l, skipped: undefined } : l)) }); }}>Dismiss</Command></div>;
}

/** Name a moment: kept here, its marker drawn in both views. Reaches nobody. */
function MomentLine({ us, pair }: { us: number; pair: Pair }) {
  const run = pair.run!;
  const z = useViewState().zoomRange;
  const corner = useMemo(() => {
    const m = pair.main;
    if (!m?.lap || !m.dist) return "";
    const f = cornersFor(m);
    const ax = axisFor(pair, "distance");
    const x = ax ? ax.xOf(us) / ax.len : -1;
    return f.find((c) => x >= c.from - 0.01 && x <= c.to + 0.01)?.name ?? "";
  }, [pair, us]);
  const where = pair.mainRef ? `${pairName(run, pair.mainRef.lapIndex, logs.get().sessions)}${corner ? `, ${corner}` : ""}` : shortRunName(run, logs.get().sessions);
  const close = () => setUi({ naming: null });
  const keep = (name: string) => {
    const t = Math.round(us);
    const channelIds = currentLayout().panes.flatMap((p) => (p.kind === "trace" || p.kind === "lanes" ? p.channels : []));
    putMoment(run.id, { us: t, name: name || where, at: new Date().toISOString(), channelIds, zoom: z });
    const had = logs.view.get().datums.some((d) => Math.abs(d - t) < 1);
    logs.view.addDatum(t);
    close();
    did("Moment named.", () => { removeMoment(run.id, t); if (!had) logs.view.removeDatum(t); });
  };
  return (
    <ReachLine commit="Name it" field={{ label: "What happens here?", draftKey: `logs-moment:${run.id}:${Math.round(us)}` }} onCommit={keep} onClose={close}
      extra={<div className="nx-logs-share"><Command onClick={() => void copyPicture(pair, us)}>Copy picture</Command></div>}
      status="Kept on this computer">
      <span>{where}, {nameOfClock(us, pair)}</span>
    </ReachLine>
  );
}
const nameOfClock = (us: number, pair: Pair) => {
  const s = (us - (pair.main?.startUs ?? 0)) / 1e6;
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(3).padStart(6, "0")}`;
};

