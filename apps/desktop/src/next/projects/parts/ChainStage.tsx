import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { IconChevronLeft, IconChevronRight, IconFlag } from "@tabler/icons-react";
import type { Milestone, TaskRow } from "@helios/pm-ui";
import { usePmStore } from "@pm/lib/pmStore";
import { chainOf, dayNumber, isViolated, spineOf } from "@pm/lib/taskGraph";
import { Face, Icon, TaskRing, cx, firstName, openContextMenu, plural } from "../../kit";
import { personName } from "../actions";
import { ahead, goodDate, isLate, isOpen, ownerIds, ringState } from "../model/tasks";
import { useUi, type Trial } from "../state";
import { shortDay } from "../text";
import { NoFace, dueWords } from "./bits";
import { taskMenu } from "./menu";

/** The open work this task stands in, in order. Null when it stands alone. */
export function useChain(task: TaskRow | null, today: string): { spine: TaskRow[]; all: number; milestone: Milestone | null } | null {
  const tasks = usePmStore((s) => s.tasks);
  const deps = usePmStore((s) => s.dependencies);
  const milestones = usePmStore((s) => s.milestones);
  return useMemo(() => {
    if (!task || !isOpen(task)) return null;
    if (!deps.some((d) => d.predecessor_id === task.id || d.successor_id === task.id)) return null;
    const spine = spineOf(tasks, deps, task.id, isOpen);
    if (spine.length < 2) return null;
    const all = chainOf(tasks, deps, task.id, isOpen).length;
    const end = spine[spine.length - 1]!;
    const milestone = goodDate(end.due_date) ? (ahead(milestones, today).find((m) => end.due_date!.slice(0, 10) <= m.target_date.slice(0, 10)) ?? null) : null;
    return { spine, all, milestone };
  }, [task, tasks, deps, milestones, today]);
}

/** The chain above the plan. It is drawn nowhere else. */
export const ChainStage = memo(function ChainStage({ chain, taskId, today, folded, onGo }: { chain: NonNullable<ReturnType<typeof useChain>>; taskId: string; today: string; folded: boolean; onGo: (id: string) => void }) {
  const deps = usePmStore((s) => s.dependencies);
  const trial = useUi((s) => s.trial);
  const box = useRef<HTMLDivElement>(null);
  const { spine, all, milestone } = chain;
  useEffect(() => {
    const el = box.current?.querySelector<HTMLElement>(`[data-chain="${CSS.escape(taskId)}"]`);
    const b = box.current;
    if (!el || !b) return;
    // Clear of the fade and the two buttons.
    const l = el.offsetLeft - 44;
    const r = el.offsetLeft + el.offsetWidth + 44;
    if (l < b.scrollLeft) b.scrollLeft = l;
    else if (r > b.scrollLeft + b.clientWidth) b.scrollLeft = r - b.clientWidth;
  }, [taskId, spine]);
  const [ends, setEnds] = useState({ l: false, r: false });
  const read = useCallback(() => {
    const b = box.current;
    if (!b) return;
    const l = b.scrollLeft > 1;
    const r = b.scrollLeft + b.clientWidth < b.scrollWidth - 1;
    setEnds((e) => (e.l === l && e.r === r ? e : { l, r }));
  }, []);
  useEffect(() => {
    const b = box.current;
    if (!b) return;
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(b);
    return () => ro.disconnect();
  }, [read, spine, folded]);
  const page = (d: 1 | -1) => { if (box.current) box.current.scrollLeft += d * box.current.clientWidth * 0.8; };
  const eff = (t: TaskRow) => at(t, trial);
  const broken = (a: TaskRow, b: TaskRow) => {
    const d = deps.find((x) => x.predecessor_id === a.id && x.successor_id === b.id);
    return !!d && isViolated(d, eff(a), eff(b));
  };
  const last = spine[spine.length - 1]!;
  const lastDue = eff(last).due_date;
  const past = milestone && goodDate(lastDue) ? dayNumber(lastDue) - dayNumber(milestone.target_date) : 0;
  const key = (e: React.KeyboardEvent) => {
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!d) return;
    const i = spine.findIndex((t) => t.id === taskId);
    const n = spine[i + d];
    if (!n) return;
    e.preventDefault();
    e.stopPropagation();
    onGo(n.id);
    box.current?.querySelector<HTMLElement>(`[data-chain="${CSS.escape(n.id)}"]`)?.focus();
  };
  if (folded) {
    return (
      <div ref={box} className="nx-pj-chainline nx-onstage" aria-label="Chain" role="group" onKeyDown={key}>
        {spine.map((t, i) => (
          <span key={t.id} className="nx-pj-chainbit">
            {i > 0 && <Arrow bad={broken(spine[i - 1]!, t)} />}
            <button type="button" data-chain={t.id} tabIndex={t.id === taskId ? 0 : -1} className={cx("nx-pj-chainname", t.id === taskId && "nx-sel")} aria-current={t.id === taskId ? "true" : undefined} data-tip={`${t.title}. ${t.owner?.name ?? "No owner"}, ${dueWords(eff(t), today) || "no date"}`} onClick={() => onGo(t.id)}>
              <TaskRing state={ringState[t.status]} code={t.subteam?.code} size={14} />
              <span className="nx-cut">{t.title}</span>
            </button>
          </span>
        ))}
        {milestone && <span className="nx-pj-chainbit nx-q"><Arrow bad={past > 0} /><Icon as={IconFlag} size={13} /><span className="nx-cut">{milestone.name}{past > 0 ? `, ${plural(past, "day")} past` : ""}</span></span>}
      </div>
    );
  }
  return (
    <section className="nx-stage nx-onstage nx-pj-stage" aria-label="Chain">
      <div ref={box} className={cx("nx-pj-chain nx-scroll", ends.l && "nx-pj-fadel", ends.r && "nx-pj-fader")} role="group" onKeyDown={key} onScroll={read}>
        {spine.map((t, i) => {
          const e = eff(t);
          const ghost = trial?.ghosts.find((g) => g.id === t.id);
          const ids = ownerIds(t);
          const who = ids.length ? personName(t.owner_id ?? ids[0]) : null;
          const late = isLate(e, today);
          return (
            <span key={t.id} className={cx("nx-pj-cstep", t.id === taskId && "nx-sel")}>
              <span className="nx-pj-rail">
                <TaskRing state={ringState[t.status]} code={t.subteam?.code} size={18} />
                {(i < spine.length - 1 || milestone) && (
                  i < spine.length - 1
                    ? <Gap bad={broken(t, spine[i + 1]!)} days={gapDays(e, eff(spine[i + 1]!))} />
                    : <Gap bad={past > 0} days={goodDate(lastDue) ? dayNumber(milestone!.target_date) - dayNumber(lastDue) : null} />
                )}
              </span>
              <button
                type="button"
                data-chain={t.id}
                data-t="chain-card"
                tabIndex={t.id === taskId ? 0 : -1}
                className={cx("nx-pj-card", t.id === taskId && "nx-sel")}
                aria-current={t.id === taskId ? "true" : undefined}
                aria-label={`${t.title}, ${who ?? "no owner"}, ${dueWords(e, today) || "no date"}`}
                data-tip={t.title.length > 44 ? t.title : undefined}
                onClick={() => onGo(t.id)}
                onContextMenu={(ev) => openContextMenu(ev, taskMenu([t], { open: (x) => onGo(x.id) }))}
              >
                <span className="nx-pj-cardname">{t.title}</span>
                <span className="nx-pj-cardwho nx-q">
                  {who ? <Face name={who} size={18} /> : <NoFace size={18} alone={false} />}
                  <span className="nx-cut">
                    {late ? "" : `${who ? firstName(who) : "No owner"}, `}<span className={cx("nx-num", late && "nx-b6 nx-pj-ink")}>{late ? dueWords(e, today) : goodDate(e.due_date) ? shortDay(e.due_date) : "no date"}</span>
                    {ghost && t.due_date ? `, was ${shortDay(t.due_date)}` : null}
                  </span>
                </span>
              </button>
            </span>
          );
        })}
        {milestone && (
          <span className="nx-pj-cstep nx-pj-csteplast">
            <span className="nx-pj-rail"><Icon as={IconFlag} size={18} /></span>
            <span className="nx-pj-card nx-still">
              <span className="nx-pj-cardname">{milestone.name}</span>
              <span className="nx-pj-cardwho nx-q nx-num">{shortDay(milestone.target_date)}</span>
            </span>
          </span>
        )}
        {all > spine.length && <span className="nx-q nx-s12 nx-pj-beside" data-tip="Other open tasks in this chain. Select one of these to follow it.">and {all - spine.length} beside it</span>}
      </div>
      {ends.l && <button type="button" className="nx-stripbtn nx-l nx-pj-page" aria-label="Earlier in the chain" tabIndex={-1} onClick={() => page(-1)}><Icon as={IconChevronLeft} /></button>}
      {ends.r && <button type="button" className="nx-stripbtn nx-r nx-pj-page" aria-label="Later in the chain" tabIndex={-1} onClick={() => page(1)}><Icon as={IconChevronRight} /></button>}
    </section>
  );
});

function at(t: TaskRow, trial: Trial | null): TaskRow {
  if (trial?.id === t.id) return { ...t, start_date: trial.start, due_date: trial.due };
  const g = trial?.ghosts.find((x) => x.id === t.id);
  return g ? { ...t, start_date: g.start, due_date: g.due } : t;
}

/** Days between the end of one and the start of the next: 0 when it starts the day after, below 0 when they overlap. */
function gapDays(a: TaskRow, b: TaskRow): number | null {
  if (!goodDate(a.due_date)) return null;
  const to = goodDate(b.start_date) ? b.start_date : goodDate(b.due_date) ? b.due_date : null;
  return to === null ? null : dayNumber(to) - dayNumber(a.due_date) - 1;
}
/** The arrow is the plan's own number: how much room there is, or how far they overlap. */
const Gap = ({ bad, days }: { bad: boolean; days: number | null }) => {
  const over = days !== null && days < 0;
  return (
    <span className={cx("nx-pj-gap", bad && "nx-pj-gapbad")} data-tip={bad ? "Set to start before the one before it ends" : days === null ? "One of the two has no date" : undefined}>
      <span className={cx("nx-s12 nx-num", bad ? "nx-b6" : "nx-q")}>{days === null ? "" : over ? `${plural(-days, "day")} over` : days === 0 ? "next day" : `${plural(days, "day")}`}</span>
      <svg width="100%" height="10" aria-hidden>
        <line x1="0" x2="100%" y1="5" y2="5" stroke="currentColor" strokeWidth="1.5" strokeDasharray={bad ? "3 2.5" : undefined} />
      </svg>
      <svg className="nx-pj-gaphead" width="7" height="10" viewBox="0 0 7 10" aria-hidden><path d="M1.5 1.5L6 5l-4.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" /></svg>
    </span>
  );
};

const Arrow = ({ bad }: { bad: boolean }) => (
  <svg className="nx-pj-arrow" width="20" height="10" viewBox="0 0 20 10" aria-label={bad ? "The dates break this" : "then"} role="img" data-tip={bad ? "Set to start before the one before it ends" : undefined}>
    <path d="M1 5H17" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray={bad ? "3 2.5" : undefined} />
    <path d="M14 1.5L19 5l-5 3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
  </svg>
);
