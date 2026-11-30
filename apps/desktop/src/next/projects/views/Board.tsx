import { memo, useMemo, useRef, useState, type KeyboardEvent as RKeyboardEvent } from "react";
import { IconChevronRight, IconPlus } from "@tabler/icons-react";
import type { TaskRow, TaskStatus } from "@helios/pm-ui";
import { usePmStore } from "@pm/lib/pmStore";
import { STATUS_ORDER, STATUS_WORD } from "@pm/lib/labels";
import { Icon, OS, SubteamGlyph, click, contextClick, cx, firstName, openContextMenu } from "../../kit";
import { getRights, personName, setField, setOwner, setStatus } from "../actions";
import type { Work } from "../data";
import { isLate, ownerIds, type GroupBy, type TaskGroup } from "../model/tasks";
import { whyNotCreate, whyNotEdit } from "../model/rules";
import { useUi, type NewTaskDefaults } from "../state";
import { Due, FailedMark, Owner, RingButton } from "../parts/bits";
import { listKey } from "../parts/keys";
import { taskMenu } from "../parts/menu";

/** How many cards a column draws before it asks. Nobody reads the ninetieth card. */
const FIRST = 60;

export const Board = memo(function Board({ work, groups, by, onOpenTask, onGoTo, defaults }: { work: Work; groups: readonly TaskGroup[]; by: GroupBy; onOpenTask: (t: TaskRow) => void; onGoTo: (t: TaskRow) => void; defaults: NewTaskDefaults }) {
  const selection = useUi((s) => s.selection);
  const select = useUi((s) => s.select);
  const shut = useUi((s) => s.prefs.shut);
  const setPrefs = useUi((s) => s.setPrefs);
  const keep = useUi((s) => s.keepDone);
  const failed = usePmStore((s) => s.failedWrites);
  const { byId, today } = work;
  const [drop, setDrop] = useState<{ col: string; why: string | null } | null>(null);
  const [drag, setDrag] = useState<{ ids: string[]; x: number; y: number } | null>(null);
  const [more, setMore] = useState<Record<string, true>>({});
  const root = useRef<HTMLDivElement>(null);
  const [hasFocus, setFocus] = useState(false);
  const wide = work.scope.kind === "car" || work.scope.kind === "late" || work.scope.kind === "mine";

  const cols = useMemo<TaskGroup[]>(() => {
    if (by !== "status") return groups.filter((g) => g.tasks.length > 0);
    // Every status has its column, empty or not: that is what a board is for.
    const has = new Map(groups.map((g) => [g.id, g]));
    return STATUS_ORDER.map((s) => has.get(`s:${s}`) ?? { id: `s:${s}`, title: STATUS_WORD[s], tasks: [], outside: new Set<string>(), set: { status: s } });
  }, [groups, by]);
  const folded = (id: string) => (id === "s:done" || id === "done" ? !shut[`open:${id}`] : !!shut[id]);
  const toggle = (id: string) => {
    const next = { ...useUi.getState().prefs.shut };
    const key = id === "s:done" || id === "done" ? `open:${id}` : id;
    if (next[key]) delete next[key];
    else next[key] = true;
    setPrefs({ shut: next });
  };
  const shownOf = (g: TaskGroup) => (more[g.id] ? g.tasks : g.tasks.slice(0, FIRST));
  const open = cols.filter((g) => !folded(g.id));
  const order = open.flatMap((g) => shownOf(g).map((t) => t.id));
  const labels = order.map((id) => byId.get(id)?.title ?? "");
  const outside = useMemo(() => new Set(groups.flatMap((g) => [...g.outside])), [groups]);
  const rights = getRights();

  const tasksOf = (ids: ReadonlySet<string>) => order.filter((id) => ids.has(id)).map((id) => byId.get(id)).filter((t): t is TaskRow => !!t);
  const reveal = (id: string) => root.current?.querySelector(`[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  const step = (key: string, id: string | null): string | null => {
    if (!id) return order[0] ?? null;
    const c = open.findIndex((g) => shownOf(g).some((t) => t.id === id));
    const list = shownOf(open[c]!);
    const i = list.findIndex((t) => t.id === id);
    if (key === "ArrowUp" || key === "ArrowDown") return list[i + (key === "ArrowDown" ? 1 : -1)]?.id ?? null;
    const d = key === "ArrowRight" ? 1 : -1;
    for (let k = c + d; k >= 0 && k < open.length; k += d) {
      const l = shownOf(open[k]!);
      if (l.length) return l[Math.min(i, l.length - 1)]!.id;
    }
    return null;
  };

  const whyDrop = (g: TaskGroup, ids: readonly string[]): string | null => {
    if (!g.set) return by === "milestone" ? "A milestone follows the due date. Change the date instead." : "Tasks cannot be dropped here.";
    if (ids.some((id) => outside.has(id)) && by !== "status") return "That task belongs to another subteam.";
    return null;
  };
  const dropOn = (g: TaskGroup, ids: string[]) => {
    const why = whyDrop(g, ids);
    if (why) return useUi.getState().say({ text: why });
    const list = ids.map((id) => byId.get(id)).filter((t): t is TaskRow => !!t);
    if (g.set?.status) setStatus(list, g.set.status as TaskStatus);
    else if (g.set && "owner_id" in g.set) setOwner(list, g.set.owner_id ?? null);
    else if (g.set && "subsystem_id" in g.set) setField(list, { subsystem_id: g.set.subsystem_id ?? null }, { commit: `Move to ${g.title}`, done: `${list.length === 1 ? list[0]!.title : `${list.length} tasks`}: ${g.title}.` });
  };

  const startDrag = (e: React.PointerEvent, t: TaskRow) => {
    if (e.button !== 0 || (e.target as Element).closest("button, [data-control]")) return;
    const m = { shift: e.shiftKey, mod: OS === "mac" ? e.metaKey : e.ctrlKey };
    const keepSet = selection.ids.has(t.id) && !m.shift && !m.mod && selection.ids.size > 1;
    if (!keepSet) select(click(selection, order, t.id, m));
    root.current?.focus({ preventScroll: true });
    if (whyNotEdit(getRights())) return;
    const ids = keepSet ? order.filter((id) => selection.ids.has(id)) : [t.id];
    const x0 = e.clientX;
    const y0 = e.clientY;
    let on = false;
    const colAt = (x: number, y: number) => cols.find((g) => g.id === (document.elementFromPoint(x, y) as Element | null)?.closest<HTMLElement>("[data-col]")?.dataset.col) ?? null;
    const mv = (ev: PointerEvent) => {
      if (!on && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      on = true;
      setDrag({ ids, x: ev.clientX, y: ev.clientY });
      const g = colAt(ev.clientX, ev.clientY);
      setDrop(g ? { col: g.id, why: whyDrop(g, ids) } : null);
    };
    const end = (commit: boolean, ev?: PointerEvent) => {
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      setDrag(null);
      setDrop(null);
      if (on && commit && ev) {
        const g = colAt(ev.clientX, ev.clientY);
        if (g && !g.tasks.some((x) => x.id === t.id)) dropOn(g, ids);
      } else if (!on && keepSet) select(click(useUi.getState().selection, order, t.id, {}));
    };
    const up = (ev: PointerEvent) => end(true, ev);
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

  const onKeyDown = (e: RKeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    listKey(e, { order, labels, selection, select, reveal, step, onEnter: (id) => { const t = byId.get(id); if (t) onOpenTask(t); }, menu: (ids) => taskMenu(tasksOf(ids), { open: onOpenTask, goTo: wide ? onGoTo : undefined }) });
  };

  return (
    <div
      ref={root}
      className={cx("nx-pj-board nx-scroll", hasFocus && "nx-haskeys")}
      role="group"
      aria-label="Board"
      aria-activedescendant={selection.lead && hasFocus ? `nx-pj-${selection.lead}` : undefined}
      tabIndex={0}
      data-pane
      onFocus={(e) => e.target === e.currentTarget && setFocus(true)}
      onBlur={(e) => e.target === e.currentTarget && setFocus(false)}
      onKeyDown={onKeyDown}
      onPointerDown={(e) => {
        if (!(e.target as Element).closest("[data-id], button")) select({ ...selection, ids: new Set(), anchor: null, hand: true });
      }}
    >
      {cols.map((g) =>
        folded(g.id) ? (
          <button key={g.id} type="button" className={cx("nx-pj-colshut", drop?.col === g.id && "nx-pj-dropcol")} data-col={g.id} aria-expanded={false} aria-label={`Show ${g.title}, ${g.tasks.length}`} onClick={() => toggle(g.id)}>
            <Icon as={IconChevronRight} size={12} stroke={2} />
            <span className="nx-b6">{g.title}</span>
            <span className="nx-q nx-num">{g.tasks.length}</span>
          </button>
        ) : (
          <section key={g.id} className={cx("nx-pj-col", drop?.col === g.id && (drop.why ? "nx-pj-nodrop" : "nx-pj-dropcol"))} data-col={g.id} aria-label={`${g.title}, ${g.tasks.length}`}>
            <header className="nx-pj-colhead">
              <button type="button" className="nx-pj-colname" aria-expanded onClick={() => toggle(g.id)}>
                <span className="nx-cut nx-b6">{g.title}</span>
                {g.sub && <span className="nx-q">{g.sub}</span>}
              </button>
              <span className="nx-q nx-num">{g.tasks.length}</span>
              {(g.set || by === "milestone") && (
                <button type="button" className="nx-tb nx-pj-add" aria-label={`New task, ${g.title}`} data-tip={whyNotCreate(rights) ?? "New task here"} aria-disabled={whyNotCreate(rights) ? true : undefined} onClick={() => !whyNotCreate(rights) && useUi.getState().showSheet({ kind: "newTask", defaults: { ...defaults, ...(g.set?.status ? { status: g.set.status } : {}), ...(g.set && "owner_id" in g.set ? { ownerId: g.set.owner_id } : {}), ...(g.set && "subsystem_id" in g.set ? { subsystemId: g.set.subsystem_id } : {}) } })}>
                  <Icon as={IconPlus} size={14} />
                </button>
              )}
            </header>
            {drop?.col === g.id && drop.why && drag && <p className="nx-s12 nx-q nx-pj-dropwhy">{drop.why}</p>}
            <div className="nx-pj-colbody" tabIndex={g.tasks.length > 4 ? 0 : undefined} role={g.tasks.length ? "group" : undefined} aria-label={g.tasks.length ? `${g.title}, all` : undefined}>
              <div className="nx-pj-cards" role={shownOf(g).length ? "list" : undefined} aria-label={shownOf(g).length ? g.title : undefined}>
              {shownOf(g).map((old) => {
                const t = byId.get(old.id);
                if (!t) return null;
                const sel = selection.ids.has(t.id);
                const out = g.outside.has(t.id);
                const ids = ownerIds(t);
                return (
                  <div
                    key={t.id}
                    id={`nx-pj-${t.id}`}
                    role="listitem"
                    aria-current={sel ? "true" : undefined}
                    aria-label={`${sel ? "Selected. " : ""}${t.title}, ${STATUS_WORD[t.status]}, ${ids.length ? personName(t.owner_id ?? ids[0]) : "no owner"}${isLate(t, today) ? ", late" : ""}`}
                    data-id={t.id}
                    data-t="task-row"
                    className={cx("nx-pj-kard", sel && "nx-sel", sel && !selection.hand && "nx-cold", selection.lead === t.id && "nx-lead", out && "nx-pj-dim", t.status === "done" && keep.has(t.id) && "nx-pj-struck", drag?.ids.includes(t.id) && "nx-pj-lifted")}
                    onPointerDown={(e) => startDrag(e, t)}
                    onDoubleClick={(e) => !(e.target as Element).closest("button") && onOpenTask(t)}
                    onContextMenu={(e) => {
                      const s = contextClick(selection, t.id);
                      select(s);
                      openContextMenu(e, taskMenu(tasksOf(s.ids), { open: onOpenTask, goTo: wide ? onGoTo : undefined }));
                    }}
                  >
                    <RingButton task={t} />
                    <div className="nx-pj-kbody">
                      <div className="nx-pj-kname">{t.title}</div>
                      <div className="nx-pj-kline">
                        <Owner task={t} size={18} />
                        <span className="nx-q nx-cut nx-s12">
                          {t.status === "blocked" && by !== "status" && <b className="nx-b6 nx-pj-ink">Blocked{t.due_date ? ", " : ""}</b>}
                          {t.priority === "critical" && <b className="nx-b6 nx-pj-ink">Critical{t.due_date ? ", " : ""}</b>}
                          <Due task={t} today={today} />
                          {!t.due_date && t.status !== "blocked" && t.priority !== "critical" && (ids.length ? firstName(personName(t.owner_id ?? ids[0])) : "No date")}
                        </span>
                        {failed[t.id] && <FailedMark text={failed[t.id]!} />}
                        {(out || wide || (work.scope.kind === "subteam" && t.subteam_id !== work.scope.id)) && t.subteam && <span className="nx-pj-kglyph" data-tip={t.subteam.name}><SubteamGlyph code={t.subteam.code} size={14} /></span>}
                      </div>
                    </div>
                  </div>
                );
              })}
              </div>
              {!more[g.id] && g.tasks.length > FIRST && <button type="button" className="nx-cmd nx-pj-showmore" onClick={() => setMore({ ...more, [g.id]: true })}>Show {g.tasks.length - FIRST} more</button>}
              {g.tasks.length === 0 && <p className="nx-q nx-s12 nx-pj-colempty">None</p>}
            </div>
          </section>
        ),
      )}
      {drag && (
        <div className="nx-pj-dragged" style={{ transform: `translate(${drag.x + 10}px, ${drag.y + 8}px)` }} aria-hidden>
          <span className="nx-cut">{byId.get(drag.ids[0]!)?.title}</span>
          {drag.ids.length > 1 && <span className="nx-b6"> and {drag.ids.length - 1} more</span>}
        </div>
      )}
    </div>
  );
});
