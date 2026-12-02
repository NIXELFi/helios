import { memo, useMemo } from "react";
import type { Milestone } from "@helios/pm-ui";
import { usePmStore } from "@pm/lib/pmStore";
import { dayNumber } from "@pm/lib/taskGraph";
import { cx, plural, useSize } from "../../kit";
import type { Work } from "../data";
import { ahead, goodDate, isLate, isOpen } from "../model/tasks";
import { placeNames } from "../model/season";
import { monday } from "../model/timeline";
import { measurer } from "../../today/data/useNow";
import { useUi } from "../state";
import { shortDay } from "../text";

const H = 94;
/** One line of names above, one below beside `Today`. */
const NAMES = 18;
const FOOT = 24;

/**
 * Nothing selected: the season to scale. Each column is a week, as tall as the
 * work due in it; the flags are the milestones. A press goes there on the plan.
 */
export const SeasonStage = memo(function SeasonStage(p: Props) {
  // A component each: the chart measures the box it was mounted with.
  return p.folded ? <Season key="line" {...p} /> : <Season key="chart" {...p} />;
});

interface Props { work: Work; name: string; folded: boolean; onMilestone: (m: Milestone) => void }

function Season({ work, name, folded, onMilestone }: Props) {
  const milestones = usePmStore((s) => s.milestones);
  const [box, size] = useSize<HTMLDivElement>();
  const { today, base } = work;
  const s = useMemo(() => {
    const open = base.filter((t) => isOpen(t) && goodDate(t.due_date));
    const now = dayNumber(today);
    const ms = milestones.filter((m) => goodDate(m.target_date)).sort((a, b) => a.target_date.localeCompare(b.target_date));
    const days = [...open.map((t) => dayNumber(t.due_date!)), ...ms.map((m) => dayNumber(m.target_date)), now];
    // One stray date must not squash the season: a year and a half at most.
    const from = monday(Math.max(now - 120, Math.min(now - 7, ...days)));
    const to = monday(Math.min(now + 420, Math.max(now + 35, ...days))) + 7;
    const weeks = new Array<{ n: number; late: number }>(Math.max(1, (to - from) / 7)).fill(null as never).map(() => ({ n: 0, late: 0 }));
    for (const t of open) {
      const i = Math.floor((dayNumber(t.due_date!) - from) / 7);
      const w = weeks[i];
      if (!w) continue;
      w.n += 1;
      if (isLate(t, today)) w.late += 1;
    }
    return { from, to, weeks, now, ms: ms.filter((m) => dayNumber(m.target_date) >= from && dayNumber(m.target_date) <= to), top: Math.max(3, ...weeks.map((w) => w.n)) };
  }, [base, milestones, today]);
  const next = ahead(milestones, today)[0] ?? null;
  const due = next ? base.filter((t) => isOpen(t) && goodDate(t.due_date) && t.due_date >= today && t.due_date.slice(0, 10) <= next.target_date.slice(0, 10)).length : 0;
  const late = base.filter((t) => isLate(t, today)).length;
  const away = next ? dayNumber(next.target_date) - s.now : 0;
  const title = next ? (away === 0 ? `${next.name} is today` : `${next.name} in ${plural(away, "day")}`) : "No milestone ahead";
  const sub = next
    ? `${name} has ${due ? plural(due, "task") : "nothing"} due by then${late ? `, and ${late} already late` : ""}.`
    : late ? `${plural(late, "task")} late.` : "Nothing is late.";
  const W = Math.max(0, size.w);
  const x = (d: number) => ((d - s.from) / (s.to - s.from)) * W;
  const ww = W / s.weeks.length;
  const tx = Math.max(0, Math.min(W - 40, x(s.now) - 16));
  const flags = useMemo(() => {
    if (!W || folded) return [];
    const measure = measurer(box.current, 500);
    return placeNames(s.ms.map((m) => ({ id: m.id, name: m.name, date: shortDay(m.target_date), x: x(dayNumber(m.target_date)), past: m.target_date.slice(0, 10) < today })), W, (t) => measure(t) + 4, [tx - 2, tx + 38]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s, W, today, folded]);
  const byMs = new Map(s.ms.map((m) => [m.id, m]));
  if (folded) {
    return (
      <div className="nx-pj-chainline nx-onstage"><span className="nx-b5">{title}.</span> <span className="nx-q nx-cut">{sub}</span></div>
    );
  }
  const go = (clientX: number) => {
    const r = box.current!.getBoundingClientRect();
    const d = s.from + ((clientX - r.left) / Math.max(1, r.width)) * (s.to - s.from);
    const rest = useUi.getState().prefs.dayPx * 7 >= 40 ? monday(s.now) - 7 : s.now;
    useUi.getState().setPan(Math.round(d - rest - 14));
  };
  // A line with no room for its name still says it under the pointer and to the keyboard.
  const named = new Map(flags.map((f) => [f.id, f]));
  return (
    <section className="nx-stage nx-onstage nx-pj-stage nx-pj-season" aria-label="The season">
      <div className="nx-pj-seasonhead">
        <div className="nx-h-obj">{title}</div>
        <div className="nx-q nx-pj-seasonsub"><span className="nx-cut">{sub}</span><span className="nx-s12 nx-pj-skey"><i aria-hidden />Tasks due each week</span></div>
      </div>
      <div ref={box} className="nx-pj-seasonbox" onClick={(e) => !(e.target as Element).closest("button") && go(e.clientX)} role="group" aria-label={`Work due each week from ${shortDay(isoOf(s.from))} to ${shortDay(isoOf(s.to))}`}>
        {W > 0 && (
          <svg width={W} height={H} aria-hidden>
            {s.weeks.map((w, i) => {
              if (!w.n) return null;
              const h = Math.max(3, (w.n / s.top) * (H - NAMES - FOOT - 2));
              const past = s.from + i * 7 + 7 <= s.now;
              return (
                <g key={i}>
                  <rect x={i * ww + 1} y={H - FOOT - h} width={Math.max(1.5, ww - 2)} height={h} rx={Math.min(2, ww / 3)} className={cx("nx-pj-wk", past && "nx-pj-wkpast")} />
                  <title>{`${plural(w.n, "task")} due the week of ${shortDay(isoOf(s.from + i * 7))}`}</title>
                </g>
              );
            })}
            <line x1={0} x2={W} y1={H - FOOT + 0.5} y2={H - FOOT + 0.5} className="nx-pj-base" />
            {s.ms.map((m) => <line key={m.id} x1={x(dayNumber(m.target_date))} x2={x(dayNumber(m.target_date))} y1={named.get(m.id)?.row === "down" ? NAMES + 6 : NAMES} y2={named.get(m.id)?.row === "down" ? H - FOOT + 5 : H - FOOT} className="nx-pj-mtick" />)}
            <line x1={x(s.now)} x2={x(s.now)} y1={NAMES} y2={H - FOOT + 4} className="nx-pj-nowline" />
          </svg>
        )}
        {s.ms.filter((m) => !named.has(m.id)).map((m) => (
          <button key={m.id} type="button" className="nx-pj-stick" style={{ left: x(dayNumber(m.target_date)) - 6, top: NAMES, height: H - FOOT - NAMES }} data-tip={`${m.name}, ${shortDay(m.target_date)}`} aria-label={`${m.name}, ${shortDay(m.target_date)}`} onClick={() => onMilestone(m)} />
        ))}
        {flags.map((f) => {
          const m = byMs.get(f.id)!;
          return (
            <button key={f.id} type="button" className={cx("nx-pj-sflag nx-s12", m.target_date.slice(0, 10) < today && "nx-q")} style={f.row === "up" ? { left: f.left, top: 0 } : { left: f.left, bottom: 0 }} aria-label={`${m.name}, ${shortDay(m.target_date)}`} data-tip={`${m.name}, ${shortDay(m.target_date)}`} onClick={() => onMilestone(m)}>
              <span className="nx-b5">{f.label}</span>{f.date && <span className="nx-q"> {f.date}</span>}
            </button>
          );
        })}
        <span className="nx-pj-snow nx-s11" style={{ left: tx }}>Today</span>
      </div>
    </section>
  );
}

const isoOf = (n: number) => new Date(n * 86_400_000).toISOString().slice(0, 10);
