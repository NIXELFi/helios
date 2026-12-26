import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import { IconChevronDown, IconChevronLeft, IconChevronRight, IconFlag, IconFocusCentered, IconMinus, IconPlus } from "@tabler/icons-react";
import type { Milestone, Subteam, TaskRow } from "@helios/pm-ui";
import { usePmStore } from "@pm/lib/pmStore";
import { dayIso, dayNumber, isViolated } from "@pm/lib/taskGraph";
import { SubteamGlyph, ToolButton, buildOffsets, click, contextClick, cx, OS, openContextMenu, scrollTo, subteamColor, useSize, useViewport, Icon } from "../parts/kitx";
import { addWaiting, getRights, ghostsFor, setDates } from "../actions";
import type { Work } from "../data";
import { goodDate, isLate, ownerIds, type TaskGroup } from "../model/tasks";
import { SCALES, barFor, monday, pack, routeEdge, spanOf, stepScale, ticks, weekends, type Axis, type Bar, type Route, type RowBox } from "../model/timeline";
import { whyNotEdit } from "../model/rules";
import { flushNudge, holdNudge, useUi, type Trial } from "../state";
import { shortDay, spanText } from "../text";
import { Due, FailedMark, Owner, RingButton } from "../parts/bits";
import { listKey } from "../parts/keys";
import { taskMenu } from "../parts/menu";
import { TeamGlyph } from "../parts/TeamGlyph";

const ROW = 28;
const HEAD = 28;
const GAP = 12;
const PAD = 4;

type Line =
  | { kind: "head"; g: TaskGroup; h: number; shut: boolean }
  | { kind: "task"; id: string; g: TaskGroup; h: number }
  | { kind: "team"; id: string; team: Subteam; g: TaskGroup; tasks: TaskRow[]; h: number };

export interface TimelineHandle {
  reveal: (id: string) => void;
  focus: () => void;
}

export interface TimelineProps {
  work: Work;
  groups: readonly TaskGroup[];
  /** Rows are subteams, packed (the whole car, unfiltered). */
  teams: boolean;
  onOpenTask: (t: TaskRow) => void;
  onOpenTeam: (subteamId: string) => void;
  onGoTo: (t: TaskRow) => void;
  onMilestone: (m: Milestone) => void;
  tableWidth: number;
}

/** The work at the left, its time at the right. Bars are exactly their dates; dragging moves only what was dragged. */
export const Timeline = memo(forwardRef<TimelineHandle, TimelineProps>(function Timeline({ work, groups, teams, onOpenTask, onOpenTeam, onGoTo, onMilestone, tableWidth }, ref) {
  const { today, byId } = work;
  const selection = useUi((s) => s.selection);
  const select = useUi((s) => s.select);
  const prefs = useUi((s) => s.prefs);
  const setPrefs = useUi((s) => s.setPrefs);
  const pan = useUi((s) => s.pan);
  const setPan = useUi((s) => s.setPan);
  const trial = useUi((s) => s.trial);
  const setTrial = useUi((s) => s.setTrial);
  const failed = usePmStore((s) => s.failedWrites);
  const deps = usePmStore((s) => s.dependencies);
  const milestones = usePmStore((s) => s.milestones);
  const keep = useUi((s) => s.keepDone);

  const [wrap, size] = useSize<HTMLDivElement>();
  const scroller = useRef<HTMLDivElement>(null);
  const [hasFocus, setFocus] = useState(false);
  const day = prefs.dayPx;

  /* ---------- lines ---------- */
  const lines = useMemo<Line[]>(() => {
    const out: Line[] = [];
    for (const g of groups) {
      const shut = !!prefs.shut[g.id];
      if (g.title) out.push({ kind: "head", g, h: HEAD + (out.length ? GAP : 0), shut });
      if (shut && g.title) continue;
      if (teams) {
        const by = new Map<string, { team: Subteam; tasks: TaskRow[] }>();
        for (const t of g.tasks) {
          const e = by.get(t.subteam_id) ?? { team: t.subteam, tasks: [] };
          e.tasks.push(t);
          by.set(t.subteam_id, e);
        }
        for (const { team, tasks } of [...by.values()].sort((a, b) => (a.team?.name ?? "").localeCompare(b.team?.name ?? ""))) out.push({ kind: "team", id: `team:${g.id}:${team.id}`, team, g, tasks, h: ROW });
      } else for (const t of g.tasks) out.push({ kind: "task", id: t.id, g, h: ROW });
    }
    return out;
  }, [groups, prefs.shut, teams]);
  const offsets = useMemo(() => buildOffsets(lines.map((l) => l.h), PAD, 40), [lines]);
  const { range, width: bodyW } = useViewport(scroller, offsets);
  const { order, labels, lineOf } = useMemo(() => {
    const order: string[] = [];
    const labels: string[] = [];
    const lineOf = new Map<string, number>();
    lines.forEach((l, i) => {
      if (l.kind === "head") return;
      order.push(l.id);
      labels.push(l.kind === "team" ? l.team.name : (byId.get(l.id)?.title ?? ""));
      lineOf.set(l.id, i);
    });
    return { order, labels, lineOf };
  }, [lines, byId]);

  /* ---------- axis ---------- */
  const plotW = Math.max(120, (bodyW || size.w) - tableWidth);
  const rest = useMemo(() => {
    const t = dayNumber(today);
    if (day * 7 >= 40) return monday(t) - 7;
    // The season: what is ahead, with a little of what was.
    return t - Math.min(28, Math.floor(plotW / day / 8));
  }, [today, day, plotW]);
  const axis = useMemo<Axis>(() => ({ t0: rest + pan, day, width: plotW }), [rest, pan, day, plotW]);
  const marks = useMemo(() => ticks(axis, shortDay), [axis]);
  const ends = useMemo(() => weekends(axis), [axis]);
  const todayX = (dayNumber(today) - axis.t0) * day;

  const panTo = useCallback((n: number) => setPan(Math.max(-900, Math.min(1200, n))), [setPan]);
  const zoom = useCallback(
    (next: number, atX: number) => {
      const now = useUi.getState();
      if (next === now.prefs.dayPx) return;
      const a = axisRef.current;
      const under = a.t0 + atX / a.day;
      setPrefs({ dayPx: next });
      const t = dayNumber(today);
      const base = next * 7 >= 40 ? monday(t) - 7 : t - Math.min(28, Math.floor(a.width / next / 8));
      panTo(under - atX / next - base);
    },
    [panTo, setPrefs, today],
  );
  const axisRef = useRef(axis);
  axisRef.current = axis;

  const reveal = useCallback(
    (id: string) => {
      const el = scroller.current;
      const i = lineOf.get(id);
      if (!el || i === undefined) return;
      const y = scrollTo(offsets, i, el.scrollTop, el.clientHeight || 600, HEAD);
      if (y !== null) el.scrollTop = y;
    },
    [lineOf, offsets],
  );
  const focus = useCallback(() => scroller.current?.focus({ preventScroll: true }), []);
  useImperativeHandle(ref, () => ({ reveal, focus }), [reveal, focus]);

  // The wheel: sideways pans, with Ctrl or Cmd it zooms. Not passive, or the web view zooms the page.
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    let acc = 0;
    const onWheel = (e: WheelEvent) => {
      const r = el.getBoundingClientRect();
      const x = e.clientX - r.left - tableWidth;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        acc += e.deltaY;
        if (Math.abs(acc) < 30) return;
        const dir = acc < 0 ? 1 : -1;
        acc = 0;
        zoom(stepScale(axisRef.current.day, dir), Math.max(0, x));
        return;
      }
      const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
      if (!dx || (Math.abs(dx) < Math.abs(e.deltaY) && !e.shiftKey)) return;
      e.preventDefault();
      panTo(useUi.getState().pan + dx / axisRef.current.day);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [panTo, zoom, tableWidth, wrap]);

  /* ---------- drag ---------- */
  const [link, setLink] = useState<{ from: string; x: number; y: number; over: string | null } | null>(null);
  const dragging = useRef<(() => void) | null>(null);
  useEffect(() => () => dragging.current?.(), []);

  const startBar = (e: RPointerEvent, t: TaskRow, mode: "move" | "start" | "due" | "link") => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const mods = { shift: e.shiftKey, mod: OS === "mac" ? e.metaKey : e.ctrlKey };
    if (!mods.mod && !mods.shift) select(click(useUi.getState().selection, order, t.id, {}));
    else return select(click(useUi.getState().selection, order, t.id, mods));
    focus();
    if (whyNotEdit(getRights())) return;
    // Moved with the keys a moment ago: that is saved before this begins.
    flushNudge();
    t = usePmStore.getState().tasks.find((x) => x.id === t.id) ?? t;
    const span = spanOf(t);
    if (!span) return;
    e.preventDefault();
    const x0 = e.clientX;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    let moved = false;
    let last = 0;
    const s0 = t.start_date && goodDate(t.start_date) ? dayNumber(t.start_date) : null;
    const d0 = t.due_date && goodDate(t.due_date) ? dayNumber(t.due_date) : null;
    const trialAt = (n: number): Trial => {
      let s = s0;
      let d = d0;
      if (mode === "move") {
        if (s !== null) s += n;
        if (d !== null) d += n;
      } else if (mode === "start" && s !== null) s = Math.min(s + n, d ?? s + n);
      else if (mode === "due") {
        if (d !== null) d = Math.max(d + n, s ?? d + n);
        else if (s !== null) d = Math.max(s, s + n);
      }
      const start = s === null ? t.start_date : dayIso(s);
      const due = d === null ? t.due_date : dayIso(d);
      return { id: t.id, start, due, ghosts: due && due !== t.due_date ? ghostsFor(t.id, due) : [], live: true };
    };
    const onMove = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - x0) < 3 && Math.abs(ev.clientY - e.clientY) < 3) return;
      moved = true;
      if (mode === "link") {
        const r = scroller.current!.getBoundingClientRect();
        const target = (document.elementFromPoint(ev.clientX, ev.clientY) as Element | null)?.closest<HTMLElement>("[data-id]")?.dataset.id ?? null;
        setLink({ from: t.id, x: ev.clientX - r.left - tableWidth, y: ev.clientY - r.top + scroller.current!.scrollTop, over: target && target !== t.id && byId.has(target) ? target : null });
        return;
      }
      const n = Math.round((ev.clientX - x0) / day);
      if (n === last && useUi.getState().trial?.id === t.id) return;
      last = n;
      setTrial(trialAt(n));
    };
    const stop = (commit: boolean) => {
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKey, true);
      dragging.current = null;
      if (mode === "link") {
        setLink((l) => {
          if (commit && l?.over) setTimeout(() => addWaiting(t.id, l.over!), 0);
          return null;
        });
        return;
      }
      const tr = useUi.getState().trial;
      const here = usePmStore.getState().tasks.some((x) => x.id === t.id);
      if (commit && moved && tr?.id === t.id && here) setDates(t, tr.start, tr.due);
      else if (tr?.live) setTrial(null);
    };
    const onUp = () => stop(true);
    const onCancel = () => stop(false);
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      stop(false);
    };
    dragging.current = onCancel;
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey, true);
  };

  // Option Shift arrows move the end a day, with Cmd or Ctrl the whole bar. Saved when the keys rest.
  const nudge = (days: number, whole: boolean) => {
    const id = selection.lead;
    const t = id && selection.hand ? byId.get(id) : null;
    if (!t || whyNotEdit(getRights())) return;
    // Another task's is sent before this one begins. Pressed again while the question is open, it goes on from there.
    if (useUi.getState().trial?.id !== t.id) flushNudge();
    const now = useUi.getState().trial;
    const open = now?.id === t.id && now.base ? now : null;
    const base = open?.base ?? usePmStore.getState().tasks.find((x) => x.id === t.id) ?? t;
    const from = open ?? { start: base.start_date, due: base.due_date };
    const shift = (d: string | null) => (d && goodDate(d) ? dayIso(dayNumber(d) + days) : d);
    let start = whole ? shift(from.start) : from.start;
    const due = shift(from.due);
    if (start && due && due < start) start = due;
    setTrial({ id: t.id, start, due, ghosts: ghostsFor(t.id, due), live: true, base });
    holdNudge(t.id, () => setDates(base, start, due));
  };
  useEffect(() => flushNudge, []);

  const startPan = (e: RPointerEvent) => {
    if (e.button !== 0 || (e.target as Element).closest("[data-bar],button")) return;
    const r = wrap.current!.getBoundingClientRect();
    if (e.clientX - r.left < tableWidth) return;
    const x0 = e.clientX;
    const p0 = useUi.getState().pan;
    const el = scroller.current!;
    let moved = false;
    const mv = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - x0) < 4) return;
      moved = true;
      el.classList.add("nx-pj-panning");
      panTo(p0 - (ev.clientX - x0) / axisRef.current.day);
    };
    const up = () => {
      el.classList.remove("nx-pj-panning");
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  /* ---------- events on the rows ---------- */
  const rowId = (e: { target: EventTarget }) => (e.target as Element).closest?.<HTMLElement>("[data-id]")?.dataset.id ?? null;
  const tasksOf = (ids: ReadonlySet<string>): TaskRow[] => order.filter((id) => ids.has(id)).map((id) => byId.get(id)).filter((t): t is TaskRow => !!t);
  const menuFor = (ids: ReadonlySet<string>) => {
    const list = tasksOf(ids);
    if (list.length) return taskMenu(list, { open: onOpenTask, goTo: work.scope.kind === "car" || work.scope.kind === "late" ? onGoTo : undefined });
    const id = [...ids][0];
    return id?.startsWith("team:") ? [{ label: "Open", run: () => onOpenTeam(id.split(":").pop()!) }] : [];
  };
  const open = (id: string) => {
    if (id.startsWith("team:")) return onOpenTeam(id.split(":").pop()!);
    const t = byId.get(id);
    if (t) onOpenTask(t);
  };
  const onKeyDown = (e: RKeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.altKey && e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault();
      e.stopPropagation();
      nudge(e.key === "ArrowLeft" ? -1 : 1, OS === "mac" ? e.metaKey : e.ctrlKey);
      return;
    }
    if (!e.altKey && !e.metaKey && !e.ctrlKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault();
      e.stopPropagation();
      panTo(pan + (e.key === "ArrowLeft" ? -7 : 7));
      return;
    }
    if ((e.key === "+" || e.key === "=" || e.key === "-") && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      zoom(stepScale(day, e.key === "-" ? -1 : 1), Math.max(0, todayX));
      return;
    }
    listKey(e, { order, labels, selection, select, reveal, onEnter: open, menu: menuFor, page: Math.max(4, Math.floor((scroller.current?.clientHeight ?? 400) / ROW) - 2) });
  };

  /* ---------- what is drawn ---------- */
  const visible = lines.slice(range[0], range[1]);
  const effective = useCallback((t: TaskRow): Pick<TaskRow, "start_date" | "due_date"> => (trial?.id === t.id ? { start_date: trial.start, due_date: trial.due } : t), [trial]);

  const edges = useMemo(() => {
    if (teams) return [];
    const out: { key: string; route: Route; hot: boolean; bad: boolean }[] = [];
    const box = (id: string): (RowBox & { i: number }) | null => {
      const i = lineOf.get(id);
      const t = byId.get(id);
      if (i === undefined || !t) return null;
      const s = spanOf(effective(t));
      return s ? { i, y: offsets.tops[i]!, h: ROW, bar: barFor(s, axis) } : null;
    };
    const first = range[0];
    const lastLine = range[1];
    for (const d of deps) {
      const a = box(d.predecessor_id);
      const b = box(d.successor_id);
      if (!a || !b) continue;
      if (Math.max(a.i, b.i) < first || Math.min(a.i, b.i) > lastLine) continue;
      if ((a.bar.off && b.bar.off) || a.bar.x + a.bar.w < -60) continue;
      const pa = byId.get(d.predecessor_id)!;
      const pb = byId.get(d.successor_id)!;
      if (pa.status === "done" && pb.status === "done") continue;
      const blockers: Bar[] = [];
      for (let k = Math.min(a.i, b.i) + 1; k < Math.max(a.i, b.i); k++) {
        const l = lines[k]!;
        if (l.kind !== "task") continue;
        const t = byId.get(l.id);
        const s = t && spanOf(effective(t));
        if (s) blockers.push(barFor(s, axis));
      }
      const hot = selection.ids.has(d.predecessor_id) || selection.ids.has(d.successor_id);
      const bad = pa.status !== "done" && isViolated(d, { id: pa.id, ...effective(pa) }, { id: pb.id, ...effective(pb) });
      out.push({ key: `${d.predecessor_id}>${d.successor_id}`, route: routeEdge(a, b, blockers, plotW), hot, bad });
    }
    return out.sort((x, y) => Number(x.hot) - Number(y.hot));
  }, [teams, deps, lineOf, byId, offsets, axis, effective, range, lines, selection.ids, plotW]);

  const height = Math.max(offsets.total, 0);
  const flags = useMemo(() => layoutFlags(milestones, axis, today), [milestones, axis, today]);
  const spanWords = `${shortDay(dayIso(Math.ceil(axis.t0)))} to ${shortDay(dayIso(Math.floor(axis.t0 + plotW / day)))}`;
  const bodyStyle = { "--pj-table": `${tableWidth}px` } as CSSProperties;

  return (
    <div ref={wrap} className={cx("nx-pj-tl", whyNotEdit(getRights()) && "nx-pj-look")} style={bodyStyle}>
      <div className="nx-pj-tlhead">
        <div className="nx-pj-tlleft">
          <div className="nx-pj-tlnav">
            <span className="nx-q nx-s12 nx-cut" aria-live="off">{spanWords}</span>
            <span className="nx-pj-tools">
              <ToolButton icon={IconChevronLeft} size={14} label="Earlier" keys="ArrowLeft" onClick={() => panTo(pan - Math.max(7, Math.round(plotW / day / 2)))} />
              <ToolButton icon={IconFocusCentered} size={14} label="Today" onClick={() => panTo(0)} />
              <ToolButton icon={IconChevronRight} size={14} label="Later" keys="ArrowRight" onClick={() => panTo(pan + Math.max(7, Math.round(plotW / day / 2)))} />
              <ToolButton icon={IconMinus} size={14} label="More weeks" keys="-" why={day <= SCALES[0] ? "The whole season is shown" : null} onClick={() => zoom(stepScale(day, -1), plotW / 3)} />
              <ToolButton icon={IconPlus} size={14} label="Fewer weeks" keys="+" why={day >= SCALES[SCALES.length - 1]! ? "Two weeks are shown" : null} onClick={() => zoom(stepScale(day, 1), Math.max(0, Math.min(plotW, todayX)))} />
            </span>
          </div>
          <div className="nx-pj-tlcols nx-s11 nx-q">
            <span className="nx-pj-ctask">{teams ? "Subteam" : "Task"}</span>
            <span className="nx-pj-cdue">{teams ? "Open" : "Due"}</span>
          </div>
        </div>
        <div className="nx-pj-tlright">
          <div className="nx-pj-lane nx-pj-flags">
            {flags.map((f) => (
              <button key={f.m.id} type="button" aria-label={`${f.m.name}, ${shortDay(f.m.target_date)}`} className={cx("nx-pj-flag", f.past && "nx-q", f.flip && "nx-pj-flip")} style={f.flip ? { right: plotW - f.x } : { left: f.x, maxWidth: f.max }} data-tip={f.words && !f.max ? undefined : `${f.m.name}, ${shortDay(f.m.target_date)}`} onClick={() => onMilestone(f.m)}>
                <Icon as={IconFlag} size={13} />
                {f.words && <span className="nx-s12 nx-cut">{f.m.name}</span>}
              </button>
            ))}
            {trial?.live && trial.ghosts.length > 0 && <PastLabel trial={trial} axis={axis} milestones={milestones} today={today} />}
          </div>
          <div className="nx-pj-lane nx-pj-weeks">
            {marks.map((m) => (
              <span key={m.day} className={cx("nx-s11 nx-q nx-pj-week", !m.major && "nx-pj-minor")} style={{ left: m.x, opacity: Math.abs(m.x - todayX) < 50 ? 0 : undefined }}>{m.label}</span>
            ))}
            {todayX > -30 && todayX < plotW + 10 && <span className="nx-s11 nx-pj-todayword" style={{ left: Math.max(2, Math.min(plotW - 44, todayX - 2)) }}>Today</span>}
          </div>
        </div>
      </div>
      <div
        ref={scroller}
        role="grid"
        aria-label={teams ? "Subteams" : "Tasks by date"}
        aria-rowcount={order.length}
        aria-multiselectable
        aria-activedescendant={selection.lead && hasFocus ? `nx-pj-${selection.lead}` : undefined}
        tabIndex={0}
        data-pane
        data-t="timeline"
        className={cx("nx-pj-tlbody nx-scroll", hasFocus && "nx-haskeys")}
        onFocus={(e) => e.target === e.currentTarget && setFocus(true)}
        onBlur={(e) => e.target === e.currentTarget && setFocus(false)}
        onKeyDown={onKeyDown}
        onPointerDown={(e) => {
          if (e.button !== 0 || (e.target as Element).closest("button, [data-control]")) return;
          const id = rowId(e);
          if (!id) {
            if (!(e.target as Element).closest(".nx-pj-head")) select({ ...selection, ids: new Set(), anchor: null, hand: true });
            return startPan(e);
          }
          if ((e.target as Element).closest("[data-bar]")) return;
          const r = wrap.current!.getBoundingClientRect();
          if (e.clientX - r.left >= tableWidth) startPan(e);
          select(click(selection, order, id, { shift: e.shiftKey, mod: OS === "mac" ? e.metaKey : e.ctrlKey }));
        }}
        onDoubleClick={(e) => {
          if ((e.target as Element).closest("button, [data-control]")) return;
          const id = rowId(e);
          if (id) open(id);
        }}
        onContextMenu={(e) => {
          const id = rowId(e);
          if (!id) return;
          const s = contextClick(selection, id);
          select(s);
          openContextMenu(e, menuFor(s.ids));
        }}
      >
        <PinnedGroup lines={lines} offsets={offsets.tops} scroller={scroller} onToggle={(id) => toggleShut(id)} />
        <div className="nx-pj-space" style={{ height }}>
          <div className="nx-pj-under" aria-hidden>
            {ends.map((w) => <i key={w.x} className="nx-pj-wkend" style={{ left: w.x, width: w.w }} />)}
            {marks.filter((m) => m.major).map((m) => <i key={m.day} className="nx-pj-vline" style={{ left: m.x }} />)}
            {flags.map((f) => <i key={f.m.id} className={cx("nx-pj-mline", f.past && "nx-pj-pastline")} style={{ left: f.x }} />)}
            {todayX >= 0 && todayX <= plotW && <i className="nx-pj-today" style={{ left: todayX }} />}
          </div>
          {visible.map((l, k) => {
            const i = range[0] + k;
            const top = offsets.tops[i]!;
            if (l.kind === "head") return <GroupLine key={`h:${l.g.id}`} g={l.g} top={top + (l.h - HEAD)} shut={l.shut} teams={teams} onToggle={toggleShut} />;
            const sel = selection.ids.has(l.id);
            const rowCls = cx("nx-row nx-pj-row", sel && "nx-sel", sel && !selection.hand && "nx-cold", selection.lead === l.id && "nx-lead");
            if (l.kind === "team") return <TeamRow key={l.id} l={l} top={top} cls={rowCls} sel={sel} axis={axis} today={today} />;
            const t = byId.get(l.id);
            if (!t) return <GoneRow key={l.id} id={l.id} top={top} cls={rowCls} />;
            const tr = trial?.id === t.id ? trial : null;
            const ghost = trial?.ghosts.find((g) => g.id === t.id) ?? null;
            return (
              <TaskLine
                key={l.id}
                t={t}
                top={top}
                cls={rowCls}
                sel={sel}
                axis={axis}
                today={today}
                outside={work.scope.kind !== "subteam" || t.subteam_id !== work.scope.id}
                dim={l.g.outside.has(t.id)}
                trial={tr}
                ghost={ghost}
                failed={failed[t.id] ?? null}
                struck={t.status === "done" && keep.has(t.id)}
                linking={link ? (link.over === t.id ? "over" : "on") : null}
                onBar={startBar}
              />
            );
          })}
          <svg className="nx-pj-edges" width={plotW} height={height} aria-hidden>
            {edges.map((e) => (
              <g key={e.key} className={cx(e.hot && "nx-pj-hot", e.bad && "nx-pj-bad")}>
                <path d={e.route.d} />
                <path className="nx-pj-tip" d={e.route.tip.down ? `M${e.route.tip.x - 3.5} ${e.route.tip.y - 5}h7l-3.5 5z` : `M${e.route.tip.x - 3.5} ${e.route.tip.y + 5}h7l-3.5 -5z`} />
              </g>
            ))}
            {link && <LinkLine link={link} lineOf={lineOf} offsets={offsets.tops} byId={byId} axis={axis} />}
          </svg>
        </div>
      </div>
    </div>
  );

  function toggleShut(id: string) {
    const shut = { ...useUi.getState().prefs.shut };
    if (shut[id]) delete shut[id];
    else shut[id] = true;
    setPrefs({ shut });
  }
}));

/* ---------- rows ---------- */

function GroupLine({ g, top, shut, teams, onToggle }: { g: TaskGroup; top: number; shut: boolean; teams: boolean; onToggle: (id: string) => void }) {
  return (
    <div className="nx-pj-head" role="row" style={{ transform: `translateY(${top}px)` }}>
      <div role="gridcell" style={{ display: "contents" }}><GroupWords g={g} shut={shut} teams={teams} onToggle={onToggle} /></div>
    </div>
  );
}
function GroupWords({ g, shut, onToggle }: { g: TaskGroup; shut: boolean; teams: boolean; onToggle: (id: string) => void }) {
  return (
    <>
      <button type="button" className="nx-chev" aria-expanded={!shut} aria-label={shut ? `Show ${g.title}` : `Hide ${g.title}`} onClick={() => onToggle(g.id)}>
        <Icon as={IconChevronDown} size={12} stroke={2} />
      </button>
      <span className="nx-cut nx-b6">{g.title}</span>
      {g.sub && <span className="nx-q nx-pj-sub">{g.sub}</span>}
      <span className="nx-q nx-num nx-pj-gcount">{g.tasks.length.toLocaleString("en-US")}</span>
    </>
  );
}

/** The heading of the group at the top, kept over the table. */
function PinnedGroup({ lines, offsets, scroller, onToggle }: { lines: readonly Line[]; offsets: Float64Array; scroller: React.RefObject<HTMLDivElement>; onToggle: (id: string) => void }) {
  const [at, setAt] = useState(-1);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const heads: { i: number; y: number }[] = [];
    lines.forEach((l, i) => l.kind === "head" && heads.push({ i, y: offsets[i]! + (l.h - HEAD) }));
    const read = () => {
      let found = -1;
      for (const h of heads) {
        if (h.y >= el.scrollTop) break;
        found = h.i;
      }
      setAt(found);
    };
    read();
    el.addEventListener("scroll", read, { passive: true });
    return () => el.removeEventListener("scroll", read);
  }, [lines, offsets, scroller]);
  const l = at >= 0 ? lines[at] : undefined;
  if (!l || l.kind !== "head") return null;
  return (
    <div className="nx-pj-pin">
      <div className="nx-pj-head nx-pj-pinned"><GroupWords g={l.g} shut={l.shut} teams={false} onToggle={onToggle} /></div>
    </div>
  );
}

interface TaskLineProps {
  t: TaskRow;
  top: number;
  cls: string;
  sel: boolean;
  axis: Axis;
  today: string;
  outside: boolean;
  dim: boolean;
  trial: Trial | null;
  ghost: { start: string; due: string | null } | null;
  failed: string | null;
  struck: boolean;
  linking: "on" | "over" | null;
  onBar: (e: RPointerEvent, t: TaskRow, mode: "move" | "start" | "due" | "link") => void;
}

function TaskLine({ t, top, cls, sel, axis, today, outside, dim, trial, ghost, failed, struck, linking, onBar }: TaskLineProps) {
  const eff = trial ? { ...t, start_date: trial.start, due_date: trial.due } : t;
  return (
    <div
      id={`nx-pj-${t.id}`}
      role="row"
      aria-selected={sel}
      aria-label={describe(t, today)}
      data-id={t.id}
      data-t="task-row"
      className={cx(cls, dim && "nx-pj-dim", struck && "nx-pj-struck", linking === "over" && "nx-drop")}
      style={{ transform: `translateY(${top}px)`, height: ROW }}
    >
      <div className="nx-pj-cells" role="gridcell">
        <RingButton task={t} />
        {outside && t.subteam && <span className="nx-pj-glyph" data-tip={t.subteam.name}><TeamGlyph code={t.subteam.code} /></span>}
        <span className="nx-cut nx-pj-name" data-tip={t.title.length > 34 ? t.title : undefined}>{t.title}</span>
        {failed && <FailedMark text={failed} />}
        <span className="nx-pj-face"><Owner task={t} /></span>
        <span className="nx-pj-due"><Due task={trial ? (eff as TaskRow) : t} today={today} /></span>
      </div>
      <div className="nx-pj-plot">
        <TaskBar t={t} eff={eff} axis={axis} today={today} sel={sel} trial={trial} onBar={onBar} />
        {ghost && <GhostBar ghost={ghost} axis={axis} code={t.subteam?.code} />}
      </div>
    </div>
  );
}

function TaskBar({ t, eff, axis, today, sel, trial, onBar }: { t: TaskRow; eff: Pick<TaskRow, "start_date" | "due_date">; axis: Axis; today: string; sel: boolean; trial: Trial | null; onBar: TaskLineProps["onBar"] }) {
  const span = spanOf(eff);
  if (!span) return null;
  const b = barFor(span, axis);
  if (b.off === "right") return <span className="nx-pj-edgeword nx-pj-toright nx-q nx-s12">{shortDay(dayIso(span.start))}<Icon as={IconChevronRight} size={12} /></span>;
  const late = isLate({ status: t.status, due_date: eff.due_date }, today);
  const tail = late ? (dayNumber(today) - axis.t0) * axis.day - (b.x + b.w) : 0;
  if (b.off === "left" && !(late && tail + b.x + b.w > 24)) return <span className="nx-pj-edgeword nx-pj-toleft nx-q nx-s12"><Icon as={IconChevronLeft} size={12} />{shortDay(dayIso(span.due))}</span>;
  const nobody = ownerIds(t).length === 0;
  const kind = t.status === "done" ? "done" : t.status === "blocked" ? "blocked" : nobody && t.status === "not_started" ? "nobody" : t.status === "not_started" ? "todo" : "going";
  const style = { left: b.x, width: Math.max(b.w, 3), "--c": subteamColor(t.subteam?.code, "solid"), "--s": subteamColor(t.subteam?.code, "soft") } as CSSProperties;
  return (
    <>
      {late && tail > 2 && <span className="nx-pj-tail" style={{ left: Math.max(b.x + b.w + 1, 0), width: tail - 1 - Math.max(0, -(b.x + b.w)), color: "var(--nx-ink)" }} />}
      {b.off !== "left" && (
        <div
          data-bar=""
          data-t="timeline-bar"
          className={cx("nx-pj-bar", `nx-pj-${kind}`, sel && "nx-pj-onbar", trial && "nx-pj-trial", span.open && "nx-pj-openend", b.x < 0 && "nx-pj-clipl", b.x + b.w > axis.width && "nx-pj-clipr")}
          style={style}
          data-tip={trial?.live ? undefined : `${t.title}. ${spanText(eff.start_date, eff.due_date)}${nobody ? ". No owner" : ""}`}
          onPointerDown={(e) => onBar(e, t, "move")}
        >
          <i className="nx-pj-grip nx-pj-gl" onPointerDown={(e) => onBar(e, t, "start")} />
          <i className="nx-pj-grip nx-pj-gr" onPointerDown={(e) => onBar(e, t, "due")} />
          <i className="nx-pj-link" data-tip="Drag to the task that waits on this" onPointerDown={(e) => onBar(e, t, "link")} />
        </div>
      )}
      {trial?.live && <span className="nx-pj-datelabel nx-s12 nx-num" style={{ left: Math.max(4, Math.min(axis.width - 150, b.x + b.w + 8)) }}>{spanText(eff.start_date, eff.due_date)}</span>}
    </>
  );
}

function GhostBar({ ghost, axis, code }: { ghost: { start: string; due: string | null }; axis: Axis; code: string | undefined }) {
  const s = dayNumber(ghost.start);
  const b = barFor({ start: s, due: ghost.due ? dayNumber(ghost.due) : s, open: null }, axis);
  if (b.off) return null;
  return <span className="nx-pj-ghost" style={{ left: b.x, width: b.w, color: subteamColor(code, "solid") }} />;
}

/** Deleted by someone else while the list was under the hand. It leaves when the list settles. */
function GoneRow({ id, top, cls }: { id: string; top: number; cls: string }) {
  return (
    <div role="row" data-id={id} className={cx(cls, "nx-pj-struck nx-pj-gone")} style={{ transform: `translateY(${top}px)`, height: ROW }}>
      <div className="nx-pj-cells" role="gridcell"><span className="nx-q nx-cut nx-pj-name">Deleted by someone else</span></div>
      <div className="nx-pj-plot" />
    </div>
  );
}

function TeamRow({ l, top, cls, sel, axis, today }: { l: Extract<Line, { kind: "team" }>; top: number; cls: string; sel: boolean; axis: Axis; today: string }) {
  const { placed, left } = useMemo(() => {
    const dated = l.tasks.filter((t) => spanOf(t));
    const r = pack(dated, (t) => spanOf(t)!, 2);
    return { placed: r.placed, left: r.left.length + (l.tasks.length - dated.length) };
  }, [l.tasks]);
  const late = l.tasks.filter((t) => isLate(t, today)).length;
  const lastX = placed.reduce((m, p) => {
    const b = barFor(spanOf(p.item)!, axis);
    return Math.max(m, b.x + b.w);
  }, 0);
  // Words keep clear of the today line: on it they would lose their first letter.
  const todayAt = (dayNumber(today) - axis.t0) * axis.day;
  const clear = (x: number, words: string) => (todayAt > x - 6 && todayAt < x + words.length * 7 + 4 ? todayAt + 6 : x);
  return (
    <div id={`nx-pj-${l.id}`} role="row" aria-selected={sel} aria-label={`${l.team.name}, ${l.tasks.length} open`} data-id={l.id} className={cls} style={{ transform: `translateY(${top}px)`, height: ROW }}>
      <div className="nx-pj-cells" role="gridcell">
        <span className="nx-pj-teamglyph"><TeamGlyph code={l.team.code} /></span>
        <span className="nx-cut nx-pj-name">{l.team.name}</span>
        <span className="nx-pj-due nx-num">{l.tasks.length}</span>
      </div>
      <div className="nx-pj-plot">
        {placed.map(({ item, lane }) => {
          const s = spanOf(item)!;
          const b = barFor(s, axis);
          if (b.off) return null;
          const nobody = ownerIds(item).length === 0;
          const kind = item.status === "done" ? "done" : item.status === "blocked" ? "blocked" : nobody && item.status === "not_started" ? "nobody" : item.status === "not_started" ? "todo" : "going";
          return <span key={item.id} className={cx("nx-pj-bar nx-pj-mini", `nx-pj-${kind}`, b.x < 0 && "nx-pj-clipl")} style={{ left: b.x, width: Math.max(3, b.w - 1), top: lane === 0 ? 4 : 15, "--c": subteamColor(l.team.code, "solid"), "--s": subteamColor(l.team.code, "soft") } as CSSProperties} data-tip={`${item.title}. ${spanText(item.start_date, item.due_date)}`} />;
        })}
        {left > 0 && lastX < axis.width - 60 && lastX > -40 && <span className="nx-q nx-s12 nx-pj-more" style={{ left: clear(Math.max(6, lastX + 8), `${left} more`) }}>{left} more</span>}
        {late > 0 && l.g.id === "late" && lastX <= 0 && <span className="nx-q nx-s12 nx-pj-more" style={{ left: clear(4, `${late} late`) }}>{late} late</span>}
      </div>
    </div>
  );
}

function LinkLine({ link, lineOf, offsets, byId, axis }: { link: { from: string; x: number; y: number }; lineOf: ReadonlyMap<string, number>; offsets: Float64Array; byId: ReadonlyMap<string, TaskRow>; axis: Axis }) {
  const i = lineOf.get(link.from);
  const t = byId.get(link.from);
  const s = t && spanOf(t);
  if (i === undefined || !s) return null;
  const b = barFor(s, axis);
  return <path className="nx-pj-linkline" d={`M${b.x + b.w} ${offsets[i]! + ROW / 2}L${link.x} ${link.y}`} />;
}

/* ---------- milestones ---------- */

interface Flag { m: Milestone; x: number; past: boolean; words: boolean; flip: boolean; max?: number }

/** Names stand right of their flag, flip left when the next one is close, and become a tooltip when there is no room. */
function layoutFlags(milestones: readonly Milestone[], a: Axis, today: string): Flag[] {
  const w = (s: string) => s.length * 6.4 + 22;
  const list = milestones
    .filter((m) => goodDate(m.target_date))
    .map((m) => ({ m, x: (dayNumber(m.target_date) - a.t0) * a.day, past: m.target_date.slice(0, 10) < today }))
    .filter((f) => f.x >= -2 && f.x <= a.width)
    .sort((p, q) => p.x - q.x);
  const out: Flag[] = [];
  // What is ahead gets its words first; a past one keeps them only where nothing else needs the room.
  const ahead = list.filter((f) => !f.past);
  let busy = list.filter((f) => f.past).reduce((m, f) => Math.max(m, f.x + 16), 0);
  ahead.forEach((f, i) => {
    const need = w(f.m.name);
    const next = ahead[i + 1]?.x ?? a.width + 1;
    const room = Math.min(next - 4, a.width) - f.x;
    if (need <= room) {
      out.push({ ...f, words: true, flip: false });
      busy = f.x + need;
    } else if (f.x - need >= busy + 4) {
      out.push({ ...f, words: true, flip: true });
      busy = f.x + 12;
    } else if (room >= 72) {
      out.push({ ...f, words: true, flip: false, max: room - 4 });
      busy = f.x + room;
    } else {
      out.push({ ...f, words: false, flip: false });
      busy = f.x + 16;
    }
  });
  const edges = out.map((f) => (f.flip ? f.x - w(f.m.name) : f.x));
  list.filter((f) => f.past).forEach((f, i, past) => {
    const next = Math.min(past[i + 1]?.x ?? a.width, ...edges.filter((e) => e > f.x), a.width);
    const room = next - f.x - 6;
    out.push(room >= w(f.m.name) ? { ...f, words: true, flip: false } : room >= 72 ? { ...f, words: true, flip: false, max: room } : { ...f, words: false, flip: false });
  });
  return out;
}

/** While dragging: the first milestone the shifted work would pass, and by how much. */
function PastLabel({ trial, axis, milestones, today }: { trial: Trial; axis: Axis; milestones: readonly Milestone[]; today: string }) {
  const tasks = usePmStore((s) => s.tasks);
  const past = useMemo(() => {
    let worst: { m: Milestone; days: number } | null = null;
    for (const g of trial.ghosts) {
      const t = tasks.find((x) => x.id === g.id);
      if (!t?.due_date || !g.due) continue;
      const m = milestones.filter((x) => x.target_date.slice(0, 10) >= today && x.target_date.slice(0, 10) >= t.due_date!).sort((a, b) => a.target_date.localeCompare(b.target_date))[0];
      if (!m) continue;
      const days = dayNumber(g.due) - dayNumber(m.target_date);
      if (days > 0 && (!worst || days > worst.days)) worst = { m, days };
    }
    return worst;
  }, [trial.ghosts, tasks, milestones, today]);
  if (!past) return null;
  const x = (dayNumber(past.m.target_date) - axis.t0) * axis.day;
  return (
    <span className="nx-pj-pastword nx-s12 nx-b6" style={{ left: Math.max(4, Math.min(axis.width - 190, x - 60)) }}>
      {past.days === 1 ? "1 day" : `${past.days} days`} past {past.m.name}
    </span>
  );
}

function describe(t: TaskRow, today: string): string {
  const who = ownerIds(t).length ? (t.owner?.name ?? "owned") : "no owner";
  const late = isLate(t, today) ? ", late" : "";
  return `${t.title}, ${t.subteam?.name ?? ""}, ${who}, ${spanText(t.start_date, t.due_date)}${late}, ${t.status.replace("_", " ")}`;
}
