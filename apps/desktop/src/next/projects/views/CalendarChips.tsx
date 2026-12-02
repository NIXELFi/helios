import { memo, useMemo, useRef, useState } from "react";
import { IconArrowRight, IconBrandGoogle, IconFlag, IconRepeat } from "@tabler/icons-react";
import type { CalendarEvent, Milestone, TaskRow } from "@helios/pm-ui";
import { applySort, type TaskSort } from "@pm/lib/filters";
import type { CalendarModeColors } from "@pm/lib/calendarSettings";
import { toneStyle, tones } from "../parts/tint";
import { dayIso, dayNumber } from "@pm/lib/taskGraph";
import type { GcalEvent } from "@pm/lib/useGcalEvents";
import { Icon, OS, click, contextClick, cx, handSelection, openContextMenu, openPopover, type MenuItem } from "../../kit";
import { getRights, setDates } from "../actions";
import type { Work } from "../data";
import { goodDate } from "../model/tasks";
import { occurrences, sunday } from "../model/calendar";
import { whyNotEdit } from "../model/rules";
import { useUi } from "../state";
import { shortDay } from "../text";
import { taskMenu } from "../parts/menu";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const local = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Which tasks show on which day, as Classic does: on the day each starts (an arrow) and on the day each is due (a dot). */
export function placeChips(tasks: readonly TaskRow[], sort: TaskSort): { starts: Map<string, TaskRow[]>; dues: Map<string, TaskRow[]> } {
  const starts = new Map<string, TaskRow[]>();
  const dues = new Map<string, TaskRow[]>();
  const put = (m: Map<string, TaskRow[]>, key: string | null, t: TaskRow) => {
    if (!key || !goodDate(key)) return;
    const k = key.slice(0, 10);
    const a = m.get(k);
    if (a) a.push(t);
    else m.set(k, [t]);
  };
  for (const t of tasks) {
    put(starts, t.start_date, t);
    put(dues, t.due_date, t);
  }
  for (const m of [starts, dues]) for (const [k, arr] of m) m.set(k, applySort(arr, sort));
  return { starts, dues };
}

/** Classic's drag rules for a chip: only the subteam's own tasks move; a start cannot pass its due day, a due day cannot go before its start. */
export function dropWhy(t: Pick<TaskRow, "start_date" | "due_date">, kind: "start" | "due", day: string, external: boolean): string | null {
  if (external) return "That task belongs to another subteam.";
  if (kind === "start" && t.due_date && day > t.due_date.slice(0, 10)) return "It cannot start after it is due.";
  if (kind === "due" && t.start_date && day < t.start_date.slice(0, 10)) return "It cannot be due before it starts.";
  return null;
}

interface Props {
  work: Work;
  tasks: readonly TaskRow[];
  first: number;
  rows: number;
  mode: "week" | "month";
  inMonth: (d: number) => boolean;
  colors: CalendarModeColors;
  sort: TaskSort;
  events: readonly CalendarEvent[];
  gcal: readonly GcalEvent[];
  milestones: readonly Milestone[];
  external: ReadonlySet<string>;
  newOn: (day: string) => MenuItem[];
  onOpenTask: (t: TaskRow) => void;
}

/** Classic's calendar: a chip for each start and each due day, cells that grow to hold them, the page scrolls. */
export const CalendarChips = memo(function CalendarChips(p: Props) {
  const { work, first, rows, mode, colors } = p;
  const selection = useUi((s) => s.selection);
  const select = useUi((s) => s.select);
  const [drag, setDrag] = useState<{ t: TaskRow; kind: "start" | "due"; x: number; y: number; over: string | null; why: string | null } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const now = dayNumber(work.today);
  const { starts, dues } = useMemo(() => placeChips(p.tasks, p.sort), [p.tasks, p.sort]);
  const evByDay = useMemo(() => {
    const m = new Map<number, CalendarEvent[]>();
    for (const e of p.events) for (const d of occurrences(e, first, first + rows * 7 - 1)) m.set(d, [...(m.get(d) ?? []), e]);
    return m;
  }, [p.events, first, rows]);
  const gByDay = useMemo(() => {
    const m = new Map<number, GcalEvent[]>();
    for (const g of p.gcal) {
      const s = dayNumber(local(g.startsAt));
      m.set(s, [...(m.get(s) ?? []), g]);
    }
    return m;
  }, [p.gcal]);
  const msByDay = useMemo(() => {
    const m = new Map<number, Milestone[]>();
    for (const x of p.milestones) if (goodDate(x.target_date)) m.set(dayNumber(x.target_date), [...(m.get(dayNumber(x.target_date)) ?? []), x]);
    return m;
  }, [p.milestones]);
  const order = useMemo(() => {
    const ids: string[] = [];
    for (let d = first; d < first + rows * 7; d++) for (const t of [...(starts.get(dayIso(d)) ?? []), ...(dues.get(dayIso(d)) ?? [])]) if (!ids.includes(t.id)) ids.push(t.id);
    return ids;
  }, [first, rows, starts, dues]);
  const tasksOf = (ids: ReadonlySet<string>) => order.filter((id) => ids.has(id)).map((id) => work.byId.get(id)).filter((t): t is TaskRow => !!t);

  const whyDrop = (t: TaskRow, kind: "start" | "due", day: string) => dropWhy(t, kind, day, p.external.has(t.id));
  const dayAt = (x: number, y: number) => (document.elementFromPoint(x, y) as Element | null)?.closest<HTMLElement>("[data-day]")?.dataset.day ?? null;
  const press = (e: React.PointerEvent, t: TaskRow, kind: "start" | "due") => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const m = { shift: e.shiftKey, mod: OS === "mac" ? e.metaKey : e.ctrlKey };
    // As on the Board: a plain press picks the chip when it is let go. Picking opens the details, and a
    // calendar that reflows under the pointer would take a trembling press for a drop on another day.
    const still = m.shift || m.mod || p.external.has(t.id) || !!whyNotEdit(getRights());
    if (still) select(click(selection, order, t.id, m));
    root.current?.focus({ preventScroll: true });
    if (still) return;
    let on = false;
    const mv = (ev: PointerEvent) => {
      if (!on && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) return;
      on = true;
      const day = dayAt(ev.clientX, ev.clientY);
      setDrag({ t, kind, x: ev.clientX, y: ev.clientY, over: day, why: day ? whyDrop(t, kind, day) : null });
    };
    const end = (commit: boolean, ev?: PointerEvent) => {
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      setDrag(null);
      if (!commit || !ev) return;
      if (!on) return select(click(useUi.getState().selection, order, t.id, {}));
      const day = dayAt(ev.clientX, ev.clientY);
      const cur = work.byId.get(t.id) ?? t;
      if (!day) return;
      const why = whyDrop(cur, kind, day);
      if (why) return useUi.getState().say({ text: why });
      if (kind === "start") setDates(cur, day, cur.due_date?.slice(0, 10) ?? null);
      else setDates(cur, cur.start_date?.slice(0, 10) ?? null, day);
    };
    const up = (ev: PointerEvent) => end(true, ev);
    const cancel = () => end(false);
    const key = (ev: KeyboardEvent) => { if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); end(false); } };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
  };

  const chip = (t: TaskRow, kind: "start" | "due") => {
    const mk = tones(t, colors.body, colors.border);
    const sel = selection.ids.has(t.id);
    const ext = p.external.has(t.id);
    return (
      <div
        key={`${t.id}:${kind}`}
        role="button"
        tabIndex={-1}
        data-id={t.id}
        data-kind={kind}
        data-t="cal-chip"
        aria-label={`${t.title}, ${kind === "start" ? "starts" : "due"} ${shortDay(kind === "start" ? t.start_date! : t.due_date!)}`}
        aria-current={sel ? "true" : undefined}
        className={cx("nx-pj-chipt", sel && "nx-sel", ext && "nx-pj-gext", p.work.dimmed.has(t.id) && "nx-pj-gfaded", drag?.t.id === t.id && "nx-pj-lifted")}
        style={toneStyle(mk)}
        data-tip={`${t.title}${ext && t.subteam ? `, ${t.subteam.name}` : ""}`}
        onPointerDown={(e) => press(e, t, kind)}
        onDoubleClick={() => p.onOpenTask(t)}
        onContextMenu={(e) => { const c = contextClick(selection, t.id); select(c); openContextMenu(e, taskMenu(tasksOf(c.ids), { open: p.onOpenTask })); }}
      >
        {kind === "start" ? <Icon as={IconArrowRight} size={12} /> : <i className="nx-pj-dot nx-pj-duedot" aria-hidden />}
        <span className="nx-cut">{t.title}</span>
      </div>
    );
  };

  const cellMin = mode === "week" ? 360 : 124;
  return (
    <div className="nx-pj-ringbox">
    <div ref={root} className="nx-pj-chips-cal nx-scroll" role="grid" aria-label="Calendar" tabIndex={0} data-pane
      onKeyDown={(e) => { if (e.key === "Escape" && selection.ids.size) select({ ...selection, ids: new Set(), anchor: null, hand: true }); }}>
      <div className="nx-pj-caldays nx-s11 nx-q" aria-hidden>{DAYS.map((d) => <span key={d}>{d}</span>)}</div>
      {Array.from({ length: rows }, (_, w) => (
        <div key={w} className="nx-pj-cweek" role="row">
          {Array.from({ length: 7 }, (_, k) => {
            const d = first + w * 7 + k;
            const iso = dayIso(d);
            const isToday = d === now;
            const over = drag?.over === iso;
            return (
              <div
                key={k}
                role="gridcell"
                data-day={iso}
                className={cx("nx-pj-cday", isToday && "nx-pj-istoday", (k === 0 || k === 6) && "nx-pj-wkday", !p.inMonth(d) && "nx-pj-outmonth", over && (drag?.why ? "nx-pj-nodrop" : "nx-pj-dropcol"))}
                style={{ minHeight: cellMin }}
                onClick={(e) => { if (!(e.target as Element).closest("[data-id], button")) { select({ ...selection, ids: new Set(), anchor: null, hand: true }); openPopover(e.currentTarget, (close) => <div className="nx-pj-daymenu">{(p.newOn(iso) as unknown as { label: string; why?: string | null; run?: () => void }[]).filter((m) => m && typeof m === "object" && "label" in m).map((m, i) => (<button key={i} type="button" className="nx-pj-dayrow" aria-disabled={m.why ? true : undefined} data-tip={m.why ?? undefined} onClick={() => { if (m.why) return; close(); m.run?.(); }}>{m.label}</button>))}</div>, { label: shortDay(iso), width: 220, align: "start" }); } }}
              >
                <span className={cx("nx-pj-dom nx-num", isToday && "nx-b6")}>{isToday ? "Today" : Number(iso.slice(8)) === 1 || (w === 0 && k === 0) ? shortDay(iso) : Number(iso.slice(8))}</span>
                <div className="nx-pj-chiplist">
                  {(msByDay.get(d) ?? []).map((m) => <button key={m.id} type="button" className="nx-pj-calflag nx-s12" data-tip={m.name} onClick={(e) => { e.stopPropagation(); useUi.getState().showThing({ kind: "milestone", id: m.id }); }}><Icon as={IconFlag} size={12} /><span className="nx-cut nx-b5">{m.name}</span></button>)}
                  {(gByDay.get(d) ?? []).map((g) => <button key={g.uid} type="button" className="nx-pj-evchip nx-s12" onClick={(e) => { e.stopPropagation(); useUi.getState().showThing({ kind: "gcal", uid: g.uid }); }}><Icon as={IconBrandGoogle} size={12} /><span className="nx-cut">{g.title}</span></button>)}
                  {(evByDay.get(d) ?? []).map((ev) => <button key={ev.id} type="button" className="nx-pj-evchip nx-s12" onClick={(e) => { e.stopPropagation(); useUi.getState().showThing({ kind: "event", id: ev.id }); }}>{ev.recurrence !== "none" ? <Icon as={IconRepeat} size={12} /> : <i className="nx-pj-edot" />}<span className="nx-cut">{ev.title}</span></button>)}
                  {(starts.get(iso) ?? []).map((t) => chip(t, "start"))}
                  {(dues.get(iso) ?? []).map((t) => chip(t, "due"))}
                </div>
              </div>
            );
          })}
        </div>
      ))}
      {drag && <div className="nx-pj-dragged" style={{ transform: `translate(${drag.x + 10}px, ${drag.y + 8}px)` }} aria-hidden><span className="nx-cut">{drag.t.title}</span>{drag.over && <span className="nx-q"> {drag.why ?? `to ${shortDay(drag.over)}`}</span>}</div>}
    </div>
    </div>
  );
});
void sunday;
