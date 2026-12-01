import { memo, useCallback, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as RKeyboardEvent } from "react";
import { IconArrowRight, IconBrandGoogle, IconChevronLeft, IconChevronRight, IconFlag, IconFocusCentered, IconRepeat } from "@tabler/icons-react";
import { CALENDAR_BODY_PROPS, CALENDAR_BORDER_PROPS, calendarMarkerColors, recallCalendarSettings, rememberCalendarSettings, type CalendarBorderProperty } from "@pm/lib/calendarSettings";
import { TASK_COLOR_PROPERTY_LABEL, type TaskColorProperty } from "@helios/pm-ui";
import type { CalendarEvent, Milestone, TaskRow } from "@helios/pm-ui";
import { usePmStore } from "@pm/lib/pmStore";
import { dayIso, dayNumber } from "@pm/lib/taskGraph";
import { useEffect } from "react";
import type { GcalEvent } from "@pm/lib/useGcalEvents";
import { Icon, OS, ToolButton, click, contextClick, cx, firstName, openContextMenu, openMenu, openPopover, subteamColor, useSize, type MenuItem } from "../../kit";
import { getRights, personName, setDates } from "../actions";
import { useScoped, type Work } from "../data";
import { goodDate, isLate, ownerIds } from "../model/tasks";
import { occurrences, sunday } from "../model/calendar";
import { CalendarChips } from "./CalendarChips";
import { toneStyle, tones } from "../parts/tint";
import { Bar, KeyButton, KeyGroup, KeyRow, Pick } from "../parts/Bar";
import { PropKey, fillWord, outlineWord } from "../parts/Key";
import type { TaskSort } from "@pm/lib/filters";
import { spanOf } from "../model/timeline";
import { whyNotCreate, whyNotEdit, whyNotEvent, whyNotMilestone } from "../model/rules";
import { useUi, type NewTaskDefaults } from "../state";
import { shortDay, spanText } from "../text";
import { plural } from "../../kit";
import { listKey } from "../parts/keys";
import { taskMenu } from "../parts/menu";

const DAY_SORT: Partial<Record<TaskSort["key"], string>> = { due_date: "By due", title: "By name", status: "By status", priority: "By priority", owner: "By owner", subsystem: "By subsystem" };
const HEAD = 30;
const LANE = 20;
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

type Mark = { key: string; kind: "event"; e: CalendarEvent } | { key: string; kind: "gcal"; g: GcalEvent };

interface Seg { t: TaskRow; a: number; b: number; lane: number; left: boolean; right: boolean }

/** A task is one span from its start to its due day. Drag a span to move it, an end to change that end. */
export const Calendar = memo(function Calendar({ work, tasks, gcal, defaults, onOpenTask, onGoTo }: { work: Work; tasks: readonly TaskRow[]; gcal: readonly GcalEvent[]; defaults: NewTaskDefaults; onOpenTask: (t: TaskRow) => void; onGoTo: (t: TaskRow) => void }) {
  const selection = useUi((s) => s.selection);
  const select = useUi((s) => s.select);
  const weeks = useUi((s) => s.weeks);
  const setWeeks = useUi((s) => s.setWeeks);
  const months = useUi((s) => s.months);
  const setMonths = useUi((s) => s.setMonths);
  const years = useUi((s) => s.years);
  const setYears = useUi((s) => s.setYears);
  const mode = useUi((s) => s.prefs.calendarMode);
  const showEvents = useUi((s) => s.prefs.events);
  const showMilestones = useUi((s) => s.prefs.milestones);
  const showGcal = useUi((s) => s.gcal);
  const setGcal = useUi((s) => s.setGcal);
  // Body and border colour per mode and scope, in the key Classic uses.
  const slug = work.subteam?.slug ?? null;
  const [colors, setColors] = useState(() => recallCalendarSettings(slug, work.subteam === null));
  useEffect(() => rememberCalendarSettings(slug, colors), [slug, colors]);
  const col = colors[mode];
  const setPrefs = useUi((s) => s.setPrefs);
  const trial = useUi((s) => s.trial);
  const setTrial = useUi((s) => s.setTrial);
  const events = usePmStore((s) => s.events);
  const milestones = usePmStore((s) => s.milestones);
  const { today, byId } = work;
  const [box, size] = useSize<HTMLDivElement>();
  const root = useRef<HTMLDivElement>(null);
  const [hasFocus, setFocus] = useState(false);
  const wide = work.scope.kind !== "subteam";

  const now = dayNumber(today);
  // Month is a true calendar month, as Classic draws it; week is one week; year is shown by Year below.
  const mStart = monthStart(now, months);
  const mDays = daysIn(mStart);
  const n = mode === "week" ? 1 : Math.ceil(((mStart - sunday(mStart)) + mDays) / 7);
  const first = mode === "week" ? sunday(now) + weeks * 7 : sunday(mStart);
  const last = first + n * 7 - 1;
  const inMonth = (d: number) => mode === "week" || (d >= mStart && d < mStart + mDays);
  const rowH = Math.max(84, (size.h || n * 120) / n);
  const maxLanes = Math.max(1, Math.floor((rowH - HEAD - 4) / LANE));

  const spans = useMemo(() => {
    const out: { t: TaskRow; s: number; d: number }[] = [];
    for (const raw of tasks) {
      const t = byId.get(raw.id) ?? raw;
      const eff = trial?.id === t.id ? { start_date: trial.start, due_date: trial.due } : t;
      const s = spanOf(eff);
      if (s) out.push({ t, s: s.start, d: s.due });
    }
    return out;
  }, [tasks, byId, trial]);
  const undated = useMemo(() => tasks.filter((t) => !spanOf(t)), [tasks]);
  // Days shows a chip on each start and due day; a task is undated only with neither. Spans needs both.
  const show = useUi((s) => s.prefs.calShow);
  const chips = mode !== "year" && show === "days";
  const noDate = useMemo(() => (chips ? tasks.filter((t) => !goodDate(t.start_date) && !goodDate(t.due_date)) : undated), [chips, tasks, undated]);
  const [sort, setSort] = useState<TaskSort>({ key: "due_date", dir: "asc" });
  const scoped = useScoped(work.scope, today);
  const external = useMemo(() => new Set([...scoped.relationById].filter(([, r]) => r !== "owned").map(([id]) => id)), [scoped]);

  const rows = useMemo(() => {
    // Not on screen: nothing to lay out, and nothing drawn twice.
    if (chips || mode === "year") return [];
    const scopeIds = work.scope.kind === "subteam" ? work.scope.id : null;
    return Array.from({ length: n }, (_, w) => {
      const a = first + w * 7;
      const b = a + 6;
      const marks: Mark[][] = Array.from({ length: 7 }, () => []);
      for (const e of showEvents ? events : []) {
        if (scopeIds && !e.all_subteams && !e.subteam_ids.includes(scopeIds)) continue;
        for (const d of occurrences(e, a, b)) marks[d - a]!.push({ key: `e:${e.id}`, kind: "event", e });
      }
      for (const g of showGcal ? gcal : []) {
        const s = dayNumber(local(g.startsAt));
        // An all day event of several days fills each of them; its end is the day after the last.
        const end = g.endsAt ? dayNumber(local(g.allDay ? new Date(g.endsAt.getTime() - 1) : g.endsAt)) : s;
        for (let d = Math.max(s, a); d <= Math.min(Math.max(s, end), b); d++) marks[d - a]!.push({ key: `g:${g.uid}:${s}`, kind: "gcal", g });
      }
      const flags: Milestone[][] = Array.from({ length: 7 }, () => []);
      for (const m of showMilestones ? milestones : []) {
        if (!goodDate(m.target_date)) continue;
        const d = dayNumber(m.target_date) - a;
        if (d >= 0 && d < 7) flags[d]!.push(m);
      }
      // Spans first, longest first, so a long bar keeps its line across weeks.
      const here = spans.filter((x) => x.d >= a && x.s <= b).sort((p, q) => Math.max(p.s, a) - Math.max(q.s, a) || q.d - q.s - (p.d - p.s) || p.t.title.localeCompare(q.t.title));
      const used: number[][] = [];
      const free = (lane: number, s: number, d: number) => {
        const l = (used[lane] ??= new Array<number>(7).fill(0));
        for (let k = s; k <= d; k++) if (l[k]) return false;
        return true;
      };
      const all = here.map((x) => {
        const s = Math.max(x.s, a) - a;
        const d = Math.min(x.d, b) - a;
        let lane = 0;
        while (lane < 60 && !free(lane, s, d)) lane++;
        const l = (used[lane] ??= new Array<number>(7).fill(0));
        for (let k = s; k <= d; k++) l[k] = 1;
        return { t: x.t, a: s, b: d, lane, left: x.s >= a, right: x.d <= b };
      });
      const put: { m: Mark; day: number; lane: number }[] = [];
      marks.forEach((list, day) => list.forEach((m) => {
        let lane = 0;
        while (lane < 60 && !free(lane, day, day)) lane++;
        (used[lane] ??= new Array<number>(7).fill(0))[day] = 1;
        put.push({ m, day, lane });
      }));
      // A day with more than fits keeps its last line to say how many more there are.
      const deep = Array.from({ length: 7 }, (_, k) => used.reduce((n, l, i) => (l[k] ? i + 1 : n), 0));
      const cap = (k: number) => (deep[k]! > maxLanes ? maxLanes - 1 : maxLanes);
      const over = new Array<number>(7).fill(0);
      const segs: Seg[] = [];
      for (const x of all) {
        let fits = true;
        for (let k = x.a; k <= x.b; k++) if (x.lane >= cap(k)) fits = false;
        if (fits) segs.push(x);
        else for (let k = x.a; k <= x.b; k++) over[k]! += 1;
      }
      const set = put.filter((p) => {
        if (p.lane < cap(p.day)) return true;
        over[p.day]! += 1;
        return false;
      });
      return { a, segs, marks, set, flags, over };
    });
  }, [n, first, spans, events, gcal, milestones, maxLanes, work.scope, showEvents, showGcal, showMilestones, chips, mode]);

  const order = useMemo(() => [...spans].sort((p, q) => p.s - q.s || p.d - q.d).filter((x) => x.d >= first && x.s <= last).map((x) => x.t.id).concat(undated.map((t) => t.id)), [spans, undated, first, last]);
  const labels = order.map((id) => byId.get(id)?.title ?? "");
  const tasksOf = (ids: ReadonlySet<string>) => order.filter((id) => ids.has(id)).map((id) => byId.get(id)).filter((t): t is TaskRow => !!t);

  const dayAt = (x: number, y: number): number | null => {
    const r = box.current?.getBoundingClientRect();
    if (!r || x < r.left || x >= r.right || y < r.top || y >= r.bottom) return null;
    const c = Math.floor(((x - r.left) / r.width) * 7);
    const w = Math.floor((y - r.top + box.current!.scrollTop) / rowH);
    return w >= 0 && w < n ? first + w * 7 + c : null;
  };

  const start = (e: React.PointerEvent, t: TaskRow, mode2: "move" | "start" | "due") => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const m = { shift: e.shiftKey, mod: OS === "mac" ? e.metaKey : e.ctrlKey };
    const from = dayAt(e.clientX, e.clientY);
    // A plain press picks when it is let go: picking opens the details, and the days move under the pointer.
    const still = m.shift || m.mod || !!whyNotEdit(getRights()) || from === null;
    if (still) select(click(selection, order, t.id, m));
    root.current?.focus({ preventScroll: true });
    if (still) return;
    const s0 = goodDate(t.start_date) ? dayNumber(t.start_date) : null;
    const d0 = goodDate(t.due_date) ? dayNumber(t.due_date) : null;
    let moved = false;
    const mv = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 5) return;
      const d = dayAt(ev.clientX, ev.clientY);
      if (d === null) return;
      moved = true;
      const by = d - from!;
      let s = s0;
      let du = d0;
      if (mode2 === "move") {
        if (s !== null) s += by;
        if (du !== null) du += by;
      } else if (mode2 === "start") s = Math.min(d, du ?? d);
      else du = Math.max(d, s ?? d);
      setTrial({ id: t.id, start: s === null ? t.start_date : dayIso(s), due: du === null ? t.due_date : dayIso(du), ghosts: [], live: true });
    };
    const end = (commit: boolean) => {
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      const tr = useUi.getState().trial;
      const cur = usePmStore.getState().tasks.find((x) => x.id === t.id);
      if (commit && moved && tr?.id === t.id && cur) setDates(cur, tr.start, tr.due);
      else if (tr?.id === t.id && tr.live) setTrial(null);
      if (commit && !moved) select(click(useUi.getState().selection, order, t.id, {}));
    };
    const up = () => end(true);
    const cancel = () => end(false);
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      end(false);
    };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
  };

  const newOn = useCallback((day: string): MenuItem[] => {
    const r = getRights();
    return [
      { label: "New task due this day...", why: whyNotCreate(r), run: () => useUi.getState().showSheet({ kind: "newTask", defaults: { ...defaults, due: day } }) },
      { label: "New task starting this day...", why: whyNotCreate(r), run: () => useUi.getState().showSheet({ kind: "newTask", defaults: { ...defaults, start: day } }) },
      { label: "New event...", why: whyNotEvent(r), run: () => useUi.getState().showThing({ kind: "newEvent", date: day }) },
      { label: "New milestone...", why: whyNotMilestone(r), run: () => useUi.getState().showThing({ kind: "newMilestone", date: day }) },
    ];
  }, [defaults]);

  /** Earlier or later by what the mode shows: a week, a month or a year. */
  const nav = useCallback((d: -1 | 1) => (mode === "week" ? setWeeks(weeks + d) : mode === "month" ? setMonths(months + d) : setYears(years + d)), [mode, weeks, months, years, setWeeks, setMonths, setYears]);
  const toToday = () => { setWeeks(0); setMonths(0); setYears(0); };
  const onKeyDown = (e: RKeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "PageDown" || e.key === "PageUp") {
      e.preventDefault();
      e.stopPropagation();
      return nav(e.key === "PageDown" ? 1 : -1);
    }
    listKey(e, {
      order, labels, selection, select,
      step: (k, id) => {
        const i = id ? order.indexOf(id) : -1;
        return order[Math.max(0, Math.min(order.length - 1, i + (k === "ArrowRight" || k === "ArrowDown" ? 1 : -1)))] ?? null;
      },
      reveal: (id) => {
        const x = spans.find((s) => s.t.id === id);
        if (x && (x.d < first || x.s > last)) {
          if (mode === "week") setWeeks(Math.floor((sunday(x.s) - sunday(now)) / 7));
          else if (mode === "month") setMonths(monthsBetween(now, x.s));
        }
      },
      onEnter: (id) => {
        const t = byId.get(id);
        if (t) onOpenTask(t);
      },
      menu: (ids) => taskMenu(tasksOf(ids), { open: onOpenTask, goTo: wide ? onGoTo : undefined }),
    });
  };

  return (
    <div className={cx("nx-pj-cal", whyNotEdit(getRights()) && "nx-pj-look", hasFocus && "nx-haskeys")}>
      <Bar
        label="Calendar"
        testId="calendar-bar"
        right={
          <KeyButton width={340}>
            {() => (
              <>
                <KeyGroup title="On a day">
                  <KeyRow swatch={<Icon as={IconArrowRight} size={12} />}>Starts that day</KeyRow>
                  <KeyRow swatch={<i className="nx-pj-dot nx-pj-duedot" />}>Due that day</KeyRow>
                  <KeyRow swatch={<Icon as={IconFlag} size={12} />}>Milestone</KeyRow>
                  <KeyRow swatch={<i className="nx-pj-edot" />}>Event</KeyRow>
                  <KeyRow swatch={<Icon as={IconRepeat} size={12} />}>Event that repeats</KeyRow>
                  <KeyRow swatch={<Icon as={IconBrandGoogle} size={12} />}>Google Calendar</KeyRow>
                </KeyGroup>
                <PropKey role="Fill" prop={col.body} as="fill" />
                <PropKey role="Outline" prop={col.border} as="edge" />
                <p className="nx-pj-keynote">A chip in italics belongs to another subteam. Drag a chip to another day to move that date; press a day to add to it.</p>
              </>
            )}
          </KeyButton>
        }
      >
        <span className="nx-pj-fbn">
          <b className="nx-pj-fbw" role="status">{mode === "year" ? String(Number(dayIso(now).slice(0, 4)) + years) : mode === "month" ? monthName(mStart) : spanText(dayIso(first), dayIso(last))}</b>
          <span className="nx-pj-fbt">
            <ToolButton icon={IconChevronLeft} size={14} label={mode === "week" ? "Earlier week" : mode === "month" ? "Earlier month" : "Earlier year"} onClick={() => nav(-1)} />
            <ToolButton icon={IconFocusCentered} size={14} label="Today" onClick={toToday} />
            <ToolButton icon={IconChevronRight} size={14} label={mode === "week" ? "Later week" : mode === "month" ? "Later month" : "Later year"} onClick={() => nav(1)} />
          </span>
        </span>
        <Pick
          name="Layers" testId="layers" on={!(showEvents && showGcal && showMilestones)}
          value={showEvents && showGcal && showMilestones ? "All layers" : [showEvents && "Events", showGcal && "Google", showMilestones && "Milestones"].filter(Boolean).join(", ") || "Tasks only"}
          items={() => [
            { head: "On the calendar, with the tasks" },
            { label: "Events", checked: showEvents, run: () => setPrefs({ events: !showEvents }) },
            { label: "Google Calendar", checked: showGcal, run: () => setGcal(!showGcal) },
            { label: "Milestones", checked: showMilestones, run: () => setPrefs({ milestones: !showMilestones }) },
          ]}
        />
        <Pick
          name="Milestones" testId="milestones-menu" value={`Milestones, ${milestones.length}`}
          items={() => [
            ...(milestones.length ? [...milestones].sort((x, y) => x.target_date.localeCompare(y.target_date)).map((m): MenuItem => ({ label: m.name, fact: shortDay(m.target_date), run: () => { useUi.getState().showThing({ kind: "milestone", id: m.id }); setPrefs({ details: true }); } })) : [{ label: "No milestones", why: "Nothing to show" } as MenuItem]),
            "-",
            { label: "New milestone...", why: whyNotMilestone(getRights()), run: () => { useUi.getState().showThing({ kind: "newMilestone", date: today }); setPrefs({ details: true }); } },
          ]}
        />
        <Pick name="Fill" testId="fill-by" value={fillWord(col.body)} items={() => CALENDAR_BODY_PROPS.map((p): MenuItem => ({ label: fillWord(p), checked: col.body === p, run: () => setColors((c) => ({ ...c, [mode]: { ...c[mode], body: p } })) }))} />
        <Pick name="Outline" testId="outline-by" value={outlineWord(col.border)} items={() => CALENDAR_BORDER_PROPS.map((p): MenuItem => ({ label: outlineWord(p), checked: col.border === p, run: () => setColors((c) => ({ ...c, [mode]: { ...c[mode], border: p } })) }))} />
        {mode !== "year" && (
          <Pick name="Tasks as" testId="show-as" on={show === "spans"} value={show === "days" ? "Start and due days" : "Spans"} items={() => [
            { label: "Start and due days", checked: show === "days", run: () => setPrefs({ calShow: "days" }) },
            { label: "Spans, start to due", checked: show === "spans", run: () => setPrefs({ calShow: "spans" }) },
          ]} />
        )}
        {chips && (
          <Pick name="Order in a day" testId="sort-by" on={sort.key !== "due_date" || sort.dir === "desc"} value={`${DAY_SORT[sort.key] ?? "By due"}${sort.dir === "desc" ? ", reversed" : ""}`} items={() => [
            ...(Object.keys(DAY_SORT) as TaskSort["key"][]).map((key): MenuItem => ({ label: DAY_SORT[key]!, checked: sort.key === key, run: () => setSort({ ...sort, key }) })),
            "-",
            { label: "Reverse the order", checked: sort.dir === "desc", run: () => setSort({ ...sort, dir: sort.dir === "asc" ? "desc" : "asc" }) },
          ]} />
        )}
      </Bar>
      {mode === "year" ? (
        <Year year={Number(dayIso(now).slice(0, 4)) + years} now={now} spans={spans} events={showEvents ? events : []} milestones={showMilestones ? milestones : []} gcal={showGcal ? gcal : []} onDay={(d) => { setMonths(monthsBetween(now, d)); setPrefs({ calendarMode: "month" }); }} />
      ) : null}
      {chips && <CalendarChips work={work} tasks={tasks} first={first} rows={n} mode={mode as "week" | "month"} inMonth={inMonth} colors={col} sort={sort} events={showEvents ? events : []} gcal={showGcal ? gcal : []} milestones={showMilestones ? milestones : []} external={external} newOn={newOn} onOpenTask={onOpenTask} />}
      <div
        ref={root}
        hidden={mode === "year" || chips}
        className="nx-pj-calgrid"
        role="grid"
        aria-label={`Calendar, ${spanText(dayIso(first), dayIso(last))}`}
        aria-activedescendant={hasFocus && selection.lead && spans.some((x) => x.t.id === selection.lead && x.d >= first && x.s <= last) ? `nx-pj-${selection.lead}` : undefined}
        tabIndex={0}
        data-pane
        onFocus={(e) => e.target === e.currentTarget && setFocus(true)}
        onBlur={(e) => e.target === e.currentTarget && setFocus(false)}
        onKeyDown={onKeyDown}
      >
      <div className="nx-pj-caldays nx-s11 nx-q" aria-hidden>{DAYS.map((d) => <span key={d}>{size.w < 700 ? d.slice(0, 3) : d}</span>)}</div>
      <div
        ref={box}
        className="nx-pj-calbody"
        onWheel={(e) => {
          if (Math.abs(e.deltaY) < 40 || e.ctrlKey) return;
          const el = e.currentTarget;
          if (wheelAt.current > performance.now() - 120 || el.scrollHeight > el.clientHeight + 2) return;
          wheelAt.current = performance.now();
          nav(Math.sign(e.deltaY) as -1 | 1);
        }}
      >
        {rows.map((r) => (
          <div key={r.a} className="nx-pj-week7" role="row" style={{ height: rowH }}>
            {Array.from({ length: 7 }, (_, k) => {
              const d = r.a + k;
              const iso = dayIso(d);
              const isToday = d === now;
              const dom = Number(iso.slice(8));
              return (
                <div
                  key={k}
                  role="gridcell"
                  className={cx("nx-pj-day", isToday && "nx-pj-istoday", (k === 0 || k === 6) && "nx-pj-wkday", !inMonth(d) && "nx-pj-outmonth")}
                  data-day={iso}
                  onContextMenu={(e) => !(e.target as Element).closest("[data-id], button") && openContextMenu(e, newOn(iso))}
                  onPointerDown={(e) => !(e.target as Element).closest("[data-id], button") && e.button === 0 && select({ ...selection, ids: new Set(), anchor: null, hand: true })}
                  onClick={(e) => { if (!(e.target as Element).closest("[data-id], button")) openMenu(e.currentTarget, newOn(iso), { label: shortDay(iso) }); }}
                >
                  <span className={cx("nx-pj-dom nx-num", isToday && "nx-b6")}>{isToday ? "Today" : dom === 1 || (d === first && k === 0) ? shortDay(iso) : dom}</span>
                  {r.flags[k]!.map((m) => (
                    <button key={m.id} type="button" className="nx-pj-calflag nx-s12" data-tip={`${m.name}, ${shortDay(m.target_date)}`} onClick={() => useUi.getState().showThing({ kind: "milestone", id: m.id })}>
                      <Icon as={IconFlag} size={12} /><span className="nx-cut nx-b5">{m.name}</span>
                    </button>
                  ))}
                  {r.set.filter((p) => p.day === k).map(({ m, lane }) => (
                    <button key={m.key} type="button" className="nx-pj-mark nx-s12" style={{ top: HEAD + lane * LANE }} data-tip={m.kind === "event" ? m.e.title : m.g.title} onClick={() => useUi.getState().showThing(m.kind === "event" ? { kind: "event", id: m.e.id } : { kind: "gcal", uid: m.g.uid })}>
                      {m.kind === "gcal" ? <Icon as={IconBrandGoogle} size={12} /> : m.e.recurrence !== "none" ? <Icon as={IconRepeat} size={12} /> : <i className="nx-pj-edot" />}
                      <span className="nx-cut">{m.kind === "event" ? m.e.title : m.g.title}</span>
                    </button>
                  ))}
                  {r.over[k]! > 0 && (
                    <button type="button" className="nx-pj-calmore nx-s12 nx-q" onClick={(e) => openPopover(e.currentTarget, (close) => <DayList day={iso} tasks={spans.filter((x) => x.s <= d && x.d >= d).map((x) => x.t)} marks={r.marks[k]!} onPick={(t) => { close(); select(click(selection, order, t.id, {})); }} />, { label: shortDay(iso), width: 280, align: "start" })}>
                      {r.over[k]} more
                    </button>
                  )}
                </div>
              );
            })}
            {r.segs.map((s) => {
              const t = s.t;
              const sel = selection.ids.has(t.id);
              const nobody = ownerIds(t).length === 0;
              const late = isLate(t, today);
              const kind = t.status === "done" ? "done" : t.status === "blocked" ? "blocked" : nobody && t.status === "not_started" ? "nobody" : t.status === "not_started" ? "todo" : "going";
              const who = t.owner?.name ?? null;
              const mk = tones(t, col.body, col.border);
              return (
                <div
                  key={t.id}
                  id={s.left || s.a === 0 ? `nx-pj-${t.id}` : undefined}
                  data-id={t.id}
                  data-t="task-row"
                  role="gridcell"
                  aria-selected={sel}
                  aria-colspan={s.b - s.a + 1}
                  aria-label={`${t.title}, ${spanText(t.start_date, t.due_date)}`}
                  className={cx("nx-pj-span nx-pj-resolved", `nx-pj-${kind}`, sel && "nx-pj-onbar", sel && !selection.hand && "nx-cold", !s.left && "nx-pj-clipl", !s.right && "nx-pj-clipr", trial?.id === t.id && "nx-pj-trial", late && "nx-pj-late")}
                  style={{ left: `calc(${(s.a / 7) * 100}% + ${s.left ? 3 : 0}px)`, width: `calc(${((s.b - s.a + 1) / 7) * 100}% - ${(s.left ? 3 : 0) + (s.right ? 4 : 0)}px)`, top: HEAD + s.lane * LANE, "--c": subteamColor(t.subteam?.code, "solid"), "--s": subteamColor(t.subteam?.code, "soft"), ...toneStyle(mk) } as CSSProperties}
                  data-tip={`${t.title}. ${spanText(t.start_date, t.due_date)}${who ? `, ${who}` : ", no owner"}`}
                  onPointerDown={(e) => start(e, t, "move")}
                  onDoubleClick={() => onOpenTask(t)}
                  onContextMenu={(e) => {
                    const c = contextClick(selection, t.id);
                    select(c);
                    openContextMenu(e, taskMenu(tasksOf(c.ids), { open: onOpenTask, goTo: wide ? onGoTo : undefined }));
                  }}
                >
                  {s.left && <i className="nx-pj-grip nx-pj-gl" onPointerDown={(e) => start(e, t, "start")} />}
                  <span className="nx-pj-spanin">
                    <span className="nx-cut nx-s12">{t.title}</span>
                    {who && s.b - s.a >= 1 && <span className="nx-s12 nx-pj-spanwho">{firstName(who)}</span>}
                  </span>
                  {s.right && <i className="nx-pj-grip nx-pj-gr" onPointerDown={(e) => start(e, t, "due")} />}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      </div>
      {noDate.length > 0 && (
        <div className="nx-pj-undated">
          <button type="button" className="nx-cmd" aria-haspopup="dialog" data-t="no-date" onClick={(e) => openPopover(e.currentTarget, (close) => (
            <div className="nx-pj-daylist nx-scroll">
              <h2 className="nx-b6">{plural(noDate.length, "task")} with no date</h2>
              {noDate.map((t) => <button key={t.id} type="button" className="nx-pj-dayrow" onClick={() => { close(); onOpenTask(t); }}><i className="nx-pj-swatch" style={{ background: subteamColor(t.subteam?.code, "solid") }} /><span className="nx-cut">{t.title}</span><span className="nx-q nx-s12 nx-pj-right">{t.owner?.name ?? "No owner"}</span></button>)}
            </div>
          ), { label: "Tasks with no date", width: 360, align: "start" })}>{noDate.length} with no date</button>
        </div>
      )}
    </div>
  );
});
const wheelAt = { current: 0 };


const local = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function DayList({ day, tasks, marks, onPick }: { day: string; tasks: readonly TaskRow[]; marks: readonly Mark[]; onPick: (t: TaskRow) => void }) {
  return (
    <div className="nx-pj-daylist">
      <h2 className="nx-b6">{shortDay(day)}</h2>
      {marks.map((m) => <div key={m.key} className="nx-pj-dayrow nx-q"><span className="nx-cut">{m.kind === "event" ? m.e.title : m.g.title}</span></div>)}
      {tasks.map((t) => (
        <button key={t.id} type="button" className="nx-pj-dayrow" onClick={() => onPick(t)}>
          <i className="nx-pj-swatch" style={{ background: subteamColor(t.subteam?.code, "solid") }} />
          <span className="nx-cut">{t.title}</span>
          <span className="nx-q nx-s12 nx-pj-right">{t.owner?.name ?? "No owner"}</span>
        </button>
      ))}
    </div>
  );
}

/* ---------- months and years ---------- */

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** The first day of the month `offset` months from the one `day` is in, as a day number. */
function monthStart(day: number, offset: number): number {
  const iso = dayIso(day);
  return dayNumber(dayIso(Math.round(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1 + offset, 1) / 86_400_000)));
}
function daysIn(start: number): number {
  const iso = dayIso(start);
  return new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)), 0)).getUTCDate();
}
const monthName = (start: number): string => `${MONTHS[Number(dayIso(start).slice(5, 7)) - 1]} ${dayIso(start).slice(0, 4)}`;
/** How many months `to` is from the month `from` is in. */
function monthsBetween(from: number, to: number): number {
  const a = dayIso(from);
  const b = dayIso(to);
  return (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));
}

/** The whole year at a glance: a small month each, a dot for each day with work due, a flag for a milestone. Press a day to open its month. */
function Year({ year, now, spans, events, milestones, gcal, onDay }: { year: number; now: number; spans: { t: TaskRow; s: number; d: number }[]; events: readonly CalendarEvent[]; milestones: readonly Milestone[]; gcal: readonly GcalEvent[]; onDay: (d: number) => void }) {
  const due = useMemo(() => {
    const m = new Map<number, number>();
    for (const x of spans) m.set(x.d, (m.get(x.d) ?? 0) + 1);
    return m;
  }, [spans]);
  const flags = useMemo(() => new Set(milestones.filter((m) => goodDate(m.target_date)).map((m) => dayNumber(m.target_date))), [milestones]);
  const first = dayNumber(`${year}-01-01`);
  const last = dayNumber(`${year}-12-31`);
  const evs = useMemo(() => {
    const set = new Set<number>();
    for (const e of events) for (const d of occurrences(e, first, last)) set.add(d);
    for (const g of gcal) set.add(dayNumber(local(g.startsAt)));
    return set;
  }, [events, gcal, first, last]);
  return (
    <div className="nx-pj-year nx-scroll" role="grid" aria-label={`Calendar, ${year}`}>
      {MONTHS.map((name, mi) => {
        const start = dayNumber(`${year}-${String(mi + 1).padStart(2, "0")}-01`);
        const count = daysIn(start);
        const lead = start - sunday(start);
        return (
          <section key={name} className="nx-pj-ymonth" aria-label={name}>
            <h3 className="nx-b6">{name}</h3>
            <div className="nx-pj-ygrid">
              {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => <span key={i} className="nx-q nx-s11 nx-pj-ydow" aria-hidden>{d}</span>)}
              {Array.from({ length: lead }, (_, i) => <span key={`l${i}`} />)}
              {Array.from({ length: count }, (_, i) => {
                const d = start + i;
                const n = due.get(d) ?? 0;
                return (
                  <button key={d} type="button" className={cx("nx-pj-yday nx-num", d === now && "nx-pj-ytoday")} aria-label={`${shortDay(dayIso(d))}${n ? `, ${n} due` : ""}${flags.has(d) ? ", milestone" : ""}`} data-tip={n ? `${n} due` : undefined} onClick={() => onDay(d)}>
                    {i + 1}
                    {(n > 0 || evs.has(d) || flags.has(d)) && <i className={cx("nx-pj-ydot", flags.has(d) && "nx-pj-yflag", n === 0 && !flags.has(d) && "nx-pj-yev")} style={n > 2 ? { width: 8, height: 8 } : undefined} />}
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
