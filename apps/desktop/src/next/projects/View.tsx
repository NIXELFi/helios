import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { IconActivity, IconBuildingCommunity, IconDots, IconChartAreaLine, IconCalendar, IconCalendarStats, IconChartBar, IconClock, IconClockExclamation, IconFlag, IconGraph, IconLayoutDashboard, IconLayoutKanban, IconPlus, IconTable, IconTimeline, IconUser, type TablerIcon } from "@tabler/icons-react";
import type { Milestone, Subteam, TaskRow } from "@helios/pm-ui";
import { usePmStore } from "@pm/lib/pmStore";
import { usePmWorkspaceState } from "@pm/lib/usePmWorkspace";
import { recallVisibility, rememberVisibility, visibleSubteams, type SubteamVisibility } from "@pm/lib/subteamVisibility";
import { useWriteError } from "@pm/lib/useWriteError";
import { useGcalEvents, type GcalEvent } from "@pm/lib/useGcalEvents";
import { useOnline } from "../today/data/useNow";
import { Button, Command, Empty, ErrorBlock, Inspector, KEYS, LoadingRows, NO_SELECTION, NoteBar, OS, PaneEdge, dropNote, pressUndo, SubteamGlyph, ToolButton, closeFloat, coldSelection, handSelection, only, openMenu, plural, staleText, useMedia, usePaneSize, type DataListHandle, type MenuItem } from "../kit";
import { ModuleBar, ModulePlaces, Place, PlaceHead, useCommands, useFocusOnShow, useModuleActive, useModuleKeys, useModulePlace } from "../shell";
import { landOnWork } from "./parts/keys";
import { askDelete, offlineNow, personName, ready, toggleDone, undoPm } from "./actions";
import { taskCsvRows } from "./model/csv";
import { saveCsv, toCsv } from "../../modules/purchasing/finance/api";
import { useMySubteams, useRights, useWork } from "./data";
import { useHeldGroups } from "./held";
import { GROUP_WORD, SORT_WORD, isOpen, type GroupBy, type SortId } from "./model/tasks";
import { whyNotCreate, whyNotHideForAll, whyNotMilestone, whyNotSeason, whyNotEvent } from "./model/rules";
import { BulkPane } from "./parts/BulkPane";
import { FilterBar } from "./parts/FilterBar";
import { ChainStage, useChain } from "./parts/ChainStage";
import { ScopePane } from "./parts/ScopePane";
import { SeasonStage } from "./parts/SeasonStage";
import { Timeline, type TimelineHandle } from "./views/Timeline";
import { ReachHost } from "./parts/ReachHost";
import { DeadlinesSheet, DeleteDialog, NewTaskSheet, RemoveSubteamSheet, SeasonSheet, SubsystemsSheet, SubteamSheet } from "./parts/Sheets";
import { TaskPane } from "./parts/TaskPane";
import { EventPane, GcalPane, MilestonePane } from "./parts/ThingPane";
import { VIEW_IDS, loadViewOrder, saveViewOrder, VIEW_WORD, hasPane, isTaskView, migratePlace, normalizeView, recalledView, rememberView, scopeKeyOf, type PmPlace, type Scope, type View } from "./place";
import { DEFAULT_TABLE_COLUMNS, dropNudge, flushNudge, groupByOf, groupShut, keepFilterFor, useUi, TABLE_COLUMNS, type NewTaskDefaults } from "./state";
import { Pick } from "./parts/Bar";
import { Board } from "./views/Board";
import { Calendar } from "./views/Calendar";
import { Table, TABLE_COLUMN_WORD } from "./views/Table";
import { carMenu } from "../system/car/CarSwitch";
import "./projects.css";
import { TeamGlyph, openIconPicker } from "./parts/TeamGlyph";

const Graph = lazy(() => import("./views/Graph").then((m) => ({ default: m.Graph })));
const Dashboard = lazy(() => import("./views/Dashboard").then((m) => ({ default: m.Dashboard })));
const Gantt = lazy(() => import("./views/Gantt").then((m) => ({ default: m.Gantt })));
const Activity = lazy(() => import("./views/Activity").then((m) => ({ default: m.Activity })));
const Productivity = lazy(() => import("./views/Progress").then((m) => ({ default: m.Progress })));

const CAL_MODES = [{ id: "week", label: "Week" }, { id: "month", label: "Month" }, { id: "year", label: "Year" }] as const;

const VIEW_ICON: Record<View, TablerIcon> = {
  dashboard: IconLayoutDashboard,
  table: IconTable,
  board: IconLayoutKanban,
  calendar: IconCalendar,
  gantt: IconChartAreaLine,
  timeline: IconTimeline,
  graph: IconGraph,
  activity: IconActivity,
  productivity: IconChartBar,
};

export function ProjectsView() {
  const ws = usePmWorkspaceState();
  const online = useOnline();
  const hydrated = usePmStore((s) => s.hydrated);
  const projects = usePmStore((s) => s.projects);
  if (hydrated && ws.phase !== "error" && projects.length > 0) return <Projects />;
  return (
    <>
      <ModuleBar title="Projects" sub={ws.phase === "error" ? "Not loaded" : !online ? "Offline" : undefined} />
      <ModulePlaces label="Projects">{null}</ModulePlaces>
      <div className="nx-pj-fill" data-pane tabIndex={-1}>
        {ws.phase === "error" ? (
          <ErrorBlock page detail={ws.error} onRetry={ws.refresh}>The tasks did not load.</ErrorBlock>
        ) : !online ? (
          <ErrorBlock page onRetry={ws.refresh}>The tasks cannot be reached, and none are kept on this computer yet.</ErrorBlock>
        ) : hydrated && ws.phase === "ready" ? (
          <Empty action={<Button onClick={ws.refresh}>Look again</Button>}>There is no season you can see.</Empty>
        ) : (
          <LoadingRows rows={18} label="Reading the tasks" />
        )}
      </div>
    </>
  );
}

function Projects() {
  const ws = usePmWorkspaceState();
  const rights = useRights();
  const mine = useMySubteams();
  const subteams = usePmStore((s) => s.subteams);
  const projects = usePmStore((s) => s.projects);
  const activeId = usePmStore((s) => s.activeProjectId);
  const tasks = usePmStore((s) => s.tasks);
  const milestones = usePmStore((s) => s.milestones);
  const events = usePmStore((s) => s.events);
  const hiddenAll = usePmStore((s) => s.hiddenSubteams);

  /* ---------- where ---------- */
  // Classic opens on All subteams, on the view it was last left on (Table the first time).
  const home = useMemo<PmPlace>(() => ({ scope: "car", view: recalledView() }), []);
  const [rawPlace, go, cold] = useModulePlace<PmPlace>("pm", home);
  // A place saved by the first new look, or written by another module, may name a view that was renamed.
  const place = useMemo(() => migratePlace(rawPlace), [rawPlace]);
  const scope = useMemo<Scope>(() => {
    const team = (id: string | undefined): Scope | null => (id && subteams.some((x) => x.id === id) ? { kind: "subteam", id } : null);
    if (place.scope === "subteam") return team(place.subteamId) ?? { kind: "car" };
    if (place.scope) return { kind: place.scope };
    // Opened at a task: its own subteam.
    const t = place.task ? tasks.find((x) => x.id === place.task) : null;
    return team(t?.subteam_id) ?? { kind: "car" };
  }, [place.scope, place.subteamId, place.task, subteams, tasks]);
  // A link to a task (Today, Search, Slack) lands on the last view; one with no details pane to show it goes to the Table.
  const view: View = normalizeView(place.view) ?? (place.task && !hasPane(recalledView()) ? "table" : recalledView());
  const work = isTaskView(view);
  const subteam = scope.kind === "subteam" ? (subteams.find((x) => x.id === scope.id) ?? null) : null;
  const title = scope.kind === "mine" ? "Mine" : scope.kind === "late" ? "Late, everyone" : scope.kind === "car" ? "All subteams" : (subteam?.name ?? "Projects");

  const ui = useUi();
  // This account's kept filter, before anything below sets one for a link.
  const filterUid = usePmStore((s) => s.currentUserId);
  useEffect(() => keepFilterFor(filterUid), [filterUid]);
  const { prefs, setPrefs, selection, select, trial, thing } = ui;
  const by: GroupBy = groupByOf(view, prefs);
  const w = useWork(scope, by, view === "table");
  const heldKey = `${scopeKeyOf(scope)}|${view}|${by}|${prefs.sort}|${prefs.dir}|${JSON.stringify(ui.filter)}|${activeId}|${ui.keepDone.size}`;
  const held = useHeldGroups(w.groups, heldKey);
  const groups = held.groups;
  const order = useMemo(() => groups.flatMap((g) => (groupShut(g, prefs) ? [] : g.tasks.map((t) => t.id))), [groups, prefs]);
  const outside = useMemo(() => new Set(groups.flatMap((g) => [...g.outside])), [groups]);

  const moveTo = useCallback((next: PmPlace) => {
    // A filter's choices do not stay open over another screen.
    closeFloat(false);
    // Dates just moved with the keys are saved, not lost with the screen.
    flushNudge();
    // A question left half way does not come back over another screen.
    if (useUi.getState().reach?.id.startsWith("ask:")) useUi.setState({ reach: null });
    useUi.getState().closeReach();
    useUi.getState().setTrial(null);
    go(next);
  }, [go]);
  const placeRef = useRef(place);
  placeRef.current = place;
  const viewRef = useRef(view);
  viewRef.current = view;
  /** Pick a subteam or All subteams: the view stays. Filters belong to one screen, as in Classic. */
  const setScope = useCallback((sc: Scope, extra: Partial<PmPlace> = {}) => {
    const u = useUi.getState();
    useUi.setState({ selection: NO_SELECTION, thing: null });
    u.clearFilter();
    // Mine and Late are about what is open; the others list everything, as Classic does.
    u.setFilter({ done: sc.kind === "car" || sc.kind === "subteam" });
    moveTo({ view: viewRef.current, ...(sc.kind === "subteam" ? { scope: "subteam", subteamId: sc.id } : { scope: sc.kind }), ...extra });
  }, [moveTo]);
  /** Pick a view: the scope stays. It is remembered for the next time Projects opens, in the key Classic reads. */
  const setView = useCallback((v: View) => {
    const u = useUi.getState();
    if (!hasPane(v)) useUi.setState({ selection: NO_SELECTION, thing: null });
    u.clearFilter();
    rememberView(v);
    moveTo({ ...placeRef.current, view: v, ...(hasPane(v) ? {} : { task: null }) });
  }, [moveTo]);
  // The scope on screen, spelled out, so a place never depends on who is asking.
  const spelled = useCallback((): PmPlace => ({ ...placeRef.current, view: viewRef.current, ...(scope.kind === "subteam" ? { scope: "subteam" as const, subteamId: scope.id } : { scope: scope.kind }) }), [scope]);
  useEffect(() => rememberView(view), [view]);

  /* ---------- selection and place are one thing ---------- */
  const one = only(selection);
  const task = one ? (w.byId.get(one) ?? null) : null;
  const list = useRef<DataListHandle>(null);
  const tl = useRef<TimelineHandle>(null);
  const reveal = useCallback((id: string) => {
    tl.current?.reveal(id);
    list.current?.reveal(id);
  }, []);
  const focusWork = useCallback(() => {
    if (tl.current) tl.current.focus();
    else if (list.current) list.current.focus();
    else landOnWork();
  }, []);
  // The keyboard lands on the work, not on a filter button.
  useFocusOnShow(focusWork);
  const activeRef = useRef(true);
  activeRef.current = useModuleActive();
  // A task just added is scrolled to, wherever its dates put it.
  const { fresh } = ui;
  useEffect(() => {
    if (!fresh) return;
    const has = (x: (typeof groups)[number]) => x.tasks.some((t) => t.id === fresh);
    const g = groups.find(has);
    // The list was being held still under the hand: what was just made by this hand belongs in it.
    if (!g) return w.groups.some(has) ? held.release() : undefined;
    if (groupShut(g, prefs)) {
      if (g.fold) return setPrefs({ doneOpen: true });
      const shut = { ...prefs.shut };
      delete shut[g.id];
      return setPrefs({ shut });
    }
    useUi.setState({ fresh: null });
    // After the sheet is gone and the row is laid out.
    setTimeout(() => {
      reveal(fresh);
      // The sheet gave the keyboard back to whatever had it: the new row is where the work is.
      if (activeRef.current) focusWork();
    }, 80);
  }, [fresh, groups, w.groups, prefs.shut, prefs.doneOpen, setPrefs, reveal, held]); // eslint-disable-line react-hooks/exhaustive-deps

  // Back, Forward, Search, Today: the place names a task, the screen follows.
  const shownTask = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const id = place.task ?? null;
    if (id === shownTask.current) return;
    const first = shownTask.current === undefined;
    shownTask.current = id;
    if (id === only(useUi.getState().selection)) return;
    if (!id) {
      if (!first) select(NO_SELECTION);
      return;
    }
    const t = usePmStore.getState().tasks.find((x) => x.id === id);
    if (!t) {
      // Another season may hold it.
      const data = usePmStore.getState().projectData;
      const other = Object.keys(data).find((p) => p !== usePmStore.getState().activeProjectId && data[p]!.tasks.some((x) => x.id === id));
      if (other) {
        usePmStore.getState().setActiveProject(other);
        select(handSelection(id));
      } else if (!first) useUi.getState().say({ text: "That task is gone." });
      return;
    }
    select(first && cold ? coldSelection(id) : handSelection(id));
    requestAnimationFrame(() => reveal(id));
  }, [place.task, select, reveal, cold]);
  useEffect(() => {
    if (shownTask.current === undefined) return;
    // Nothing selected keeps the last named task out of the way of Back.
    const id = one && !one.startsWith("team:") ? one : null;
    if (id === shownTask.current) return;
    shownTask.current = id;
    go({ ...spelled(), task: id }, { replace: true });
  }, [one, go, spelled]);

  // Asked for from outside: New task, prefilled.
  useEffect(() => {
    if (!place.create) return;
    useUi.getState().showSheet({ kind: "newTask", defaults: { title: place.create.title, subteamId: place.create.subteamId, due: place.create.due } });
    const { create: _c, ...rest } = place;
    go(rest, { replace: true });
  }, [place, go]);

  // Asked for from outside: one person's open work.
  useEffect(() => {
    if (!place.who) return;
    const u = useUi.getState();
    useUi.setState({ selection: NO_SELECTION, thing: null });
    u.clearFilter();
    u.setFilter({ who: place.who, done: false });
    const { who: _w, ...rest } = place;
    go(rest, { replace: true });
  }, [place, go]);

  // A season switch empties what belonged to the last one.
  const season = useRef(activeId);
  useEffect(() => {
    if (season.current === activeId) return;
    season.current = activeId;
    dropNudge();
    useUi.setState({ selection: NO_SELECTION, thing: null, reach: null, trial: null, note: null });
  }, [activeId]);

  const goTask = useCallback((id: string) => {
    const t = usePmStore.getState().tasks.find((x) => x.id === id);
    if (!t) return;
    const ok = order.includes(id) || outside.has(id);
    if (ok) {
      shownTask.current = id;
      go({ ...spelled(), task: id });
      select(handSelection(id));
      requestAnimationFrame(() => reveal(id));
    } else {
      // Not in this list: it stays, the details change, Back returns.
      shownTask.current = id;
      go({ ...spelled(), task: id });
      select(handSelection(id));
    }
  }, [order, outside, go, spelled, select, reveal]);
  const goToTeamOf = useCallback((t: TaskRow) => {
    useUi.getState().clearFilter();
    shownTask.current = t.id;
    moveTo({ view: placeRef.current.view, scope: "subteam", subteamId: t.subteam_id, task: t.id });
    select(handSelection(t.id));
    requestAnimationFrame(() => requestAnimationFrame(() => reveal(t.id)));
  }, [moveTo, select, reveal]);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const openTask = useCallback((t: TaskRow) => {
    select(handSelection(t.id));
    setPrefs({ details: true });
    setTimeout(() => document.querySelector<HTMLElement>('[data-t="task-pane"] [data-t="field-status"]')?.focus({ preventScroll: true }), 0);
  }, [select, setPrefs]);
  const onMilestone = useCallback((m: Milestone) => {
    useUi.getState().showThing({ kind: "milestone", id: m.id });
    useUi.getState().setPrefs({ details: true });
  }, []);

  /* ---------- permission and health ---------- */
  // The system says so before the next read finds out.
  const [, netMoved] = useState(0);
  useEffect(() => {
    const on = () => netMoved((n) => n + 1);
    window.addEventListener("online", on);
    window.addEventListener("offline", on);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", on);
    };
  }, []);
  const offline = ws.offlineSince !== null || offlineNow();
  const { error: writeError, clear: clearWrite, retryReload } = useWriteError(null);
  const [lateError, setLateError] = useState<string | null>(null);
  useEffect(() => {
    setLateError(null);
    if (!writeError || writeError.needsReload) return;
    // Verbs here say their own refusals and clear them. What is left came from elsewhere.
    const t = setTimeout(() => setLateError(writeError.message), 400);
    return () => clearTimeout(t);
  }, [writeError]);
  const noCreate = whyNotCreate(rights);

  /* ---------- size ---------- */
  const under = !useMedia("(min-width: 1100px)");
  const big = useMedia("(min-width: 1700px)");
  const mid = useMedia("(min-width: 1400px)");
  const short = !useMedia("(min-height: 800px)");
  const tiny = !useMedia("(min-height: 560px)");
  // The season and chain above the Timeline are a slim line unless the window is tall.
  const roomy = useMedia("(min-height: 1000px)");
  const tableW = (big ? 440 : mid || under ? 400 : 356) + (OS === "win" ? 20 : 0);
  const [paneW, setPaneW] = usePaneSize(`pm-details-${big ? "l" : mid ? "m" : "s"}`, big ? 400 : mid ? 332 : 288, 264, 520);
  const [paneH, setPaneH] = usePaneSize("pm-details-h", 260, 160, 520);

  /* ---------- keys ---------- */
  const picked = useMemo(() => [...selection.ids].map((id) => w.byId.get(id)).filter((t): t is TaskRow => !!t), [selection.ids, w.byId]);
  const mineOf = useMemo(() => picked.filter((t) => !outside.has(t.id) || picked.length === 1), [picked, outside]);
  const stepTask = useCallback((d: 1 | -1) => {
    const i = one ? order.indexOf(one) : -1;
    const id = order[i + d];
    if (id) {
      select(handSelection(id));
      reveal(id);
    }
  }, [one, order, select, reveal]);
  const newTaskDefaults = useMemo<NewTaskDefaults>(() => ({
    ...(subteam ? { subteamId: subteam.id } : {}),
    ...(w.filtering && ui.filter.who && ui.filter.who !== "-" ? { ownerId: ui.filter.who } : {}),
  }), [subteam, w.filtering, ui.filter.who]);
  const newTask = useCallback((d: NewTaskDefaults = {}) => {
    if (noCreate) return useUi.getState().say({ text: noCreate });
    useUi.getState().showSheet({ kind: "newTask", defaults: { ...newTaskDefaults, ...d } });
  }, [noCreate, newTaskDefaults]);
  const armed = selection.hand && mineOf.length > 0;
  const viewKeys = Object.fromEntries(VIEW_IDS.map((v, i) => [`Mod+${i + 1}`, () => setView(v)]));
  useModuleKeys({
    ...viewKeys,
    "Mod+N": () => newTask(),
    "Mod+Enter": () => (armed ? toggleDone(mineOf) : false),
    // The Undo on screen is the one the keys press.
    [KEYS.undo]: () => {
      // Projects' own undo owns the key, even with nothing left to take back.
      if (!pressUndo(useUi.getState().note, (w) => useUi.setState({ note: dropNote(useUi.getState().note, w) }))) undoPm("undo");
    },
    "Mod+Shift+Z": () => undoPm("redo"),
    ...(OS === "win" ? { "Mod+Y": () => undoPm("redo") } : {}),
    F2: () => {
      if (!armed || mineOf.length !== 1) return false;
      setPrefs({ details: true });
      setTimeout(() => document.querySelector<HTMLTextAreaElement>('[data-t="task-pane"] .nx-pj-bigtext textarea')?.focus(), 0);
    },
    [OS === "win" ? "Delete" : "Mod+Backspace"]: () => (armed ? askDelete(mineOf) : false),
    "Mod+R": () => ws.refresh(),
    F5: () => ws.refresh(),
    Escape: () => {
      // Dates still moving under the keys: they are not sent, and a question about them is off too.
      if (trial?.live && dropNudge(trial.id)) {
        if (ui.reach?.id.startsWith(`change:${trial.id}:`)) ui.closeReach();
        return ui.setTrial(null);
      }
      if (ui.reach) return ui.closeReach();
      if (trial) return ui.setTrial(null);
      if (selection.ids.size === 0) return false;
      select({ ...NO_SELECTION, lead: selection.lead, hand: true });
    },
  });

  /* ---------- menus ---------- */
  const seasonItems = (): MenuItem[] => [
    // The cars of the switcher at the top of the window: choosing one here moves the Vault and Agora too.
    ...carMenu({ seasons: projects, activeId }),
    "-",
    { label: "Rename this season...", why: whyNotSeason(rights), run: () => ui.showSheet({ kind: "renameSeason" }) },
    { label: "New season...", why: whyNotSeason(rights), run: () => ui.showSheet({ kind: "season" }) },
  ];
  const titleMenu = (): MenuItem[] => [
    ...VIEW_IDS.map((v, i): MenuItem => ({ label: VIEW_WORD[v], keys: `Mod+${i + 1}`, checked: view === v, run: () => setView(v) })),
    "-",
    { label: "All subteams", checked: scope.kind === "car", run: () => setScope({ kind: "car" }) },
    ...subteams.map((x): MenuItem => ({ label: x.name, lead: <TeamGlyph code={x.code} size={14} />, checked: scope.kind === "subteam" && scope.id === x.id, run: () => setScope({ kind: "subteam", id: x.id }) })),
    "-",
    { label: "Mine", checked: scope.kind === "mine", run: () => setScope({ kind: "mine" }) },
    { label: "Late, everyone", checked: scope.kind === "late", run: () => setScope({ kind: "late" }) },
    ...(projects.length ? ["-" as const, ...seasonItems()] : []),
  ];
  const groupItems = (v: "table" | "board" | "timeline", noNone = false): MenuItem[] =>
    (Object.keys(GROUP_WORD) as GroupBy[]).filter((g) => !(noNone && g === "none")).map((g): MenuItem => ({ label: g === "none" ? "Not grouped" : `By ${GROUP_WORD[g].toLowerCase()}`, checked: prefs.group[v] === g, run: () => setPrefs({ group: { ...prefs.group, [v]: g } }) }));
  const sortItems = (): MenuItem[] => [
    ...(["due", "start", "priority", "owner", "name", "status"] as SortId[]).map((x): MenuItem => ({ label: `By ${SORT_WORD[x].toLowerCase()}`, checked: prefs.sort === x, run: () => setPrefs({ sort: x, dir: "asc" }) })),
    "-",
    { label: "Reverse the order", checked: prefs.dir === "desc", run: () => setPrefs({ dir: prefs.dir === "asc" ? "desc" : "asc" }) },
  ];
  const groupWord = (g: GroupBy) => (g === "none" ? "Not grouped" : `By ${GROUP_WORD[g].toLowerCase()}`);
  const sortWord = `By ${(SORT_WORD[prefs.sort] ?? "due").toLowerCase()}${prefs.dir === "desc" ? ", reversed" : ""}`;
  const hiddenCols = DEFAULT_TABLE_COLUMNS.filter((c) => !prefs.tableColumns.includes(c)).length;
  const extraCols = prefs.tableColumns.filter((c) => !DEFAULT_TABLE_COLUMNS.includes(c)).length;
  /** What a view arranges, after the filters in the same row: how it is grouped, its order, its columns. */
  const arrangeBar =
    view === "table" ? (
      <>
        <Pick name="Group" testId="group-by" on={by !== "none"} value={groupWord(by)} items={() => groupItems("table")} />
        <Pick
          name="Columns" testId="columns" on={hiddenCols + extraCols > 0}
          value={hiddenCols ? `${plural(hiddenCols, "column")} hidden` : "Columns"}
          items={() => [
            { label: "Classic's columns", why: hiddenCols + extraCols ? null : "These are shown", run: () => setPrefs({ tableColumns: [...DEFAULT_TABLE_COLUMNS] }) },
            "-",
            ...TABLE_COLUMNS.map((c): MenuItem => ({ label: TABLE_COLUMN_WORD[c], checked: prefs.tableColumns.includes(c), run: () => setPrefs({ tableColumns: prefs.tableColumns.includes(c) ? prefs.tableColumns.filter((x) => x !== c) : TABLE_COLUMNS.filter((x) => x === c || prefs.tableColumns.includes(x)) }) })),
          ]}
        />
      </>
    ) : view === "board" ? (
      <>
        <Pick name="Columns" testId="group-by" on={by !== "status"} value={`Columns ${groupWord(by).toLowerCase()}`} items={() => groupItems("board", true)} />
        <Pick name="Order" testId="sort-by" on={prefs.sort !== "due" || prefs.dir === "desc"} value={sortWord} items={sortItems} />
      </>
    ) : view === "timeline" ? (
      <>
        <Pick name="Group" testId="group-by" on={by !== "milestone"} value={groupWord(by)} items={() => groupItems("timeline")} />
        <Pick name="Order" testId="sort-by" on={prefs.sort !== "due" || prefs.dir === "desc"} value={sortWord} items={sortItems} />
      </>
    ) : null;
  /** The tasks this view lists, in its order (folded groups too), to a CSV file. */
  const listed = (): TaskRow[] => {
    const seen = new Set<string>();
    return groups.flatMap((g) => g.tasks).filter((t) => !seen.has(t.id) && !!seen.add(t.id));
  };
  const csvWhy = !work ? "Only a list of tasks is saved" : groups.some((g) => g.tasks.length) ? null : "No tasks are listed";
  const saveListCsv = async () => {
    const tasks = listed();
    const byId = new Map(usePmStore.getState().tasks.map((t) => [t.id, t.title]));
    const csv = toCsv(taskCsvRows(tasks, personName, (id) => byId.get(id)));
    try {
      if (await saveCsv(`${title.replace(/[\\/:*?"<>|]+/g, " ").trim() || "tasks"} ${w.today}.csv`, csv)) useUi.getState().say({ text: `Saved ${plural(tasks.length, "task")}.` });
    } catch (e) {
      useUi.getState().say({ text: `The file could not be saved. ${e instanceof Error ? e.message : String(e)}`, tone: "error" });
    }
  };
  /** The rest, behind the three dots as in the other modules. */
  const more = (): MenuItem[] => [
    view === "table" && { label: "Select all", keys: "Mod+A", run: () => order[0] && select({ ids: new Set(order), anchor: order[0], lead: order[0], hand: true }) },
    view === "timeline" && { label: "Show the chain and the season", checked: prefs.chain, run: () => setPrefs({ chain: !prefs.chain }) },
    (view === "board" || ((view === "table" || view === "timeline") && by !== "none")) && { label: "Close all groups", run: () => setPrefs({ shut: { ...prefs.shut, ...Object.fromEntries(groups.filter((g) => !g.fold).map((g) => [g.id, true as const])) }, doneOpen: false }) },
    (view === "board" || ((view === "table" || view === "timeline") && by !== "none")) && { label: "Open all groups", run: () => setPrefs({ shut: {}, doneOpen: true }) },
    (view === "table" || view === "timeline" || view === "board") && "-",
    { label: "New event...", why: whyNotEvent(rights), run: () => { setPrefs({ details: true }); ui.showThing({ kind: "newEvent", date: w.today }); } },
    { label: "New milestone...", why: whyNotMilestone(rights), run: () => { setPrefs({ details: true }); ui.showThing({ kind: "newMilestone", date: w.today }); } },
    { label: "Copy deadlines...", run: () => ui.showSheet({ kind: "deadlines" }) },
    { label: "Save as CSV...", why: csvWhy, run: () => void saveListCsv() },
    "-",
    { label: "Read everything again", keys: KEYS.refresh, run: ws.refresh },
  ];

  useCommands(() => [
    { id: "pm:new", title: "New task...", also: "add create todo", keys: "Mod+N", module: "pm", why: noCreate, run: () => newTask() },
    { id: "pm:car", title: "Go to All subteams", also: "whole car everyone", module: "pm", run: () => setScope({ kind: "car" }) },
    { id: "pm:mine", title: "Go to Mine", also: "my tasks work", module: "pm", run: () => setScope({ kind: "mine" }) },
    { id: "pm:late", title: "Go to Late, everyone", also: "overdue", module: "pm", run: () => setScope({ kind: "late" }) },
    { id: "pm:deadlines", title: "Copy deadlines...", also: "report overdue export", module: "pm", run: () => useUi.getState().showSheet({ kind: "deadlines" }) },
    { id: "pm:csv", title: "Save the task list as CSV...", also: "export spreadsheet excel download", module: "pm", why: csvWhy, run: () => void saveListCsv() },
    ...VIEW_IDS.map((v) => ({ id: `pm:${v}`, title: `Show ${VIEW_WORD[v].toLowerCase()}`, also: v === "gantt" ? "bars plan" : v === "timeline" ? "plan chain season" : v === "table" ? "list tasks" : v === "productivity" ? "progress statistics velocity" : v === "board" ? "kanban columns" : v === "calendar" ? "month events deadlines" : undefined, module: "pm" as const, run: () => setView(v) })),
    task && { id: "pm:done", title: task.status === "done" ? "Mark not done" : "Mark done", fact: task.title, keys: "Mod+Enter", module: "pm", run: () => toggleDone([task]) },
    task && { id: "pm:delete", title: "Delete...", fact: task.title, module: "pm", run: () => askDelete([task]) },
  ], [noCreate, newTask, setScope, setView, task, csvWhy, groups, title, w.today]);

  /* ---------- sidebar ---------- */
  // Classic lets each person reorder the Views list and keeps it in `helios:viewOrder`; both looks read it.
  const [viewOrder, setViewOrder] = useState<View[]>(loadViewOrder);
  /** Dropped on another view: it takes that one's place. */
  const dropView = (from: string, to: string) => {
    const i = viewOrder.indexOf(from as View);
    const j = viewOrder.indexOf(to as View);
    if (i < 0 || j < 0 || i === j) return;
    const next = [...viewOrder];
    next.splice(j, 0, ...next.splice(i, 1));
    setViewOrder(next);
    saveViewOrder(next);
  };
  const moveView = (v: View, d: -1 | 1) => {
    const i = viewOrder.indexOf(v);
    const j = i + d;
    if (i < 0 || j < 0 || j >= viewOrder.length) return;
    const next = [...viewOrder];
    next.splice(j, 0, ...next.splice(i, 1));
    setViewOrder(next);
    saveViewOrder(next);
  };
  const [vis, setVis] = useState<SubteamVisibility>(() => recallVisibility(activeId));
  useEffect(() => setVis(recallVisibility(activeId)), [activeId]);
  const putVis = (v: SubteamVisibility) => {
    rememberVisibility(activeId, v);
    setVis(v);
  };
  const hiddenSet = useMemo(() => new Set(hiddenAll), [hiddenAll]);
  const shownTeams = useMemo(() => visibleSubteams(subteams, hiddenSet, vis), [subteams, hiddenSet, vis]);
  const hidden = subteams.filter((x) => !shownTeams.includes(x));
  const [showHidden, setShowHidden] = useState(false);
  const teamMenu = (s: Subteam): MenuItem[] => {
    const { id, name } = s;
    const serverHid = hiddenSet.has(id);
    const isHidden = !shownTeams.some((x) => x.id === id);
    return [
      { label: "Open", run: () => setScope({ kind: "subteam", id }) },
      { label: "Edit subteam...", why: whyNotCreate(rights), run: () => ui.showSheet({ kind: "subteam", edit: id }) },
      { label: "Change icon...", why: rights.canAnywhere("pm.set_subteam_icon") ? null : "Leads and execs change subteam icons.", run: () => openIconPicker(s) },
      "-",
      isHidden
        ? { label: "Show for me", run: () => putVis({ hide: vis.hide.filter((x) => x !== id), unhide: serverHid ? [...new Set([...vis.unhide, id])] : vis.unhide }) }
        : { label: "Hide for me", run: () => { putVis({ hide: [...new Set([...vis.hide, id])], unhide: vis.unhide.filter((x) => x !== id) }); ui.say({ text: `${name} is hidden here, on this computer.`, action: { label: "Undo", run: () => putVis(vis) } }); } },
      serverHid
        ? { label: "Show for everyone...", why: whyNotHideForAll(rights), run: () => ui.openReach({ id: `showall:${id}`, where: "foot", text: <>Show {name} in everyone's list this season.</>, commit: "Show for everyone", run: async () => (ready() && (await usePmStore.getState().showProjectSubteam(id))) ? undefined : "Not shown." }) }
        : { label: "Hide for everyone...", why: whyNotHideForAll(rights), run: () => ui.openReach({ id: `hideall:${id}`, where: "foot", text: <>Hide {name} from everyone's list this season. <span className="nx-q">Its tasks stay where they are.</span></>, commit: "Hide for everyone", run: async () => (ready() && (await usePmStore.getState().hideProjectSubteam(id))) ? undefined : "Not hidden." }) },
      "-",
      { label: "Remove subteam...", why: rights.role === "admin" ? null : "Admins remove subteams.", run: () => ui.showSheet({ kind: "removeSubteam", id }) },
    ];
  };
  const is = (k: Scope["kind"], id?: string) => scope.kind === k && (!id || (scope.kind === "subteam" && scope.id === id));
  const seasonName = projects.find((p) => p.id === activeId)?.name ?? "Season";
  const counts = w.counts;

  /* ---------- body ---------- */
  const openN = w.base.filter(isOpen).length;
  const lateN = w.base.filter((t) => isOpen(t) && t.due_date && t.due_date.slice(0, 10) < w.today).length;
  const stale = ws.source === "cache" && ws.cachedAt ? staleText(new Date(ws.cachedAt)) : offline && ws.lastSyncAt ? staleText(new Date(ws.lastSyncAt)) : "";
  const sub = [
    VIEW_WORD[view],
    `${openN} open`,
    lateN && scope.kind !== "late" ? `${lateN} late` : "",
    projects.length > 1 ? seasonName : "",
    stale,
  ].filter(Boolean).join(", ");
  const emptyScope = work && w.base.length === 0 && !w.filtering && !w.allDone;
  const hiddenByFilter = work && w.shown.length === 0 && (w.base.length > 0 || w.allDone);
  const foot = (
    <>
      <ReachHost where="foot" only={!prefs.details} />
      {writeError?.needsReload && (
        <div className="nx-note" role="alert">
          <span className="nx-cut"><b className="nx-b6">Only part of that saved.</b> {writeError.message} {writeError.reload === "pending" ? "Reading it again." : writeError.reload === "done" ? "This is what saved." : "Reading it again failed; what is shown may be old."}</span>
          {writeError.reload !== "pending" && <Command onClick={retryReload}>Read again</Command>}
          <Command onClick={clearWrite}>Dismiss</Command>
        </div>
      )}
      {lateError && <NoteBar note={{ text: `Not saved. ${lateError}`, tone: "error" }} onClear={clearWrite} />}
      <NoteBar note={ui.note} onClear={(w) => useUi.setState({ note: dropNote(useUi.getState().note, w) })} />
    </>
  );

  const onOpenTaskId = (id: string) => { select(handSelection(id)); setPrefs({ details: true }); };
  const loading = <LoadingRows />;
  // The Timeline shows the season, or the chain of the task picked, above it (6.8.0).
  const chain = useChain(task, w.today);
  const showStage = view === "timeline" && prefs.chain && !(tiny && under);
  const carRows = view === "timeline" && (scope.kind === "car" || scope.kind === "late") && !w.filtering && by === "milestone";
  const body = (() => {
    switch (view) {
      case "dashboard":
        return <Suspense fallback={loading}><Dashboard key={scopeKeyOf(scope)} scope={scope} work={w} subteam={subteam} title={title} onTask={onOpenTaskId} onMilestone={onMilestone} /></Suspense>;
      case "gantt":
        return <Suspense fallback={loading}><Gantt key={scopeKeyOf(scope)} work={w} scope={scope} subteam={subteam} title={title} onOpenTask={openTask} onMilestone={onMilestone} newTask={newTask} /></Suspense>;
      case "activity":
        return <Suspense fallback={loading}><Activity key={scopeKeyOf(scope)} subteam={subteam} title={title} onTask={(id) => {
          // Activity has no details pane: the task opens in the Table.
          setView("table");
          onOpenTaskId(id);
          requestAnimationFrame(() => requestAnimationFrame(() => reveal(id)));
        }} /></Suspense>;
      case "productivity":
        return <Suspense fallback={loading}><Productivity key={scopeKeyOf(scope)} subteamId={subteam?.id ?? null} title={title} onTask={onOpenTaskId} onTable={(patch) => { setView("table"); useUi.getState().setFilter(patch); }} /></Suspense>;
      case "graph":
        return <Suspense fallback={loading}><Graph key={scopeKeyOf(scope)} subteam={subteam} /></Suspense>;
      default:
    }
    if (emptyScope) return <EmptyScope scope={scope} name={title} unowned={mine[0] ? tasks.filter((t) => isOpen(t) && t.subteam_id === mine[0]!.id && !t.owner_id && (t.owners ?? []).length === 0).length : 0} teamName={mine[0]?.name ?? null} onShow={() => { setScope({ kind: "subteam", id: mine[0]!.id }); useUi.getState().setFilter({ who: "-" }); }} why={noCreate} onNew={() => newTask()} />;
    if (hiddenByFilter) return <Empty action={<Button testId="empty-show-all" onClick={() => { ui.pickClear(); if (w.allDone) { ui.pickFilter({ done: true }); setPrefs({ doneOpen: true }); } }}>Show all</Button>}>{w.allDone && !w.filtering ? "Everything here is done." : "No task here passes the filters."}</Empty>;
    if (view === "table") return <Table ref={list} work={w} groups={groups} onOpenTask={openTask} onGoTo={goToTeamOf} />;
    if (view === "board") return <Board work={w} groups={groups} by={by} onOpenTask={openTask} onGoTo={goToTeamOf} defaults={newTaskDefaults} />;
    if (view === "timeline") return <Timeline ref={tl} work={w} groups={groups} teams={carRows} tableWidth={tableW} onOpenTask={openTask} onOpenTeam={(id) => setScope({ kind: "subteam", id })} onGoTo={goToTeamOf} onMilestone={onMilestone} />;
    return <CalendarHost work={w} tasks={groups.flatMap((g) => g.tasks)} defaults={newTaskDefaults} onOpenTask={openTask} onGoTo={goToTeamOf} />;
  })();

  // The pane opens when something is picked, or asked for; it does not sit there empty.
  const reachInPane = ui.reach?.where === "pane";
  // The toolbar button opens the pane on the scope's numbers when nothing is picked; picking something opens it by itself.
  const [paneAsked, setPaneAsked] = useState(false);
  const detailsOn = prefs.details && hasPane(view) && (picked.length > 0 || !!thing || reachInPane || paneAsked);
  const pane = detailsOn && (
    <Details
      w={w} scope={scope} title={title} rights={rights} task={task} picked={picked} outside={outside} offline={offline} order={order} titleRef={titleRef} loop={w.loop}
      thing={thing} milestones={milestones} events={events} onMilestone={onMilestone} onGo={goTask} onStep={stepTask}
      onTeam={(id) => setScope({ kind: "subteam", id })} teamSel={one?.startsWith("team:") ? one.split(":").pop()! : null}
    />
  );
  const filterBar = work && !emptyScope && <FilterBar work={w} scope={scope} held={held.pending} onRelease={held.release} extra={arrangeBar} />;
  // The toolbar's filter field is the search of the list on screen, as in every other module.
  const filter = work
    ? { value: ui.filter.q, onChange: (q: string) => ui.setFilter({ q }), placeholder: "Filter tasks", onLeave: focusWork }
    : view === "activity"
      ? { value: ui.activityQ, onChange: ui.setActivityQ, placeholder: "Filter activity", onLeave: focusWork }
      : { value: "", onChange: () => {}, placeholder: "Filter tasks", off: true };

  return (
    <>
      <ModuleBar
        title={title}
        sub={sub}
        titleMenu={titleMenu}
        views={view === "calendar" ? { label: "Calendar shows", items: CAL_MODES, value: prefs.calendarMode, onChange: (calendarMode) => setPrefs({ calendarMode }) } : undefined}
        commands={
          <>
            <Button icon={IconPlus} keys="Mod+N" why={noCreate} testId="new-task" onClick={() => newTask()}>New task</Button>
            <ToolButton icon={IconDots} label="More" menu testId="more" onClick={(e) => openMenu(e.currentTarget, more(), { label: "More", align: "end" })} />
          </>
        }
        filter={filter}
        inspector={hasPane(view) ? { shown: detailsOn, onChange: (details) => { setPaneAsked(details); setPrefs({ details }); } } : undefined}
      />
      <ModulePlaces label="Projects">
        <Place testId="season" icon={IconCalendarStats} label={seasonName} expanded={false} onToggle={() => { const el = document.querySelector<HTMLElement>('[data-t="season"]'); if (el) openMenu(el, seasonItems(), { label: "Season" }); }} onOpen={() => {}} menu={seasonItems} />
        <PlaceHead>Views</PlaceHead>
        {viewOrder.map((v, i) => <Place key={v} testId={`view-${v}`} icon={VIEW_ICON[v]} label={VIEW_WORD[v]} current={view === v} onOpen={() => setView(v)} reorder={{ id: v, onMove: dropView }} menu={() => [{ label: "Move up", why: i === 0 ? "It is first" : null, run: () => moveView(v, -1) }, { label: "Move down", why: i === viewOrder.length - 1 ? "It is last" : null, run: () => moveView(v, 1) }]} />)}
        <Place testId="deadlines" icon={IconClockExclamation} label="Deadlines report" onOpen={() => ui.showSheet({ kind: "deadlines" })} />
        <PlaceHead>Subteams</PlaceHead>
        <Place testId="scope-car" icon={IconBuildingCommunity} label="All subteams" count={counts.car} current={is("car")} onOpen={() => setScope({ kind: "car" })} />
        {shownTeams.map((x) => (
          <Place key={x.id} testId="scope-subteam" lead={<TeamGlyph code={x.code} />} label={x.name} count={counts.team.get(x.id) ?? 0} current={is("subteam", x.id)} onOpen={() => setScope({ kind: "subteam", id: x.id })} menu={() => teamMenu(x)} />
        ))}
        {hidden.length > 0 && (
          <>
            <Place level={1} label={`Hidden, ${hidden.length}`} expanded={showHidden} onToggle={setShowHidden} onOpen={() => setShowHidden(!showHidden)} />
            {showHidden && hidden.map((x) => <Place key={x.id} level={1} lead={<TeamGlyph code={x.code} />} label={x.name} count={counts.team.get(x.id) ?? 0} current={is("subteam", x.id)} onOpen={() => setScope({ kind: "subteam", id: x.id })} menu={() => teamMenu(x)} />)}
          </>
        )}
        <Place testId="new-subteam" icon={IconPlus} label="New subteam..." why={noCreate} onOpen={() => ui.showSheet({ kind: "subteam", edit: null })} />
        <PlaceHead>Also</PlaceHead>
        <Place testId="scope-mine" icon={IconUser} label="Mine" count={counts.mine} current={is("mine")} onOpen={() => setScope({ kind: "mine" })} />
        <Place testId="scope-late" icon={IconClock} label="Late" count={counts.late} current={is("late")} onOpen={() => setScope({ kind: "late" })} />
        {subteams.length === 0 && <PlaceHead>No subteams yet</PlaceHead>}
      </ModulePlaces>

      <div className={under ? "nx-pj nx-pj-stack" : "nx-pj"} style={pane ? (under ? { gridTemplateRows: `minmax(200px,1fr) minmax(0,${paneH}px)` } : { gridTemplateColumns: `minmax(0,1fr) ${paneW}px` }) : undefined} data-view={view}>
        <div className="nx-pj-main">
          {filterBar}
          {offline && (
            <div className="nx-pj-offline" role="status">
              <span className="nx-cut">The server cannot be reached{ws.offlineSince ? ` since ${new Date(ws.offlineSince).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}` : ""}. Looking works; nothing can be changed.</span>
              <Command onClick={ws.refresh}>Try again</Command>
            </div>
          )}
          {w.loop && work && (
            <div className="nx-pj-offline" role="status">
              <span className="nx-cut"><b className="nx-b6">Waiting runs in a circle:</b> {w.loop.map((id) => w.byId.get(id)?.title ?? "a task").join(", then ")}.</span>
              <Command onClick={() => goTask(w.loop![0]!)}>Show it</Command>
            </div>
          )}
          {showStage && !emptyScope && (chain && task ? <ChainStage chain={chain} taskId={task.id} today={w.today} folded={!roomy} onGo={goTask} /> : <SeasonStage work={w} name={scope.kind === "mine" ? "Your list" : scope.kind === "subteam" ? title : "The team"} folded={!roomy} onMilestone={onMilestone} />)}
          <div className="nx-pj-body" {...held.bind}>{body}</div>
          {foot}
        </div>
        {pane && (
          <div className="nx-pj-side">
            {under ? <PaneEdge side="top" value={paneH} onChange={setPaneH} min={160} max={520} label="Details height" reset={260} /> : <PaneEdge side="start" value={paneW} onChange={setPaneW} min={264} max={520} label="Details width" reset={332} />}
            {pane}
          </div>
        )}
      </div>

      {ui.sheet?.kind === "newTask" && <NewTaskSheet defaults={ui.sheet.defaults} rights={rights} mySubteamId={mine[0]?.id ?? null} />}
      {ui.sheet?.kind === "season" && <SeasonSheet rename={false} />}
      {ui.sheet?.kind === "renameSeason" && <SeasonSheet rename />}
      {ui.sheet?.kind === "deadlines" && <DeadlinesSheet tasks={w.filtering ? w.shown : w.base} title={title} />}
      {ui.sheet?.kind === "subteam" && <SubteamSheet key={ui.sheet.edit ?? "new"} editId={ui.sheet.edit} rights={rights} />}
      {ui.sheet?.kind === "subsystems" && <SubsystemsSheet rights={rights} />}
      {ui.sheet?.kind === "removeSubteam" && <RemoveSubteamSheet key={ui.sheet.id} id={ui.sheet.id} rights={rights} />}
      {ui.deleting && <DeleteDialog key={ui.deleting.ids.join()} spec={ui.deleting} />}
    </>
  );
}

/* ---------- details ---------- */

type DetailsProps = {
  w: ReturnType<typeof useWork>; scope: Scope; title: string; rights: ReturnType<typeof useRights>; task: TaskRow | null; picked: TaskRow[]; outside: ReadonlySet<string>; offline: boolean; order: string[];
  titleRef: React.RefObject<HTMLTextAreaElement>; loop: string[] | null; thing: ReturnType<typeof useUi.getState>["thing"]; milestones: Milestone[]; events: ReturnType<typeof usePmStore.getState>["events"];
  onMilestone: (m: Milestone) => void; onGo: (id: string) => void; onStep: (d: 1 | -1) => void; onTeam: (id: string) => void; teamSel: string | null;
};
function Details({ w, scope, title, rights, task, picked, outside, offline, order, titleRef, loop, thing, milestones, events, onMilestone, onGo, onStep, onTeam, teamSel }: DetailsProps) {
  const body = (() => {
    if (thing?.kind === "milestone") {
      const m = milestones.find((x) => x.id === thing.id);
      return m ? <MilestonePane key={m.id} m={m} rights={rights} /> : null;
    }
    if (thing?.kind === "newMilestone") return <MilestonePane key="new" m={null} date={thing.date} rights={rights} />;
    if (thing?.kind === "event") {
      const e = events.find((x) => x.id === thing.id);
      return e ? <EventPane key={e.id} e={e} rights={rights} defaultSubteamId={null} /> : null;
    }
    if (thing?.kind === "newEvent") return <EventPane key={`new${thing.date}`} e={null} date={thing.date} rights={rights} defaultSubteamId={scope.kind === "subteam" ? scope.id : null} />;
    if (thing?.kind === "gcal") return <GcalHost uid={thing.uid} />;
    if (picked.length > 1) return <BulkPane tasks={picked} outside={outside} rights={rights} today={w.today} offline={offline} onGo={onGo} />;
    if (task) return <TaskPane key={task.id} task={task} today={w.today} rights={rights} loop={loop} offline={offline} titleRef={titleRef} at={order.indexOf(task.id)} of={order.length} onGo={onGo} onStep={onStep} />;
    return null;
  })();
  const subteams = usePmStore((x) => x.subteams);
  const team = teamSel ? subteams.find((x) => x.id === teamSel) : null;
  return (
    <Inspector foot={<ReachHost where="pane" />} className="nx-pj-insp">
      {body ?? <ScopePane work={w} title={title} rights={rights} onMilestone={onMilestone} onTeam={onTeam} onWho={(id) => useUi.getState().setFilter({ who: useUi.getState().filter.who === id ? null : id })} />}
      {!body && team && <div className="nx-sec"><Button onClick={() => onTeam(team.id)}>Open {team.name}</Button></div>}
    </Inspector>
  );
}

/* ---------- Google Calendar: read once, when the calendar is opened ---------- */

let gcalNow: readonly GcalEvent[] = [];
function CalendarHost(p: { work: ReturnType<typeof useWork>; tasks: readonly TaskRow[]; defaults: NewTaskDefaults; onOpenTask: (t: TaskRow) => void; onGoTo: (t: TaskRow) => void }) {
  const { events, error, loading } = useGcalEvents();
  const on = useUi((s) => s.gcal);
  gcalNow = events;
  return (
    <div className="nx-pj-calwrap">
      {on && error && !loading && <div className="nx-pj-offline" role="status"><span className="nx-cut" data-tip={error}>Google Calendar not loaded.</span></div>}
      {/* Its colours are kept per scope: one scope's must not be written over another's. */}
      <Calendar key={p.work.subteam?.slug ?? ""} {...p} gcal={on ? events : []} />
    </div>
  );
}
function GcalHost({ uid }: { uid: string }) {
  const g = gcalNow.find((x) => x.uid === uid);
  return g ? <GcalPane g={g} /> : null;
}

/* ---------- nothing here ---------- */

function EmptyScope({ scope, name, unowned, teamName, onShow, why, onNew }: { scope: Scope; name: string; unowned: number; teamName: string | null; onShow: () => void; why: string | null; onNew: () => void }) {
  // The bench: two lines and, above them, the work that nobody has.
  const bench = (
    <svg width="220" height="96" viewBox="0 0 220 96" fill="none" className="nx-pj-bench" aria-hidden>
      <path d="M10 66h200M30 66v24M190 66v24" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      {Array.from({ length: Math.min(5, unowned) }, (_, i) => <rect key={i} x={34 + i * 32} y={44} width={22} height={20} rx={3} stroke="currentColor" strokeWidth="1.3" strokeDasharray="3 3" />)}
    </svg>
  );
  if (scope.kind === "mine" && unowned > 0 && teamName) return <Empty picture={bench} action={<Button onClick={onShow}>Show them</Button>}>{unowned === 1 ? `One ${teamName} task has no owner.` : `${plural(unowned, `${teamName} task`)} have no owner.`}</Empty>;
  if (scope.kind === "late") return <Empty>Nothing is late.</Empty>;
  return <Empty picture={bench} action={<Button why={why} onClick={onNew}>New task</Button>}>{scope.kind === "mine" ? "No task has your name on it." : scope.kind === "car" ? "This season has no open tasks." : `${name} has no open tasks.`}</Empty>;
}
