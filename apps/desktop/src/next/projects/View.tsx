import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { IconAdjustmentsHorizontal, IconCalendar, IconChartBar, IconClock, IconFlag, IconLayoutKanban, IconList, IconPlus, IconTimeline, IconUser, IconUsers } from "@tabler/icons-react";
import type { Milestone, TaskRow } from "@helios/pm-ui";
import { usePmStore } from "@pm/lib/pmStore";
import { usePmWorkspaceState } from "@pm/lib/usePmWorkspace";
import { recallVisibility, rememberVisibility, visibleSubteams, type SubteamVisibility } from "@pm/lib/subteamVisibility";
import { useWriteError } from "@pm/lib/useWriteError";
import { useGcalEvents, type GcalEvent } from "@pm/lib/useGcalEvents";
import { useOnline } from "../today/data/useNow";
import { Button, Command, Empty, ErrorBlock, Inspector, KEYS, LoadingRows, NO_SELECTION, NoteBar, OS, PaneEdge, SubteamGlyph, ToolButton, coldSelection, handSelection, only, openMenu, plural, staleText, useMedia, usePaneSize, type DataListHandle, type MenuItem } from "../kit";
import { ModuleBar, ModulePlaces, Place, PlaceHead, useCommands, useFocusOnShow, useModuleActive, useModuleKeys, useModulePlace } from "../shell";
import { landOnWork } from "./parts/keys";
import { askDelete, offlineNow, ready, toggleDone, undoPm } from "./actions";
import { useMySubteams, useRights, useWork } from "./data";
import { useHeldGroups } from "./held";
import { GROUP_WORD, SORT_WORD, isOpen, type GroupBy, type SortId } from "./model/tasks";
import { whyNotCreate, whyNotHideForAll, whyNotMilestone, whyNotSeason, whyNotEvent } from "./model/rules";
import { BulkPane } from "./parts/BulkPane";
import { ChainStage, useChain } from "./parts/ChainStage";
import { ReachHost } from "./parts/ReachHost";
import { ScopePane } from "./parts/ScopePane";
import { ScopeRow } from "./parts/ScopeRow";
import { SeasonStage } from "./parts/SeasonStage";
import { DeadlinesSheet, DeleteDialog, NewTaskSheet, SeasonSheet } from "./parts/Sheets";
import { TaskPane } from "./parts/TaskPane";
import { EventPane, GcalPane, MilestonePane } from "./parts/ThingPane";
import { isWorkView, scopeKeyOf, type PmPlace, type Scope, type ViewId } from "./place";
import { groupByOf, useUi, type NewTaskDefaults } from "./state";
import { Board } from "./views/Board";
import { Calendar } from "./views/Calendar";
import { LIST_COLUMNS, List } from "./views/List";
import { Progress } from "./views/Progress";
import { Timeline, type TimelineHandle } from "./views/Timeline";
import "./projects.css";

const Inset = lazy(() => import("./views/Inset"));

const VIEWS = [
  { id: "timeline", label: "Timeline", icon: IconTimeline },
  { id: "list", label: "List", icon: IconList },
  { id: "board", label: "Board", icon: IconLayoutKanban },
  { id: "calendar", label: "Calendar", icon: IconCalendar },
] as const;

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
  const home = useMemo<PmPlace>(() => (mine[0] ? { scope: "subteam", subteamId: mine[0].id, view: "timeline" } : { scope: "car", view: "timeline" }), [mine]);
  const [place, go, cold] = useModulePlace<PmPlace>("pm", home);
  const scope = useMemo<Scope>(() => {
    const team = (id: string | undefined): Scope | null => (id && subteams.some((x) => x.id === id) ? { kind: "subteam", id } : null);
    if (place.scope === "subteam") return team(place.subteamId) ?? (mine[0] ? { kind: "subteam", id: mine[0].id } : { kind: "car" });
    if (place.scope) return { kind: place.scope };
    // Opened at a task: its own subteam.
    const t = place.task ? tasks.find((x) => x.id === place.task) : null;
    return team(t?.subteam_id) ?? (mine[0] ? { kind: "subteam", id: mine[0].id } : { kind: "car" });
  }, [place.scope, place.subteamId, place.task, subteams, mine, tasks]);
  const view: ViewId = place.view ?? "timeline";
  const work = isWorkView(view);
  const subteam = scope.kind === "subteam" ? (subteams.find((x) => x.id === scope.id) ?? null) : null;
  const title = scope.kind === "mine" ? "Mine" : scope.kind === "late" ? "Late, everyone" : scope.kind === "car" ? "Whole car" : (subteam?.name ?? "Projects");

  const ui = useUi();
  const { prefs, setPrefs, selection, select, trial, thing } = ui;
  const by: GroupBy = groupByOf(view, prefs);
  const w = useWork(scope, by);
  const heldKey = `${scopeKeyOf(scope)}|${view}|${by}|${prefs.sort}|${prefs.dir}|${JSON.stringify(ui.filter)}|${activeId}|${ui.keepDone.size}`;
  const held = useHeldGroups(w.groups, heldKey);
  const groups = held.groups;
  const order = useMemo(() => groups.flatMap((g) => (prefs.shut[g.id] ? [] : g.tasks.map((t) => t.id))), [groups, prefs.shut]);
  const outside = useMemo(() => new Set(groups.flatMap((g) => [...g.outside])), [groups]);

  const moveTo = useCallback((next: PmPlace) => {
    // A question left half way does not come back over another screen.
    if (useUi.getState().reach?.id.startsWith("ask:")) useUi.setState({ reach: null });
    useUi.getState().closeReach();
    useUi.getState().setTrial(null);
    go(next);
  }, [go]);
  const setScope = useCallback((sc: Scope, extra: Partial<PmPlace> = {}) => {
    useUi.setState({ selection: NO_SELECTION, thing: null });
    useUi.getState().clearFilter();
    moveTo({ view: place.view, ...(sc.kind === "subteam" ? { scope: "subteam", subteamId: sc.id } : { scope: sc.kind }), ...extra });
  }, [moveTo, place.view]);
  const setView = useCallback((v: ViewId) => {
    // Progress is about all of it: the details of one task do not stay beside it.
    if (v === "progress") useUi.setState({ selection: NO_SELECTION, thing: null });
    moveTo({ ...placeRef.current, view: v, ...(v === "progress" ? { task: null } : {}) });
  }, [moveTo]);
  const placeRef = useRef(place);
  placeRef.current = place;
  // The scope on screen, spelled out, so a place never depends on who is asking.
  const spelled = useCallback((): PmPlace => ({ ...placeRef.current, ...(scope.kind === "subteam" ? { scope: "subteam" as const, subteamId: scope.id } : { scope: scope.kind }) }), [scope]);

  /* ---------- selection and place are one thing ---------- */
  const one = only(selection);
  const task = one ? (w.byId.get(one) ?? null) : null;
  const tl = useRef<TimelineHandle>(null);
  const list = useRef<DataListHandle>(null);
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
    if (prefs.shut[g.id]) {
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
  }, [fresh, groups, w.groups, prefs.shut, setPrefs, reveal, held]); // eslint-disable-line react-hooks/exhaustive-deps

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

  // A season switch empties what belonged to the last one.
  const season = useRef(activeId);
  useEffect(() => {
    if (season.current === activeId) return;
    season.current = activeId;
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
  const [paneW, setPaneW] = usePaneSize(`pm-details-${big ? "l" : mid ? "m" : "s"}`, big ? 400 : mid ? 332 : 288, 264, 520);
  const [paneH, setPaneH] = usePaneSize("pm-details-h", 260, 160, 520);
  const tableW = (big ? 440 : mid || under ? 400 : 356) + (OS === "win" ? 20 : 0);

  /* ---------- chain ---------- */
  const chain = useChain(task, w.today);
  // At 200 percent zoom the list comes first.
  const tiny = !useMedia("(min-height: 560px)");
  const showStage = work && prefs.chain && !(tiny && under);
  const carRows = view === "timeline" && (scope.kind === "car" || scope.kind === "late") && !w.filtering && by === "milestone";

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
  useModuleKeys({
    "Mod+1": () => setView("timeline"),
    "Mod+2": () => setView("list"),
    "Mod+3": () => setView("board"),
    "Mod+4": () => setView("calendar"),
    "Mod+N": () => newTask(),
    "Mod+Enter": () => (armed ? toggleDone(mineOf) : false),
    // The Undo on screen is the one the keys press.
    [KEYS.undo]: () => {
      const n = useUi.getState().note;
      if (n?.action && /^Undo/.test(n.action.label)) n.action.run();
      else return undoPm("undo");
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
      if (ui.reach) return ui.closeReach();
      if (trial) return ui.setTrial(null);
      if (selection.ids.size === 0) return false;
      select({ ...NO_SELECTION, lead: selection.lead, hand: true });
    },
  });

  /* ---------- menus ---------- */
  const seasons: MenuItem[] = projects.length
    ? [
        "-",
        { head: "Season" },
        ...[...projects].sort((a, b) => b.name.localeCompare(a.name, undefined, { numeric: true })).map((p): MenuItem => ({ label: p.name, checked: p.id === activeId, run: () => usePmStore.getState().setActiveProject(p.id) })),
        { label: "Rename this season...", why: whyNotSeason(rights), run: () => ui.showSheet({ kind: "renameSeason" }) },
        { label: "New season...", why: whyNotSeason(rights), run: () => ui.showSheet({ kind: "season" }) },
      ]
    : [];
  const titleMenu = (): MenuItem[] => [
    { label: "Mine", checked: scope.kind === "mine", run: () => setScope({ kind: "mine" }) },
    { label: "Whole car", checked: scope.kind === "car", run: () => setScope({ kind: "car" }) },
    { label: "Late, everyone", checked: scope.kind === "late", run: () => setScope({ kind: "late" }) },
    "-",
    ...subteams.map((x): MenuItem => ({ label: x.name, lead: <SubteamGlyph code={x.code} size={14} />, checked: scope.kind === "subteam" && scope.id === x.id, run: () => setScope({ kind: "subteam", id: x.id }) })),
    ...seasons,
  ];
  const arrange = (): MenuItem[] => [
    ...(work
      ? ([
          { head: "Group by" },
          ...(Object.keys(GROUP_WORD) as GroupBy[]).filter((g) => !(view === "board" && g === "none")).map((g): MenuItem => ({ label: GROUP_WORD[g], checked: by === g, run: () => setPrefs({ group: { ...prefs.group, [view]: g } }) })),
          "-",
          { head: "Sort by" },
          ...(["due", "start", "priority", "owner", "name", "status"] as SortId[]).map((x): MenuItem => ({ label: SORT_WORD[x], checked: prefs.sort === x, run: () => setPrefs({ sort: x, dir: "asc" }) })),
          "-",
          { label: "Show the chain and the season", checked: prefs.chain, run: () => setPrefs({ chain: !prefs.chain }) },
          { label: "Show done tasks", checked: ui.filter.done, run: () => ui.setFilter({ done: !ui.filter.done }) },
          view === "list" && { label: "Columns", items: LIST_COLUMNS.map((c): MenuItem => ({ label: c.label, checked: prefs.columns.includes(c.id), run: () => setPrefs({ columns: prefs.columns.includes(c.id) ? prefs.columns.filter((x) => x !== c.id) : [...prefs.columns, c.id] }) })) },
          { label: "Close all groups", run: () => setPrefs({ shut: { ...prefs.shut, ...Object.fromEntries(groups.map((g) => [g.id, true as const])) } }) },
          { label: "Open all groups", run: () => setPrefs({ shut: {} }) },
          "-",
        ] as MenuItem[])
      : []),
    { label: "Copy deadlines...", run: () => ui.showSheet({ kind: "deadlines" }) },
    { label: "New event...", why: whyNotEvent(rights), run: () => { setPrefs({ details: true }); ui.showThing({ kind: "newEvent", date: w.today }); } },
    { label: "New milestone...", why: whyNotMilestone(rights), run: () => { setPrefs({ details: true }); ui.showThing({ kind: "newMilestone", date: w.today }); } },
    "-",
    scope.kind !== "mine" && scope.kind !== "late" && { label: "Team board...", run: () => setView("team") },
    scope.kind !== "mine" && scope.kind !== "late" && { label: "Dependency map...", run: () => setView("graph") },
    { label: "Read everything again", keys: KEYS.refresh, run: ws.refresh },
  ];

  useCommands(() => [
    { id: "pm:new", title: "New task...", also: "add create todo", keys: "Mod+N", module: "pm", why: noCreate, run: () => newTask() },
    { id: "pm:mine", title: "Go to Mine", also: "my tasks work", module: "pm", run: () => setScope({ kind: "mine" }) },
    { id: "pm:car", title: "Go to Whole car", also: "all teams everyone", module: "pm", run: () => setScope({ kind: "car" }) },
    { id: "pm:late", title: "Go to Late, everyone", also: "overdue", module: "pm", run: () => setScope({ kind: "late" }) },
    { id: "pm:deadlines", title: "Copy deadlines...", also: "report overdue export", module: "pm", run: () => useUi.getState().showSheet({ kind: "deadlines" }) },
    { id: "pm:progress", title: "Show progress", also: "productivity statistics velocity", module: "pm", run: () => setView("progress") },
    task && { id: "pm:done", title: task.status === "done" ? "Mark not done" : "Mark done", fact: task.title, keys: "Mod+Enter", module: "pm", run: () => toggleDone([task]) },
    task && { id: "pm:delete", title: "Delete...", fact: task.title, module: "pm", run: () => askDelete([task]) },
  ], [noCreate, newTask, setScope, setView, task]);

  /* ---------- sidebar ---------- */
  const [vis, setVis] = useState<SubteamVisibility>(() => recallVisibility(activeId));
  useEffect(() => setVis(recallVisibility(activeId)), [activeId]);
  const putVis = (v: SubteamVisibility) => {
    rememberVisibility(activeId, v);
    setVis(v);
  };
  const hiddenSet = useMemo(() => new Set(hiddenAll), [hiddenAll]);
  const shownTeams = useMemo(() => visibleSubteams(subteams, hiddenSet, vis), [subteams, hiddenSet, vis]);
  const myIds = new Set(mine.map((x) => x.id));
  const others = shownTeams.filter((x) => !myIds.has(x.id));
  const hidden = subteams.filter((x) => !myIds.has(x.id) && !shownTeams.includes(x));
  const [showHidden, setShowHidden] = useState(false);
  const teamMenu = (id: string, name: string): MenuItem[] => {
    const serverHid = hiddenSet.has(id);
    const isHidden = !shownTeams.some((x) => x.id === id);
    return [
      { label: "Open", run: () => setScope({ kind: "subteam", id }) },
      { label: "Show progress", run: () => setScope({ kind: "subteam", id }, { view: "progress" }) },
      "-",
      isHidden
        ? { label: "Show for me", run: () => putVis({ hide: vis.hide.filter((x) => x !== id), unhide: serverHid ? [...new Set([...vis.unhide, id])] : vis.unhide }) }
        : { label: "Hide for me", run: () => { putVis({ hide: [...new Set([...vis.hide, id])], unhide: vis.unhide.filter((x) => x !== id) }); ui.say({ text: `${name} is hidden here, on this computer.`, action: { label: "Undo", run: () => putVis(vis) } }); } },
      serverHid
        ? { label: "Show for everyone...", why: whyNotHideForAll(rights), run: () => ui.openReach({ id: `showall:${id}`, where: "foot", text: <>Show {name} in everyone's list this season.</>, commit: "Show for everyone", run: async () => (ready() && (await usePmStore.getState().showProjectSubteam(id)) ? undefined : "Not changed. The server refused it.") }) }
        : { label: "Hide for everyone...", why: whyNotHideForAll(rights), run: () => ui.openReach({ id: `hideall:${id}`, where: "foot", text: <>Hide {name} from everyone's list this season. <span className="nx-q">Its tasks stay where they are.</span></>, commit: "Hide for everyone", run: async () => (ready() && (await usePmStore.getState().hideProjectSubteam(id)) ? undefined : "Not changed. The server refused it.") }) },
    ];
  };
  const is = (k: Scope["kind"], id?: string) => scope.kind === k && (!id || (scope.kind === "subteam" && scope.id === id));
  const progressRow = (on: boolean) => on && (
    <Place level={1} icon={IconChartBar} label="Progress" current={view === "progress"} onOpen={() => setView(view === "progress" ? "timeline" : "progress")} />
  );
  const cur = (on: boolean) => on && view !== "progress";
  const toWork = (sc: Scope) => setScope(sc, isWorkView(view) ? {} : { view: "timeline" });

  /* ---------- body ---------- */
  const counts = w.counts;
  const openN = w.base.filter(isOpen).length;
  const lateN = w.base.filter((t) => isOpen(t) && t.due_date && t.due_date.slice(0, 10) < w.today).length;
  const stale = ws.source === "cache" && ws.cachedAt ? staleText(new Date(ws.cachedAt)) : offline && ws.lastSyncAt ? staleText(new Date(ws.lastSyncAt)) : "";
  const sub = [
    scope.kind === "mine" || scope.kind === "late" ? `${openN} of ${counts.car}` : `${openN} open`,
    lateN && scope.kind !== "late" ? `${lateN} late` : "",
    projects.length > 1 ? (projects.find((p) => p.id === activeId)?.name ?? "") : "",
    stale,
  ].filter(Boolean).join(", ");
  const emptyScope = work && w.base.length === 0 && !w.filtering;
  const hiddenByFilter = work && w.shown.length === 0 && w.base.length > 0;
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
      <NoteBar note={ui.note} onClear={() => ui.say(null)} />
    </>
  );

  const body = !work ? (
    view === "progress" ? (
      <Progress key={scopeKeyOf(scope)} subteamId={subteam?.id ?? null} title={title} onTask={(id) => { select(handSelection(id)); setPrefs({ details: true }); }} />
    ) : (
      <Suspense fallback={<LoadingRows />}>
        <Inset kind={view === "team" ? "team" : "graph"} slug={subteam?.slug ?? null} title={title} onBack={() => setView("timeline")} />
      </Suspense>
    )
  ) : emptyScope ? (
    <EmptyScope scope={scope} name={title} unowned={mine[0] ? tasks.filter((t) => isOpen(t) && t.subteam_id === mine[0]!.id && !t.owner_id && (t.owners ?? []).length === 0).length : 0} teamName={mine[0]?.name ?? null} onShow={() => { setScope({ kind: "subteam", id: mine[0]!.id }); useUi.getState().setFilter({ who: "-" }); }} why={noCreate} onNew={() => newTask()} />
  ) : hiddenByFilter ? (
    <Empty action={<Button onClick={ui.clearFilter}>Show all {w.base.filter(isOpen).length}</Button>}>No task passes the filter.</Empty>
  ) : view === "timeline" ? (
    <Timeline ref={tl} work={w} groups={groups} teams={carRows} tableWidth={tableW} onOpenTask={openTask} onOpenTeam={(id) => setScope({ kind: "subteam", id })} onGoTo={goToTeamOf} onMilestone={onMilestone} />
  ) : view === "list" ? (
    <List ref={list} work={w} groups={groups} onOpenTask={openTask} onGoTo={goToTeamOf} />
  ) : view === "board" ? (
    <Board work={w} groups={groups} by={by} onOpenTask={openTask} onGoTo={goToTeamOf} defaults={newTaskDefaults} />
  ) : (
    <CalendarHost work={w} tasks={groups.flatMap((g) => g.tasks)} defaults={newTaskDefaults} onOpenTask={openTask} onGoTo={goToTeamOf} />
  );

  const detailsOn = prefs.details && (work || (view === "progress" && (!!task || picked.length > 1 || !!thing)));
  const pane = detailsOn && (
    <Details
      w={w} scope={scope} title={title} rights={rights} task={task} picked={picked} outside={outside} offline={offline} order={order} titleRef={titleRef} loop={w.loop}
      thing={thing} milestones={milestones} events={events} onMilestone={onMilestone} onGo={goTask} onStep={stepTask}
      onTeam={(id) => setScope({ kind: "subteam", id })}
      teamSel={one?.startsWith("team:") ? one.split(":").pop()! : null}
    />
  );

  return (
    <>
      <ModuleBar
        title={view === "progress" ? `${title}, progress` : title}
        sub={sub}
        titleMenu={titleMenu}
        views={{ items: VIEWS.map((v, i) => ({ ...v, keys: `Mod+${i + 1}` })), value: (work ? view : "") as (typeof VIEWS)[number]["id"], onChange: setView }}
        commands={
          <>
            <ToolButton icon={IconAdjustmentsHorizontal} label="Arrange" menu onClick={(e) => openMenu(e.currentTarget, arrange(), { label: "Arrange", align: "end" })} />
            <ToolButton icon={IconPlus} label="New task" keys="Mod+N" why={noCreate} testId="new-task" onClick={() => newTask()} />
          </>
        }
        filter={work ? { value: ui.filter.q, onChange: (q) => ui.setFilter({ q }), placeholder: `Filter ${scope.kind === "car" || scope.kind === "late" ? "tasks" : title === "Mine" ? "mine" : title}`, onLeave: focusWork } : undefined}
        inspector={{ shown: detailsOn, onChange: (details) => setPrefs({ details }) }}
      />
      <ModulePlaces label="Projects">
        <Place testId="scope-mine" icon={IconUser} label="Mine" count={counts.mine} current={cur(is("mine"))} onOpen={() => toWork({ kind: "mine" })} />
        {mine.map((x) => (
          <PlaceGroup key={x.id}>
            <Place testId="scope-subteam" lead={<SubteamGlyph code={x.code} />} label={x.name} count={counts.team.get(x.id) ?? 0} current={cur(is("subteam", x.id))} onOpen={() => toWork({ kind: "subteam", id: x.id })} menu={() => teamMenu(x.id, x.name)} />
            {progressRow(is("subteam", x.id))}
          </PlaceGroup>
        ))}
        <Place icon={IconFlag} label="Whole car" count={counts.car} current={cur(is("car"))} onOpen={() => toWork({ kind: "car" })} />
        {progressRow(is("car"))}
        <Place level={1} icon={IconClock} label="Late, everyone" count={counts.late} current={cur(is("late"))} onOpen={() => toWork({ kind: "late" })} />
        <Place icon={IconUsers} label={mine.length ? "Other subteams" : "Subteams"} expanded={prefs.others} onToggle={(o) => setPrefs({ others: o })} onOpen={() => setPrefs({ others: !prefs.others })} />
        {prefs.others && others.map((x) => (
          <PlaceGroup key={x.id}>
            <Place level={1} testId="scope-subteam" lead={<SubteamGlyph code={x.code} />} label={x.name} count={counts.team.get(x.id) ?? 0} current={cur(is("subteam", x.id))} onOpen={() => toWork({ kind: "subteam", id: x.id })} menu={() => teamMenu(x.id, x.name)} />
            {progressRow(is("subteam", x.id))}
          </PlaceGroup>
        ))}
        {prefs.others && hidden.length > 0 && (
          <>
            <Place level={1} label={`Hidden, ${hidden.length}`} expanded={showHidden} onToggle={setShowHidden} onOpen={() => setShowHidden(!showHidden)} />
            {showHidden && hidden.map((x) => <Place key={x.id} level={1} lead={<SubteamGlyph code={x.code} />} label={x.name} count={counts.team.get(x.id) ?? 0} current={cur(is("subteam", x.id))} onOpen={() => toWork({ kind: "subteam", id: x.id })} menu={() => teamMenu(x.id, x.name)} />)}
          </>
        )}
        {subteams.length === 0 && <PlaceHead>No subteams yet</PlaceHead>}
      </ModulePlaces>

      <div className={under ? "nx-pj nx-pj-stack" : "nx-pj"} style={pane ? (under ? { gridTemplateRows: `minmax(${view === "timeline" || view === "list" ? 258 : 200}px,1fr) minmax(0,${paneH}px)` } : { gridTemplateColumns: `minmax(0,1fr) ${paneW}px` }) : undefined} data-view={view}>
        <div className="nx-pj-main">
          {work && <ScopeRow work={w} held={held.pending} onRelease={held.release} />}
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
          {showStage && !emptyScope && (chain && task ? <ChainStage chain={chain} taskId={task.id} today={w.today} folded={short || view === "calendar"} onGo={goTask} /> : <SeasonStage work={w} name={scope.kind === "mine" ? "Your list" : scope.kind === "subteam" ? title : "The team"} folded={short || view === "calendar"} onMilestone={onMilestone} />)}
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
      {ui.deleting && <DeleteDialog key={ui.deleting.ids.join()} spec={ui.deleting} />}
    </>
  );
}

const PlaceGroup = ({ children }: { children: React.ReactNode }) => <>{children}</>;

/* ---------- details ---------- */

type DetailsProps = {
  w: ReturnType<typeof useWork>; scope: Scope; title: string; rights: ReturnType<typeof useRights>; task: TaskRow | null; picked: TaskRow[]; outside: ReadonlySet<string>; offline: boolean; order: string[];
  titleRef: React.RefObject<HTMLTextAreaElement>; loop: string[] | null; thing: ReturnType<typeof useUi.getState>["thing"]; milestones: Milestone[]; events: ReturnType<typeof usePmStore.getState>["events"];
  onMilestone: (m: Milestone) => void; onGo: (id: string) => void; onStep: (d: 1 | -1) => void; onTeam: (id: string) => void; teamSel: string | null;
};
function Details({ w, scope, title, rights, task, picked, outside, offline, order, titleRef, loop, thing, milestones, events, onMilestone, onGo, onStep, onTeam, teamSel }: DetailsProps) {
  const subteams = usePmStore((s) => s.subteams);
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
      <Calendar {...p} gcal={on ? events : []} />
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
