import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as RKeyboardEvent } from "react";
import { IconArrowLeft, IconArrowRight, IconArrowUpRight, IconChevronDown, IconChevronUp, IconFocusCentered, IconMinus, IconPlus } from "@tabler/icons-react";
import type { Milestone, Subteam, TaskRow } from "@helios/pm-ui";
import { computeCriticalPath, type TaskColorProperty } from "@helios/pm-ui";
import { usePmStore } from "@pm/lib/pmStore";
import { dayIso, dayNumber } from "@pm/lib/taskGraph";
import { isPlausibleIsoDate } from "@pm/lib/plausibleDate";
import { SORT_LABEL, isGanttSort, moveInGroup, recallManualOrder, rememberManualOrder, taskComparator, type GanttSort } from "@pm/lib/ganttOrder";
import { recallGanttSettings, rememberGanttSettings } from "@pm/lib/ganttSettings";
import { usePrimaryOnly } from "@pm/lib/primaryOnly";
import { MILESTONE_WORD } from "@pm/lib/labels";
import { useScrollMemory, hasScrollMemory } from "@pm/lib/useScrollMemory";
import { Empty, Icon, OS, ToolButton, click, cx, handSelection, openMenu, type MenuItem } from "../../kit";
import { getRights } from "../actions";
import { useScoped, type Work } from "../data";
import { whyNotMilestone } from "../model/rules";
import type { Scope } from "../place";
import { useUi, type NewTaskDefaults } from "../state";
import { listKey } from "../parts/keys";
import { taskMenu } from "../parts/menu";
import { shortDay } from "../text";
import { toneStyle, tones } from "../parts/tint";
import { Bar, KeyButton, KeyGroup, KeyRow, Pick } from "../parts/Bar";
import { PropKey, fillWord, outlineWord } from "../parts/Key";
import { TeamGlyph } from "../parts/TeamGlyph";

const LABEL_W = 232;
const HEAD_H = 40;
const GROUP_H = 28;
const DAY_PX = { min: 4, max: 48 } as const;
const ROW_PX = { min: 24, max: 60 } as const;
const MAX_DAYS = 3660;
const PROPS: TaskColorProperty[] = ["status", "priority", "subteam", "owner"];
/** Classic's orders, in plain words. */
const SORT_WORD: Record<GanttSort, string> = { manual: "By hand", criticality: "Most critical first", upcoming: "Soonest due first", alpha: "By name", subsystem: "By subsystem", subteam_asc: "Subteams A to Z", subteam_desc: "Subteams Z to A" };

interface Bar { task: TaskRow; row: number; x: number; days: number; ext: boolean }

/**
 * Classic's Gantt: one chart for the scope, grouped by subteam, a bar per dated task,
 * dependency arrows, today and milestone cursors, the critical path. Settings are
 * saved in the same per-scope keys Classic uses.
 */
export const Gantt = memo(function Gantt({ work, scope, subteam, title, onOpenTask, newTask }: { work: Work; scope: Scope; subteam: Subteam | null; title: string; onOpenTask: (t: TaskRow) => void; onMilestone: (m: Milestone) => void; newTask: (d?: NewTaskDefaults) => void }) {
  void newTask;
  const slug = subteam?.slug ?? null;
  const projectId = usePmStore((s) => s.projectId);
  const subteams = usePmStore((s) => s.subteams);
  const subsystems = usePmStore((s) => s.subsystems);
  const milestones = usePmStore((s) => s.milestones);
  const deps = usePmStore((s) => s.dependencies);
  const tasks = usePmStore((s) => s.tasks);
  const prefs = useUi((s) => s.prefs);
  const setPrefs = useUi((s) => s.setPrefs);
  const selection = useUi((s) => s.selection);
  const select = useUi((s) => s.select);
  const [primary, setPrimary] = usePrimaryOnly();
  const scoped = useScoped(scope, work.today);
  const critical = useMemo(() => computeCriticalPath(tasks, deps), [tasks, deps]);
  const dayPx = prefs.ganttPx;
  const rowPx = prefs.rowPx;
  const [settings, setSettings] = useState(() => recallGanttSettings(slug));
  useEffect(() => rememberGanttSettings(slug, settings), [slug, settings]);
  const { bgProperty, outlineProperty, showDependencies, sort } = settings;
  const [manual, setManual] = useState(() => recallManualOrder(projectId, slug));
  useEffect(() => setManual(recallManualOrder(projectId, slug)), [projectId, slug]);
  const moveTask = useCallback((group: readonly string[], id: string, d: -1 | 1) => {
    setManual((prev) => {
      const live = new Set(usePmStore.getState().tasks.map((t) => t.id));
      const next = moveInGroup(prev, group, id, d).filter((x) => live.has(x));
      rememberManualOrder(projectId, slug, next);
      return next;
    });
  }, [projectId, slug]);

  const bad = useMemo(() => scoped.rows.filter(({ task: t }) => (t.start_date != null && !isPlausibleIsoDate(t.start_date)) || (t.due_date != null && !isPlausibleIsoDate(t.due_date))).map((r) => r.task), [scoped.rows]);

  const layout = useMemo(() => {
    const badIds = new Set(bad.map((t) => t.id));
    const days: number[] = [];
    for (const { task: t } of scoped.rows) {
      if (badIds.has(t.id)) continue;
      if (t.start_date) days.push(dayNumber(t.start_date));
      if (t.due_date) days.push(dayNumber(t.due_date));
    }
    for (const m of milestones) if (isPlausibleIsoDate(m.target_date)) days.push(dayNumber(m.target_date));
    if (!days.length) return null;
    const first = Math.min(...days) - 2;
    const last = Math.min(Math.max(...days) + 2, first + MAX_DAYS);
    const byTeam = new Map<string, TaskRow[]>();
    for (const { task: t } of scoped.rows) {
      if (!t.start_date || !t.due_date || badIds.has(t.id)) continue;
      byTeam.set(t.subteam_id, [...(byTeam.get(t.subteam_id) ?? []), t]);
    }
    const cmp = taskComparator(sort, critical, subsystems, manual);
    const order = [...subteams];
    if (sort === "subteam_asc") order.sort((a, b) => a.name.localeCompare(b.name));
    else if (sort === "subteam_desc") order.sort((a, b) => b.name.localeCompare(a.name));
    const bars: Bar[] = [];
    const groups: { subteam: Subteam; head: number; ids: string[] }[] = [];
    let row = 0;
    for (const s of order) {
      const ts = (byTeam.get(s.id) ?? []).sort(cmp);
      if (!ts.length) continue;
      groups.push({ subteam: s, head: row, ids: ts.map((t) => t.id) });
      row += 1;
      for (const t of ts) {
        bars.push({ task: t, row, x: dayNumber(t.start_date!) - first, days: Math.max(1, dayNumber(t.due_date!) - dayNumber(t.start_date!) + 1), ext: scoped.relationById.get(t.id) !== "owned" });
        row += 1;
      }
    }
    return { first, last, total: last - first + 1, rows: row, bars, groups };
  }, [scoped, bad, milestones, subteams, sort, critical, subsystems, manual]);

  // Milestone names sit in a band above the first row, stacked in lanes so close ones do not cover each other.
  const msLanes = useMemo(() => {
    if (!layout) return [];
    const ends: number[] = [];
    return milestones
      .filter((m) => !prefs.cursorsOff[m.id] && isPlausibleIsoDate(m.target_date))
      .map((m) => ({ m, x: (dayNumber(m.target_date) - layout.first) * dayPx }))
      .filter((o) => o.x >= 0 && o.x <= layout.total * dayPx)
      .sort((a, b) => a.x - b.x)
      .map((o) => {
        const w = Math.max(o.m.name.length * 6.6, 130) + 16;
        let lane = ends.findIndex((e) => e + 4 <= o.x);
        if (lane < 0) lane = ends.length;
        ends[lane] = o.x + w;
        return { m: o.m, lane };
      });
  }, [layout, milestones, prefs.cursorsOff, dayPx]);
  const msBand = msLanes.length ? (Math.max(...msLanes.map((o) => o.lane)) + 1) * 34 + 6 : 0;
  const rowTop = useCallback((r: number, groups: { head: number }[]) => {
    const heads = groups.filter((g) => g.head < r).length;
    return msBand + heads * GROUP_H + (r - heads) * rowPx;
  }, [rowPx, msBand]);

  // The first time a scope opens it lands on today, a quarter of the way in; a scope seen before keeps its place.
  const memKey = `gantt:${slug ?? "__project__"}`;
  const mem = useScrollMemory(memKey);
  const box = useRef<HTMLDivElement | null>(null);
  const placed = useRef<string | null>(null);
  useEffect(() => {
    const n = box.current;
    if (!n || !layout || placed.current === memKey) return;
    placed.current = memKey;
    if (hasScrollMemory(memKey)) return;
    n.scrollLeft = Math.max(0, (dayNumber(work.today) - layout.first) * dayPx - (n.clientWidth - LABEL_W) * 0.25);
  }, [layout, memKey, dayPx, work.today]);
  // Ctrl and wheel zoom time; with Shift, rows. A native listener, because a passive one cannot stop the page zooming.
  const wheel = useRef<(() => void) | null>(null);
  const setBox = useCallback((n: HTMLDivElement | null) => {
    wheel.current?.();
    wheel.current = null;
    box.current = n;
    mem(n);
    if (!n) return;
    const on = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const d = e.deltaY < 0 ? 2 : -2;
      const p = useUi.getState().prefs;
      if (e.shiftKey) useUi.getState().setPrefs({ rowPx: Math.min(ROW_PX.max, Math.max(ROW_PX.min, p.rowPx + d)) });
      else useUi.getState().setPrefs({ ganttPx: Math.min(DAY_PX.max, Math.max(DAY_PX.min, p.ganttPx + d)) });
    };
    n.addEventListener("wheel", on, { passive: false });
    wheel.current = () => n.removeEventListener("wheel", on);
  }, [mem]);

  // Which days are on screen, in steps of a week, so scrolling re-draws only when a bar may have left or entered.
  const [win, setWin] = useState<[number, number]>([0, 1e6]);
  const onScroll = useCallback(() => {
    const n = box.current;
    if (!n) return;
    const l = Math.floor(n.scrollLeft / (dayPx * 7)) * 7;
    const r = Math.ceil((n.scrollLeft + n.clientWidth - LABEL_W) / (dayPx * 7)) * 7;
    setWin((p) => (p[0] === l && p[1] === r ? p : [l, r]));
  }, [dayPx]);
  useEffect(onScroll, [onScroll, layout]);
  const order = useMemo(() => layout?.bars.map((b) => b.task.id) ?? [], [layout]);
  const byId = work.byId;
  const reveal = useCallback((id: string) => box.current?.querySelector(`[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" }), []);
  const onKeyDown = (e: RKeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    listKey(e, { order, labels: order.map((id) => byId.get(id)?.title ?? ""), selection, select, reveal, onEnter: (id) => { const t = byId.get(id); if (t) onOpenTask(t); }, menu: (ids) => taskMenu(order.filter((id) => ids.has(id)).map((id) => byId.get(id)).filter((t): t is TaskRow => !!t), { open: onOpenTask }) });
  };
  const [dim, setDim] = [prefs.dimOthers, (v: boolean) => setPrefs({ dimOthers: v })];

  const cursorsMenu = (): MenuItem[] => [
    { head: "Milestone lines on the chart" },
    ...(milestones.length ? milestones.map((m): MenuItem => ({ label: m.name, fact: shortDay(m.target_date), checked: !prefs.cursorsOff[m.id], run: () => { const off = { ...prefs.cursorsOff }; if (off[m.id]) delete off[m.id]; else off[m.id] = true; setPrefs({ cursorsOff: off }); } })) : [{ label: "No milestones", why: "Nothing to show" } as MenuItem]),
    "-",
    milestones.length > 0 && { label: "Change a milestone", items: milestones.map((m): MenuItem => ({ label: m.name, fact: shortDay(m.target_date), run: () => { useUi.getState().showThing({ kind: "milestone", id: m.id }); setPrefs({ details: true }); } })) },
    { label: "New milestone...", why: whyNotMilestone(getRights()), run: () => { useUi.getState().showThing({ kind: "newMilestone", date: work.today }); setPrefs({ details: true }); } },
  ];
  const toToday = () => { const n = box.current; if (n && layout) n.scrollTo({ left: Math.max(0, (dayNumber(work.today) - layout.first) * dayPx - (n.clientWidth - LABEL_W) * 0.25), behavior: "smooth" }); };

  const bump = (k: "ganttPx" | "rowPx", d: number) => { const b = k === "ganttPx" ? DAY_PX : ROW_PX; setPrefs({ [k]: Math.min(b.max, Math.max(b.min, prefs[k] + d)) } as Partial<typeof prefs>); };
  const shownMs = milestones.filter((m) => !prefs.cursorsOff[m.id]).length;
  const toolbar = (
    <Bar
      label="Gantt"
      testId="gantt-bar"
      right={
        <>
          <KeyButton width={340}>
            {() => (
              <>
                <PropKey role="Fill" prop={bgProperty} as="fill" />
                <PropKey role="Outline" prop={outlineProperty} as="edge" />
                <KeyGroup title="On the chart">
                  <KeyRow swatch={<i className="nx-pj-todaykey" />}>Today</KeyRow>
                  <KeyRow swatch={<i className="nx-pj-mskey" />}>Milestone</KeyRow>
                  <KeyRow swatch={<i className="nx-pj-critdot" />}>On the critical path</KeyRow>
                  <KeyRow swatch={<Icon as={IconArrowUpRight} size={12} />}>Another subteam's task</KeyRow>
                </KeyGroup>
                <p className="nx-pj-keynote">An arrow at the end of a row scrolls to a bar that is out of view. Hold Ctrl and scroll to zoom the days, with Shift the rows.</p>
              </>
            )}
          </KeyButton>
          <span className="nx-pj-fbn">
            <span className="nx-q">Rows</span>
            <span className="nx-pj-fbt">
              <ToolButton icon={IconMinus} size={14} label="Shorter rows" why={rowPx <= ROW_PX.min ? "As short as they go" : null} onClick={() => bump("rowPx", -2)} />
              <ToolButton icon={IconPlus} size={14} label="Taller rows" why={rowPx >= ROW_PX.max ? "As tall as they go" : null} onClick={() => bump("rowPx", 2)} />
            </span>
          </span>
          <span className="nx-pj-fbn">
            <span className="nx-q">Days</span>
            <span className="nx-pj-fbt">
              <ToolButton icon={IconMinus} size={14} label="Narrower days" tip={`Narrower days, ${dayPx} px each now`} why={dayPx <= DAY_PX.min ? "As narrow as they go" : null} onClick={() => bump("ganttPx", -2)} />
              <ToolButton icon={IconPlus} size={14} label="Wider days" tip={`Wider days, ${dayPx} px each now`} why={dayPx >= DAY_PX.max ? "As wide as they go" : null} onClick={() => bump("ganttPx", 2)} />
              <ToolButton icon={IconFocusCentered} size={14} label="Today" onClick={toToday} />
            </span>
          </span>
        </>
      }
    >
      <Pick name="Order" testId="sort-by" on={sort !== "criticality"} value={SORT_WORD[sort]} items={() => (Object.keys(SORT_LABEL) as GanttSort[]).map((k): MenuItem => ({ label: SORT_WORD[k], checked: sort === k, run: () => isGanttSort(k) && setSettings((x) => ({ ...x, sort: k })) }))} />
      <Pick name="Fill" testId="fill-by" value={fillWord(bgProperty)} items={() => PROPS.map((p): MenuItem => ({ label: fillWord(p), checked: bgProperty === p, run: () => setSettings((x) => ({ ...x, bgProperty: p })) }))} />
      <Pick name="Outline" testId="outline-by" value={outlineWord(outlineProperty)} items={() => PROPS.map((p): MenuItem => ({ label: outlineWord(p), checked: outlineProperty === p, run: () => setSettings((x) => ({ ...x, outlineProperty: p })) }))} />
      <Pick
        name="Show" testId="show" on={!showDependencies || dim || (!!subteam && primary)}
        value={[showDependencies ? "Dependencies" : "No dependencies", dim && "critical path", subteam && primary && `led by ${subteam.name}`].filter(Boolean).join(", ")}
        items={() => [
          { label: "Dependency lines", checked: showDependencies, run: () => setSettings((x) => ({ ...x, showDependencies: !showDependencies })) },
          { label: "Dim what is not on the critical path", checked: dim, run: () => setDim(!dim) },
          subteam && { label: `Only tasks led by ${subteam.name}`, checked: primary, run: () => setPrimary(!primary) },
        ]}
      />
      <Pick name="Milestones" testId="milestones-menu" on={shownMs !== milestones.length} value={shownMs === milestones.length ? `Milestones, ${milestones.length}` : `Milestones, ${shownMs} of ${milestones.length}`} items={cursorsMenu} />
    </Bar>
  );

  if (!layout) {
    return (
      <div className="nx-pj-gantt">
        {toolbar}
        <Empty>{invalid(bad)}No task in {title} has both a start and a due date, so there is nothing to chart.</Empty>
      </div>
    );
  }
  const { bars, groups, total, first } = layout;
  const width = total * dayPx;
  const height = msBand + groups.length * GROUP_H + (layout.rows - groups.length) * rowPx;
  const byBar = new Map(bars.map((b) => [b.task.id, b]));
  const rect = (b: Bar) => {
    const h = Math.max(10, rowPx - 10);
    const top = rowTop(b.row, groups) + (rowPx - h) / 2;
    return { l: b.x * dayPx, r: b.x * dayPx + Math.max(4, b.days * dayPx - 2), t: top, b: top + h, cy: top + h / 2 };
  };
  const todayX = (dayNumber(work.today) - first) * dayPx;

  const font = Math.min(14, Math.max(11, Math.round(rowPx * 0.4)));
  const monthStarts: { x: number; label: string }[] = [];
  const ticks: { x: number; label: string; weekend: boolean }[] = [];
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  for (let i = 0; i < total; i++) {
    const iso = dayIso(first + i);
    const dow = (first + i + 4) % 7; // 0 = Sunday
    if (i === 0 || iso.slice(8) === "01") monthStarts.push({ x: i * dayPx, label: `${MON[Number(iso.slice(5, 7)) - 1]}${iso.slice(8) === "01" && iso.slice(5, 7) === "01" ? ` ${iso.slice(0, 4)}` : ""}` });
    if (dayPx >= 18 || (dow === 1 && dayPx >= 5)) ticks.push({ x: i * dayPx, label: String(Number(iso.slice(8))), weekend: dow === 0 || dow === 6 });
  }
  const weekends = dayPx >= 6 ? Array.from({ length: total }, (_, i) => i).filter((i) => { const d = (first + i + 4) % 7; return d === 0 || d === 6; }) : [];

  return (
    <div className="nx-pj-gantt">
      {toolbar}
      {bad.length > 0 && <p className="nx-q nx-s12 nx-pj-badnote" role="status">{invalid(bad)}</p>}
      <div className="nx-pj-ringbox">
      <div ref={setBox} className="nx-pj-gscroll nx-scroll" onScroll={onScroll} role="grid" aria-label={`Gantt, ${title}`} aria-rowcount={layout.rows} tabIndex={0} data-pane onKeyDown={onKeyDown}
        onPointerDown={(e) => { if (!(e.target as Element).closest("[data-id], button")) select({ ...selection, ids: new Set(), anchor: null, hand: true }); }}>
        <div className="nx-pj-gwide" style={{ width: LABEL_W + width }}>
          <div className="nx-pj-glabels" style={{ width: LABEL_W }}>
            <div className="nx-pj-ghead nx-q nx-s12" style={{ height: HEAD_H }}>Subteam and task</div>
            {msBand > 0 && <div className="nx-pj-gspacer" style={{ height: msBand }} aria-hidden />}
            {groups.map((g) => (
              <div key={g.subteam.id}>
                <div className="nx-pj-ggroup" style={{ height: GROUP_H }}><TeamGlyph code={g.subteam.code} size={14} /><b className="nx-b6 nx-cut">{g.subteam.name}</b><span className="nx-q nx-num">{g.ids.length}</span></div>
                {g.ids.map((id, i) => {
                  const b = byBar.get(id)!;
                  const sel = selection.ids.has(id);
                  return (
                    <div key={id} role="row" className={cx("nx-pj-glabel", b.ext && "nx-q", sel && "nx-pj-gsel")} style={{ height: rowPx, fontSize: font }} data-tip={b.task.title.length > 30 ? b.task.title : undefined}>
                      <span className="nx-cut">{b.task.title}</span>
                      {b.x + b.days < win[0] && <ToolButton icon={IconArrowLeft} size={12} label={`Scroll to ${b.task.title}, earlier`} data-tip="Its bar is earlier. Press to scroll to it" onClick={() => box.current?.scrollTo({ left: Math.max(0, b.x * dayPx - 60), behavior: "smooth" })} />}
                      {b.x > win[1] && <ToolButton icon={IconArrowRight} size={12} label={`Scroll to ${b.task.title}, later`} data-tip="Its bar is later. Press to scroll to it" onClick={() => box.current?.scrollTo({ left: Math.max(0, b.x * dayPx - 60), behavior: "smooth" })} />}
                      {sort === "manual" && (
                        <span className="nx-pj-gmove">
                          <ToolButton icon={IconChevronUp} size={12} label={`Move ${b.task.title} up`} why={i === 0 ? "It is first" : null} onClick={() => moveTask(g.ids, id, -1)} />
                          <ToolButton icon={IconChevronDown} size={12} label={`Move ${b.task.title} down`} why={i === g.ids.length - 1 ? "It is last" : null} onClick={() => moveTask(g.ids, id, 1)} />
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          <div className="nx-pj-gplot" style={{ width, minHeight: HEAD_H + height }}>
            <div className="nx-pj-gtimehead" style={{ height: HEAD_H, width }}>
              {monthStarts.map((m) => <span key={m.x} className="nx-pj-gmonth nx-b6" style={{ left: m.x + 4 }}>{m.label}</span>)}
              {ticks.map((t) => <span key={t.x} className={cx("nx-pj-gtick nx-num", t.weekend && "nx-q")} style={{ left: t.x, width: dayPx >= 18 ? dayPx : 28 }}>{t.label}</span>)}
            </div>
            <div className="nx-pj-gbody" style={{ top: HEAD_H, height }}>
              {groups.map((g) => <div key={g.subteam.id} className="nx-pj-gband" style={{ top: rowTop(g.head, groups), height: GROUP_H }} />)}
              {bars.map((b) => <div key={b.task.id} className="nx-pj-grow" style={{ top: rowTop(b.row, groups), height: rowPx }} />)}
              {weekends.map((i) => <i key={i} className="nx-pj-gweekend" style={{ left: i * dayPx, width: dayPx }} />)}
              {todayX >= 0 && todayX <= width && <div className="nx-pj-gtoday" style={{ left: todayX }}><span>Today</span></div>}
              {msLanes.map(({ m, lane }) => {
                const x = (dayNumber(m.target_date) - first) * dayPx;
                const n = dayNumber(m.target_date) - dayNumber(work.today);
                return (
                  <div key={m.id} className="nx-pj-gms" style={{ left: x }}>
                    <button type="button" className="nx-pj-gmschip" style={{ top: 4 + lane * 34 }} data-tip={`${MILESTONE_WORD[m.type]}, ${shortDay(m.target_date)}`} onClick={() => { useUi.getState().showThing({ kind: "milestone", id: m.id }); setPrefs({ details: true }); }}>
                      <b className="nx-b6">{m.name}</b><span className="nx-q">{MILESTONE_WORD[m.type]}, {n === 0 ? "today" : n > 0 ? `${n}d out` : `${-n}d ago`}</span>
                    </button>
                  </div>
                );
              })}
              {bars.map((b) => {
                const r = rect(b);
                const crit = critical.has(b.task.id);
                const faded = dim && !crit;
                const marker = tones(b.task, bgProperty, outlineProperty);
                const w = r.r - r.l;
                const fits = b.task.title.length * font * 0.56 + 20 < w;
                const sel = selection.ids.has(b.task.id);
                return (
                  <button
                    key={b.task.id}
                    type="button"
                    tabIndex={-1}
                    data-id={b.task.id}
                    data-t="gantt-bar"
                    className={cx("nx-pj-gbar", sel && "nx-sel", faded && "nx-pj-gfaded", b.ext && "nx-pj-gext")}
                    style={{ left: r.l, width: w, top: r.t, height: r.b - r.t, fontSize: font, ...toneStyle(marker) } as React.CSSProperties}
                    aria-label={`${b.task.title}, ${shortDay(b.task.start_date!)} to ${shortDay(b.task.due_date!)}${crit ? ", critical path" : ""}${b.ext ? ", another subteam" : ""}`}
                    aria-current={sel ? "true" : undefined}
                    onClick={(e) => { box.current?.focus({ preventScroll: true }); select(click(selection, order, b.task.id, { shift: e.shiftKey, mod: OS === "mac" ? e.metaKey : e.ctrlKey })); }}
                    onDoubleClick={() => onOpenTask(b.task)}
                    onContextMenu={(e) => { e.preventDefault(); select(handSelection(b.task.id)); openMenu(e.currentTarget, taskMenu([b.task], { open: onOpenTask }), { label: "Task" }); }}
                  >
                    {fits ? <span className="nx-pj-gbarin"><span className="nx-cut">{b.task.title}</span></span> : null}
                    {crit && <i className="nx-pj-critdot nx-pj-gcrit" aria-hidden />}
                    {b.ext && <Icon as={IconArrowUpRight} size={11} className="nx-pj-gextmark" />}
                  </button>
                );
              })}
              {bars.filter((b) => b.task.title.length * font * 0.56 + 20 >= rect(b).r - rect(b).l).map((b) => {
                const r = rect(b);
                return <span key={`l${b.task.id}`} className={cx("nx-pj-glabelout nx-cut", dim && !critical.has(b.task.id) && "nx-pj-gfaded")} style={{ left: r.r + 6, top: r.t, height: r.b - r.t, lineHeight: `${r.b - r.t}px`, fontSize: font }}>{b.task.title}</span>;
              })}
              {showDependencies && (
                <svg className="nx-pj-gdeps" width={width} height={height} aria-hidden>
                  <defs><marker id="nx-pj-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="currentColor" /></marker></defs>
                  {deps.map((d) => {
                    const p = byBar.get(d.predecessor_id);
                    const s = byBar.get(d.successor_id);
                    if (!p || !s) return null;
                    const P = rect(p);
                    const S = rect(s);
                    let path: string;
                    if (p.row === s.row) path = `M ${P.r} ${P.cy} L ${S.l} ${S.cy}`;
                    else {
                      const down = S.cy >= P.cy;
                      const exitY = down ? P.b : P.t;
                      const enterY = down ? S.t : S.b;
                      const chan = down ? S.t - 5 : S.b + 5;
                      const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
                      const ex = S.l >= P.l ? clamp(P.r - 4, P.l + 2, P.r - 2) : clamp(P.l + 4, P.l + 2, P.r - 2);
                      const nx = P.r <= S.r ? clamp(S.l + 4, S.l + 2, S.r - 2) : clamp(S.r - 4, S.l + 2, S.r - 2);
                      path = `M ${ex} ${exitY} L ${ex} ${chan} L ${nx} ${chan} L ${nx} ${enterY}`;
                    }
                    return <path key={`${d.predecessor_id}-${d.successor_id}`} d={path} fill="none" stroke="currentColor" strokeWidth={1} markerEnd="url(#nx-pj-arrow)" opacity={0.55} />;
                  })}
                </svg>
              )}
            </div>
          </div>
        </div>
      </div>
      </div>
    </div>
  );
});

function invalid(tasks: TaskRow[]): string {
  if (!tasks.length) return "";
  const named = tasks.slice(0, 3).map((t) => `${t.title}: ${[t.start_date, t.due_date].filter((d) => d && !isPlausibleIsoDate(d)).join(", ")}`).join("; ");
  return `${tasks.length} left out for a date that cannot be right (${named}${tasks.length > 3 ? `; and ${tasks.length - 3} more` : ""}). `;
}
