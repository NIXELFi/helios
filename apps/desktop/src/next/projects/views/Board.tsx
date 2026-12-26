import { memo, useMemo, useRef, useState, type KeyboardEvent as RKeyboardEvent } from "react";
import { IconChevronRight, IconFlag, IconPlus } from "@tabler/icons-react";
import type { TaskRow, TaskStatus } from "@helios/pm-ui";
import { usePmStore } from "@pm/lib/pmStore";
import { PRIORITY_WORD, STATUS_ORDER, STATUS_WORD, TYPE_WORD } from "@pm/lib/labels";
import { recallSharing, subsystemsForSubteam } from "@pm/lib/subsystemSharing";
import { dayNumber } from "@pm/lib/taskGraph";
import { Icon, OS, click, contextClick, cx, firstName, openContextMenu } from "../../kit";
import { getRights, personName, setField, setOwner, setStatus } from "../actions";
import type { Work } from "../data";
import { isLate, ownerIds, type GroupBy, type TaskGroup } from "../model/tasks";
import { whyNotCreate, whyNotEdit } from "../model/rules";
import { useUi, type NewTaskDefaults } from "../state";
import { Due, FailedMark, Owner, RingButton, RowTick } from "../parts/bits";
import { shortDay } from "../text";
import { listKey } from "../parts/keys";
import { taskMenu } from "../parts/menu";
import { TeamGlyph } from "../parts/TeamGlyph";

/** How many cards a column draws before it asks. Nobody reads the ninetieth card. */
const FIRST = 60;

/** What a drop on a column may not do: a milestone follows the due date, and another subteam's card moves only by status, and no card goes to a subsystem its subteam does not work on. */
export function boardDropWhy(g: Pick<TaskGroup, "set">, ids: readonly string[], by: GroupBy, outside: ReadonlySet<string>, fits: (taskId: string, subsystemId: string) => boolean = () => true): string | null {
  if (!g.set) return by === "milestone" ? "A milestone follows the due date. Change the date instead." : "Tasks cannot be dropped here.";
  if (ids.some((id) => outside.has(id)) && by !== "status") return "That task belongs to another subteam.";
  const sub = g.set.subsystem_id;
  if (sub && ids.some((id) => !fits(id, sub))) return "That subsystem belongs to another subteam.";
  return null;
}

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
  // Classic's board shows all five columns open; a column can still be folded by hand.
  const folded = (id: string) => !!shut[id];
  const toggle = (id: string) => {
    const next = { ...useUi.getState().prefs.shut };
    if (next[id]) delete next[id];
    else next[id] = true;
    setPrefs({ shut: next });
  };
  const shownOf = (g: TaskGroup) => (more[g.id] ? g.tasks : g.tasks.slice(0, FIRST));
  const open = cols.filter((g) => !folded(g.id));
  const order = open.flatMap((g) => shownOf(g).map((t) => t.id));
  const labels = order.map((id) => byId.get(id)?.title ?? "");
  const outside = useMemo(() => new Set(groups.flatMap((g) => [...g.outside])), [groups]);
  const rights = getRights();
  // Which side of a dependency a card from another subteam stands on, for its Prerequisite or Dependent tag.
  const side = useMemo(() => new Map(work.outside.map((c) => [c.task.id, c.side])), [work.outside]);
  const toggleOne = (id: string) => {
    const cur = useUi.getState().selection;
    const idsNow = new Set(cur.ids);
    if (idsNow.has(id)) idsNow.delete(id);
    else idsNow.add(id);
    select({ ids: idsNow, anchor: id, lead: id, hand: true });
  };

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

  const fits = (id: string, sub: string) => {
    const s = usePmStore.getState();
    const team = byId.get(id)?.subteam_id;
    return !!team && subsystemsForSubteam(s.subsystems, team, recallSharing(s.projectId)).some((x) => x.id === sub);
  };
  const whyDrop = (g: TaskGroup, ids: readonly string[]) => boardDropWhy(g, ids, by, outside, fits);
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
    // A plain press picks the card when it is let go, not before: picking opens the details, and a
    // board that reflows under a card being dragged drops it in the wrong column.
    const late = !keepSet && !m.shift && !m.mod && !whyNotEdit(getRights());
    if (!keepSet && !late) select(click(selection, order, t.id, m));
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
      } else if (!on && (keepSet || late)) select(click(useUi.getState().selection, order, t.id, {}));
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
                    className={cx("nx-pj-kard", out && "nx-pj-kout", sel && "nx-sel", sel && !selection.hand && "nx-cold", selection.lead === t.id && "nx-lead", (out || work.dimmed.has(t.id)) && "nx-pj-dim", t.status === "done" && keep.has(t.id) && "nx-pj-struck", drag?.ids.includes(t.id) && "nx-pj-lifted")}
                    onPointerDown={(e) => startDrag(e, t)}
                    onDoubleClick={(e) => !(e.target as Element).closest("button") && onOpenTask(t)}
                    onContextMenu={(e) => {
                      const s = contextClick(selection, t.id);
                      select(s);
                      openContextMenu(e, taskMenu(tasksOf(s.ids), { open: onOpenTask, goTo: wide ? onGoTo : undefined }));
                    }}
                  >
                    {!out && <RowTick checked={sel} label={`Select ${t.title}`} onChange={() => toggleOne(t.id)} />}
                    <RingButton task={t} />
                    <div className="nx-pj-khead">
                      <span className="nx-pj-kname">{t.title}</span>
                      {(t.priority === "critical" || t.priority === "high") && <span className="nx-pj-pflag" data-pr={t.priority} role="img" aria-label={`${PRIORITY_WORD[t.priority]} priority`} data-tip={`${PRIORITY_WORD[t.priority]} priority`}><Icon as={IconFlag} size={13} /></span>}
                    </div>
                    <span className="nx-pj-klead"><Owner task={t} size={18} /></span>
                    <div className="nx-pj-kline">
                      {ids.length ? <span className="nx-cut" data-tip={ids.map(personName).join(", ")}><span className="nx-pj-kfull">{personName(t.owner_id ?? ids[0])}</span><span className="nx-pj-kfirst">{firstName(personName(t.owner_id ?? ids[0]))}</span></span> : <span className="nx-cut nx-q">No owner</span>}
                      {failed[t.id] && <FailedMark text={failed[t.id]!} />}
                      {t.due_date ? (
                        <span className="nx-pj-kend nx-s12" data-tip={`Due ${shortDay(t.due_date)}`}>
                          {isLate(t, today) ? <><span className="nx-pj-lfull"><Due task={t} today={today} /></span><span className="nx-pj-lshort nx-b6 nx-num">{dayNumber(today) - dayNumber(t.due_date)} late</span></> : <Due task={t} today={today} />}
                        </span>
                      ) : <span className="nx-pj-kend nx-s12 nx-q">No date</span>}
                    </div>
                    <span className="nx-pj-klead" data-tip={t.subteam?.name}>{t.subteam && <TeamGlyph code={t.subteam.code} size={14} />}</span>
                    <div className="nx-pj-kline nx-s12">
                      {t.subteam && <span className="nx-q">{t.subteam.code}</span>}
                      {side.get(t.id) && <span className="nx-pj-rel" data-tip={side.get(t.id) === "on" ? "This subteam waits on it" : "It waits on this subteam"}>{side.get(t.id) === "on" ? "Prerequisite" : "Dependent"}</span>}
                      <span className="nx-pj-pill nx-pj-mini2 nx-pj-kend" data-type={t.type}>{TYPE_WORD[t.type]}</span>
                    </div>
                  </div>
                );
              })}
              </div>
              {!more[g.id] && g.tasks.length > FIRST && <button type="button" className="nx-cmd nx-pj-showmore" onClick={() => setMore({ ...more, [g.id]: true })}>Show {g.tasks.length - FIRST} more</button>}
              {g.tasks.length === 0 && <p className="nx-q nx-s12 nx-pj-colempty">Drop tasks here</p>}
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
