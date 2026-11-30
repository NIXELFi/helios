import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { IconTruck, IconUser } from "@tabler/icons-react";
import type { Milestone } from "@helios/pm-ui";
import { Command, Face, Icon, cx, dateText, openContextMenu, subteamColor, useSize, useThemeTick, type MenuItem } from "../kit";
import { DAYS, dayHeads, packLanes, planTitle, nextMilestone, season, type Bar } from "./model/plan";
import { measurer } from "./data/useNow";

const FLAG = "M1 12V1h7L6 3.5L8 6H1";

function SeasonLine({ milestones, now, onOpen }: { milestones: readonly Milestone[]; now: Date; onOpen: () => void }) {
  const [ref, size] = useSize<HTMLDivElement>();
  const tick = useThemeTick();
  const s = useMemo(() => (size.w ? season(milestones, now, size.w, measurer(ref.current, 500, "--nx-head")) : null), [milestones, now, size.w, ref, tick]);
  // One stop for Tab; the arrows walk the milestones.
  const [at, setAt] = useState(0);
  const onKeyDown = (e: React.KeyboardEvent) => {
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    const all = [...(ref.current?.querySelectorAll<HTMLElement>(".nx-td-flag") ?? [])];
    const to = all[all.indexOf(document.activeElement as HTMLElement) + d];
    if (!d || !to) return;
    e.preventDefault();
    e.stopPropagation();
    to.focus();
  };
  return (
    <div ref={ref} className="nx-td-season" role="group" onKeyDown={onKeyDown} aria-label={`Season. ${milestones.map((m) => `${m.name} ${dateText(m.target_date, { column: true, now })}`).join(", ")}.`}>
      {s && (
        <>
          <div className="nx-td-line" />
          <i className="nx-td-win" style={{ left: s.window[0], width: Math.max(4, s.window[1] - s.window[0]) }} />
          {s.flags.map((f, i) => (
            <button key={f.id} type="button" tabIndex={i === Math.min(at, s.flags.length - 1) ? 0 : -1} onFocus={() => setAt(i)} aria-label={`${f.name}, ${dateText(f.date, { now })}${f.past ? ", past" : ""}`} className={cx("nx-td-flag", f.row === "up" && "nx-up", f.end && "nx-end", f.past && "nx-past")} style={{ left: f.x }} data-tip={`${f.name}, ${dateText(f.date, { column: true, now })}`} onClick={onOpen}>
              <svg width="9" height="12" viewBox="0 0 9 12" aria-hidden><path d={FLAG} fill={f.past ? "none" : "currentColor"} stroke="currentColor" /></svg>
              {f.showName && <em>{f.label}{f.showDate && <span className="nx-q"> {dateText(f.date, { column: true, now })}</span>}</em>}
            </button>
          ))}
          <i className="nx-td-now" style={{ left: s.today }}><em>Today</em></i>
        </>
      )}
    </div>
  );
}

export function Plan({ bars, milestones, now, lanes: laneCount, loading, empty, onOpenTask, onOpenPlan, menu, command }: {
  bars: readonly Bar[];
  milestones: readonly Milestone[];
  now: Date;
  lanes: number;
  loading: boolean;
  empty: ReactNode;
  onOpenTask: (id: string) => void;
  onOpenPlan: () => void;
  menu: (b: Bar) => MenuItem[];
  command?: ReactNode;
}) {
  const [ref, size] = useSize<HTMLDivElement>();
  const dayW = Math.max(0, size.w - 24) / DAYS;
  const tick = useThemeTick();
  const [fonts, setFonts] = useState(0);
  useLayoutEffect(() => {
    void document.fonts?.ready.then(() => setFonts((n) => n + 1));
  }, []);
  const { lanes, hidden } = useMemo(() => (dayW > 20 ? packLanes(bars, { lanes: laneCount, dayW, measure: measurer(ref.current) }) : { lanes: [], hidden: [] }), [bars, laneCount, dayW, ref, tick, fonts]);
  const more = hidden.filter((b) => b.task).length;
  const heads = dayHeads(now);
  const title = planTitle(nextMilestone(milestones, now), now);
  const row = useRef<HTMLDivElement>(null);
  return (
    <section className="nx-td-plan" data-pane tabIndex={-1} aria-label={title}>
      <div className="nx-td-planh">
        <h2 className="nx-h-pane">{title}</h2>
        <SeasonLine milestones={milestones} now={now} onOpen={onOpenPlan} />
      </div>
      <div className="nx-td-days" aria-hidden>
        {heads.map((d) => <span key={d.label} className={cx(d.today && "nx-now")}>{d.label}</span>)}
      </div>
      <div ref={ref} className="nx-td-lanes" role="group" aria-label="The next ten days" style={lanes.length ? undefined : { minHeight: 28 }}>
        {lanes.length > 0 && heads.map((_, i) => <i key={i} className="nx-td-grid" style={{ left: Math.round(i * dayW) }} />)}
        {lanes.map((l, i) => (
          <div key={i} ref={i === 0 ? row : undefined} className="nx-td-lane">
            {l.map((b) => <BarView key={b.id} bar={b} dayW={dayW} onOpenTask={onOpenTask} menu={menu} />)}
          </div>
        ))}
        {lanes.length === 0 && !loading && <p className="nx-q nx-td-quiet">{empty}</p>}
      </div>
      {(more > 0 || command) && (
        <div className="nx-td-more">
          {more > 0 && <Command onClick={onOpenPlan}>{more} more in Projects</Command>}
          {command}
        </div>
      )}
    </section>
  );
}

function BarView({ bar: b, dayW, onOpenTask, menu }: { bar: Bar; dayW: number; onOpenTask: (id: string) => void; menu: (b: Bar) => MenuItem[] }) {
  const a = Math.max(0, b.a);
  // To the edge of the pane, so a cut bar is cut there and its name ends in time.
  const z = Math.min(DAYS + 24 / dayW, b.z);
  const free = b.kind === "tail" || b.kind === "ship";
  return (
    <button
      type="button"
      data-t="timeline-bar"
      className={cx("nx-td-bar", `nx-${b.kind}`, b.cutStart && "nx-cl", b.cutEnd && "nx-cr", b.outside && !free && "nx-out")}
      style={{
        left: Math.round(a * dayW),
        width: free ? undefined : Math.max(22, Math.round((z - a) * dayW) - (b.cutEnd ? 0 : 3)),
        ["--c" as string]: subteamColor(b.code, "solid"),
        ["--s" as string]: subteamColor(b.code, "soft"),
      }}
      aria-label={b.describe}
      data-tip={b.describe}
      onClick={() => (b.open ? b.open() : b.task && onOpenTask(b.task.id))}
      onContextMenu={(e) => openContextMenu(e, menu(b))}
    >
      {b.kind === "tail" && <i />}
      {b.kind === "ship" ? <Icon as={IconTruck} /> : b.owner ? <Face name={b.owner} size={18} /> : <span className="nx-td-noface"><Icon as={IconUser} size={12} /></span>}
      <span className="nx-td-bl">{b.label}{b.add && <em>, {b.strongAdd ? <b className="nx-b6">{b.add}</b> : b.add}</em>}</span>
    </button>
  );
}
