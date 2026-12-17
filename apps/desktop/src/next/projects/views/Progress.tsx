import { memo, useMemo, useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import type { TaskRow } from "@helios/pm-ui";
import { usePmStore } from "@pm/lib/pmStore";
import { STATUS_WORD } from "@pm/lib/labels";
import { compareLabel, toDayInput, useProductivity, type PresetKey } from "@pm/lib/useProductivity";
import { countExportableEvents, taskHistoryFileName, taskHistoryToCsv } from "@pm/lib/taskHistoryCsv";
import { Command, DateField, Empty, ErrorBlock, Face, LoadingRows, Section, cx, firstName, plural, subteamColor, useSize, type MenuItem } from "../../kit";
import { Bar, Pick } from "../parts/Bar";
import { ownerTone } from "../parts/tint";
import { useUi } from "../state";
import type { TaskFilter } from "../model/tasks";
import { personName } from "../actions";
import { sharedText } from "../model/tasks";
import { NoFace } from "../parts/bits";
import { shortDay, when } from "../text";
import { TeamGlyph } from "../parts/TeamGlyph";

const RANGES: readonly { id: PresetKey; label: string }[] = [
  { id: "week", label: "This week" },
  { id: "4w", label: "4 weeks" },
  { id: "12w", label: "12 weeks" },
  { id: "season", label: "Season, from June 1" },
  { id: "custom", label: "Between two days" },
];

/** What got done and what is stuck, read from the server's own record. */
export const Progress = memo(function Progress({ subteamId, title, onTask, onTable }: { subteamId: string | null; title: string; onTask: (id: string) => void; onTable?: (patch: Partial<TaskFilter>) => void }) {
  const [preset, setPreset] = useState<PresetKey>("week");
  const byPerson = useUi((s) => s.prefs.people);
  const setPrefs = useUi((s) => s.setPrefs);
  const [from, setFrom] = useState(() => toDayInput(new Date(Date.now() - 84 * 86_400_000)));
  const [to, setTo] = useState(() => toDayInput(new Date()));
  const p = useProductivity({ subteamId, preset, customFrom: from, customTo: to });
  const subteams = usePmStore((s) => s.subteams);
  const milestones = usePmStore((s) => s.milestones);
  const tasks = usePmStore((s) => s.tasks);
  const [said, setSaid] = useState<string | null>(null);
  // The record counts a task under its own subteam; the list also shows those others share with it.
  const shared = useMemo(() => sharedText(tasks, subteamId), [tasks, subteamId]);
  const codeOf = (id: string) => subteams.find((s) => s.id === id)?.code ?? null;

  const picker = (
    <Bar
      label="Productivity"
      testId="productivity-bar"
      right={
        <>
          {said && <span className="nx-q" role="status">{said}</span>}
          <Command why={countExportableEvents(p.windowRows) ? null : "Nothing happened in this period"} onClick={async () => {
            if (!p.range) return;
            try {
              const path = await save({ defaultPath: taskHistoryFileName(subteamId ? title : null, toDayInput(p.range.from), toDayInput(p.range.to)), filters: [{ name: "CSV", extensions: ["csv"] }] });
              if (!path) return;
              await writeTextFile(path, taskHistoryToCsv(p.windowRows));
              setSaid("Saved.");
            } catch (e) {
              setSaid(`Not saved. ${e instanceof Error ? e.message : String(e)}`);
            }
          }}>Save as CSV...</Command>
        </>
      }
    >
      <Pick name="Period" testId="period" on={preset !== "week"} value={RANGES.find((r) => r.id === preset)?.label ?? "This week"} items={() => RANGES.map((r): MenuItem => ({ label: r.label, checked: preset === r.id, run: () => setPreset(r.id) }))} />
      {preset === "custom" && (
        <span className="nx-pj-fbn">
          <DateField small value={from} label="From" allowEmpty={false} onCommit={(v) => v && setFrom(v)} />
          <span className="nx-q">to</span>
          <DateField small value={to} label="To" allowEmpty={false} min={from} onCommit={(v) => v && setTo(v)} />
        </span>
      )}
      {p.range && preset !== "custom" && <span className="nx-q nx-num">{shortDay(toDayInput(p.range.from))} to {shortDay(toDayInput(p.range.to))}</span>}
      {p.actorsAvailable && <Pick name="Stack the weeks by" testId="stack-by" on={byPerson} value={byPerson ? "Weeks by person" : "Weeks by subteam"} items={() => [{ label: "Weeks by subteam", checked: !byPerson, run: () => setPrefs({ people: false }) }, { label: "Weeks by person", checked: byPerson, run: () => setPrefs({ people: true }) }]} />}
    </Bar>
  );
  const wrap = (body: React.ReactNode, stale = false) => (
    <div className="nx-pj-progwrap">
      {picker}
      <div className={cx("nx-pj-prog nx-scroll", stale && "nx-pj-stale")} data-pane tabIndex={-1} data-t="progress">{body}</div>
    </div>
  );
  if (p.failure) {
    return wrap(p.failure === "unavailable"
      ? <Empty>The server does not keep task history yet.</Empty>
      : <ErrorBlock detail={p.message} onRetry={p.reload} busy={p.loading}>The history did not load.</ErrorBlock>);
  }
  if (!p.range) return wrap(<Empty>Choose two days, the earlier first.</Empty>);
  if (p.loading && p.rows.length === 0) return wrap(<LoadingRows rows={8} label="Reading the history" />);

  const done = p.metrics.totalCompleted;
  // Both the count and Lately are read from the same record, so they cannot disagree. An older
  // record has no `created` lines: then the count is not known, and that is what is said.
  const keeps = p.windowRows.some((r) => r.action === "created");
  const unkept = !keeps && p.windowRows.some((r) => r.task_created_at && new Date(r.task_created_at) >= p.range!.from);
  const made = unkept ? null : p.metrics.totalCreated;
  const on = p.metrics.onTime;
  const teams = [...p.teams].sort((a, b) => b.open - a.open);
  const topTeam = Math.max(1, ...teams.map((t) => t.open));
  const topLoad = Math.max(1, ...p.load.rows.map((r) => r.open));
  const recent = [...p.windowRows].filter((r) => r.action === "created" || r.action === "completed" || r.action === "status_changed").sort((a, b) => b.event_time.localeCompare(a.event_time)).slice(0, 14);

  return wrap(
    <>
      <div className="nx-pj-tiles">
        <Tile n={done} word="done" go={onTable && (() => onTable({ status: ["done"] }))} note={change(p.deltas.completed.delta, compareLabel(preset, p.range))} />
        {made !== null && <Tile n={made} word="added" note={made > done ? `${made - done} more than done` : undefined} />}
        <Tile n={on.rate === null ? null : Math.round(on.rate * 100)} unit="%" word="on time" note={on.considered ? `of ${plural(on.considered, "task")} with a date` : "nothing had a date"} />
        <Tile n={p.state.open} word="open" go={onTable && (() => onTable({ done: false }))} note={[shared && `and ${shared}`, p.state.noDueDate ? `${p.state.noDueDate} without a date` : ""].filter(Boolean).join(", ") || undefined} />
        <Tile n={p.state.overdue} word="late" strong={p.state.overdue > 0} go={onTable && (() => onTable({ only: "late" }))} note={`${p.state.dueThisWeek} due this week`} />
        <Tile n={p.state.stuck} word="stuck" go={onTable && (() => onTable({ status: ["blocked", "needs_review"] }))} note={`${p.state.blocked} blocked, ${p.state.needsReview} needs review`} />
      </div>
      {p.strip && (
        <Section title="Done each week">
          <Weeks weeks={p.strip.metrics.throughput} from={p.strip.windowStart} people={byPerson && p.actorsAvailable} nameOf={(id) => (id ? personName(id) : "Unowned")} teams={subteamId ? null : p.strip.metrics.subteams} codeOf={codeOf} own={subteamId ? codeOf(subteamId) : null} milestones={milestones} added={made !== null} />
        </Section>
      )}
      <div className="nx-pj-two-col">
        <div>
          <Attention title="Blocked" list={p.attention.blocked} word={(d) => (d === null ? "" : d === 0 ? "since today" : plural(d, "day"))} onTask={onTask} />
          <Attention title="Needs review for a week" list={p.attention.needsReview} word={(d) => (d === null ? "" : plural(d, "day"))} onTask={onTask} />
          <Attention title="In progress, untouched for two weeks" list={p.attention.stale} word={(d) => (d === null ? "" : plural(d, "day"))} onTask={onTask} />
          <Attention title="Late" list={p.attention.overdue} word={(d) => (d === null ? "" : `${plural(d, "day")} late`)} onTask={onTask} />
          {!p.attention.agesKnown && <p className="nx-q nx-s12 nx-pj-why">The server does not say how long a task has been in its status.</p>}
        </div>
        <div>
          {!subteamId && teams.length > 0 && (
            <Section title="Subteams">
              <div className="nx-pj-subtab" role="table" aria-label="Subteams">
                <div className="nx-pj-subrow nx-pj-subhead nx-q nx-s12" role="row"><span role="columnheader">Open work by status</span><span role="columnheader" className="nx-end">Done</span><span role="columnheader" className="nx-end">Stuck</span><span role="columnheader" className="nx-end">Late</span><span role="columnheader" className="nx-end">On time</span></div>
                {teams.map((t) => {
                  const segs = [["not_started", t.notStarted], ["in_progress", t.inProgress], ["needs_review", t.needsReview], ["blocked", t.blocked]] as const;
                  return (
                    <div key={t.subteamId || "-"} className="nx-pj-subrow" role="row" data-tip={`${t.open} open: ${t.notStarted} not started, ${t.inProgress} in progress, ${t.needsReview} needs review, ${t.blocked} blocked`}>
                      <span className="nx-pj-subname" role="cell">
                        {codeOf(t.subteamId) ? <TeamGlyph code={codeOf(t.subteamId)} /> : null}
                        {t.subteamId && onTable ? <button type="button" className="nx-pj-lnk nx-pj-plainlnk nx-cut" onClick={() => onTable({ team: [t.subteamId] })}>{t.subteamName}</button> : <span className="nx-cut">{t.subteamName}</span>}
                        <span className="nx-pj-segbar" aria-hidden>{segs.map(([st, n]) => n > 0 && <i key={st} data-st={st} style={{ width: `${(n / topTeam) * 100}%` }} />)}</span>
                        <span className="nx-num nx-q nx-s12">{t.open}</span>
                      </span>
                      <span role="cell" className={cx("nx-num nx-end", !t.done && "nx-q")}>{t.done}</span>
                      <span role="cell" className={cx("nx-num nx-end", t.stuck ? "nx-b6" : "nx-q")}>{t.stuck}</span>
                      <span role="cell" className={cx("nx-num nx-end", t.overdue ? "nx-b6" : "nx-q")}>{t.overdue}</span>
                      <span role="cell" className={cx("nx-num nx-end", t.onTimeRate === null && "nx-q")}>{t.onTimeRate === null ? "none" : `${Math.round(t.onTimeRate * 100)}%`}</span>
                    </div>
                  );
                })}
              </div>
            </Section>
          )}
          {p.load.ownersKnown && p.load.rows.length > 0 && (
            <Section title="Open work by person">
              <div className="nx-pj-meters">
                {p.load.rows.slice(0, 24).map((r) => {
                  const name = r.ownerId ? personName(r.ownerId) : null;
                  return (
                    <div key={r.ownerId || "-"} className="nx-pj-meter" data-tip={`${r.dueSoon} due within a week, ${r.overdue} late`}>
                      {name ? <Face name={name} size={18} /> : <NoFace size={18} alone={false} />}
                      <span className="nx-cut nx-pj-mlabel">{name ?? "No owner"}</span>
                      <span className={cx("nx-s12 nx-pj-msub", r.overdue ? "nx-b6" : "nx-q")}>{r.overdue ? `${r.overdue} late` : r.dueSoon ? `${r.dueSoon} due soon` : ""}</span>
                      <span className="nx-pj-track" aria-hidden><i style={{ width: `${(r.open / topLoad) * 100}%`, background: "var(--nx-glyph)" }} /></span>
                      <span className="nx-num nx-pj-mnum">{r.open}</span>
                    </div>
                  );
                })}
              </div>
            </Section>
          )}
          {recent.length > 0 && (
            <Section title="Lately">
              {recent.map((a, i) => {
                const t: TaskRow | undefined = tasks.find((x) => x.id === a.task_id);
                const to = a.status_to && a.status_to in STATUS_WORD ? STATUS_WORD[a.status_to as keyof typeof STATUS_WORD].toLowerCase() : "changed";
                return (
                  <div key={a.activity_id || i} className="nx-pj-hist">
                    {t ? <button type="button" className="nx-pj-lnk nx-pj-plainlnk nx-cut" onClick={() => onTask(t.id)}>{t.title}</button> : <span className="nx-cut nx-q">{a.task_title ?? "A task"}</span>}
                    <span className="nx-q nx-s12 nx-pj-right">{a.action === "created" ? "added" : a.action === "completed" ? "done" : to}{a.actor_name ? ` by ${firstName(a.actor_name)}` : ""}, {when(a.event_time)}</span>
                  </div>
                );
              })}
            </Section>
          )}
        </div>
      </div>
    </>,
    p.loading,
  );
});

const change = (n: number | null | undefined, label: string): string | undefined => (n === null || n === undefined ? undefined : `${n === 0 ? "same" : `${Math.abs(n)} ${n > 0 ? "more" : "fewer"}`} ${label}`);

function Tile({ n, word, unit, note, strong, go }: { n: number | null; word: string; unit?: string; note?: string; strong?: boolean; go?: (() => void) | undefined }) {
  const Tag = go ? "button" : "div";
  return (
    <Tag className="nx-pj-tile" {...(go ? { type: "button" as const, onClick: go, "data-tip": "Show these in the table" } : {})}>
      <div className="nx-pj-tilen"><span className={cx("nx-pj-bign nx-num", strong && "nx-b6")}>{n === null ? "none" : n.toLocaleString("en-US")}</span>{unit && n !== null && <span className="nx-q">{unit}</span>} <span>{word}</span></div>
      {note && <div className="nx-q nx-s12">{note}</div>}
    </Tag>
  );
}

function Attention({ title, list, word, onTask }: { title: string; list: readonly { taskId: string; title: string; subteamId: string | null; subteamName: string | null; days: number | null; ownerIds: string[] }[]; word: (d: number | null) => string; onTask: (id: string) => void }) {
  const subteams = usePmStore((s) => s.subteams);
  const [all, setAll] = useState(false);
  if (!list.length) return null;
  return (
    <Section title={title} count={list.length} command={list.length > 6 ? <Command onClick={() => setAll(!all)}>{all ? "Show fewer" : "Show all"}</Command> : undefined}>
      {(all ? list : list.slice(0, 6)).map((i) => (
        <div key={i.taskId} className="nx-pj-waitrow">
          <TeamGlyph code={subteams.find((s) => s.id === i.subteamId)?.code} size={14} />
          <button type="button" className="nx-pj-lnk nx-pj-plainlnk nx-cut" onClick={() => onTask(i.taskId)}>{i.title}</button>
          {i.ownerIds[0] && <Face name={personName(i.ownerIds[0])} size={18} />}
          <span className="nx-q nx-s12 nx-pj-right nx-num">{word(i.days)}</span>
        </div>
      ))}
    </Section>
  );
}

/** A column a week, in the subteams' hues. Weeks before the period are drawn faded and counted nowhere. */
function Weeks({ weeks, from, teams, codeOf, own, milestones, added, people, nameOf }: { added: boolean; people: boolean; nameOf: (id: string) => string; weeks: readonly { week: string; weekStart: string; completed: number; created: number; bySubteam: Record<string, number>; byPerson?: Record<string, number> }[]; from: string; teams: readonly { id: string; name: string }[] | null; codeOf: (id: string) => string | null; own: string | null; milestones: readonly { id: string; name: string; target_date: string }[] }) {
  const [box, size] = useSize<HTMLDivElement>();
  const H = 148;
  const top = Math.max(4, ...weeks.map((w) => Math.max(w.completed, w.created)));
  const W = size.w;
  const cw = weeks.length ? W / weeks.length : 0;
  const y = (n: number) => H - 22 - (n / top) * (H - 40);
  const steps = useMemo(() => [Math.ceil(top / 2), top], [top]);
  const every = Math.max(1, Math.ceil(54 / Math.max(1, cw)));
  return (
    <div ref={box} className="nx-pj-weeksbox">
      {W > 0 && (
        <svg width={W} height={H} role="img" aria-label={`Tasks done each week: ${weeks.map((w) => `${shortDay(w.weekStart)} ${w.completed}`).join(", ")}`}>
          {steps.map((s) => (
            <g key={s}>
              <line x1={0} x2={W} y1={y(s)} y2={y(s)} className="nx-pj-gridline" />
              <text x={W - 2} y={y(s) - 3} textAnchor="end" className="nx-pj-axis">{s}</text>
            </g>
          ))}
          <line x1={0} x2={W} y1={H - 22} y2={H - 22} className="nx-pj-base" />
          {weeks.map((w, i) => {
            const faded = w.weekStart < from;
            const bw = Math.min(40, Math.max(3, cw * 0.62));
            const x = i * cw + (cw - bw) / 2;
            let at = 0;
            const parts = people ? Object.entries(w.byPerson ?? {}).map(([id, n]) => ({ id, n: Number(n) })).filter((q) => q.n > 0) : teams ? teams.map((t) => ({ id: t.id, n: w.bySubteam[t.id] ?? 0 })).filter((p) => p.n > 0) : [{ id: "", n: w.completed }];
            const ms = milestones.find((m) => m.target_date.slice(0, 10) >= w.weekStart && m.target_date.slice(0, 10) < addWeek(w.weekStart));
            return (
              <g key={w.week} opacity={faded ? 0.35 : 1}>
                <title>{`Week of ${shortDay(w.weekStart)}: ${w.completed} done, ${w.created} added${parts.length > 1 || people ? `. ${parts.map((q) => `${people ? nameOf(q.id) : (teams?.find((x) => x.id === q.id)?.name ?? "")} ${q.n}`).join(", ")}` : ""}${ms ? `. ${ms.name}, ${shortDay(ms.target_date)}` : ""}`}</title>
                <rect x={i * cw} y={0} width={cw} height={H - 22} fill="transparent" />
                {parts.map((p) => {
                  const y1 = y(at + p.n);
                  const h = y(at) - y1;
                  at += p.n;
                  return <rect key={p.id} x={x} y={y1 + 0.5} width={bw} height={Math.max(1, h - 1)} rx={1.5} fill={people ? (p.id ? ownerTone(nameOf(p.id)) : "var(--nx-glyph)") : subteamColor(teams ? codeOf(p.id) : own, "solid")}><title>{people ? nameOf(p.id) : ""}</title></rect>;
                })}
                {w.created > 0 && <line x1={x - 3} x2={x + bw + 3} y1={y(w.created)} y2={y(w.created)} className="nx-pj-addedline" />}
                {ms && <path d={`M${i * cw + cw / 2} 1l5 5l-5 5l-5 -5z`} className="nx-pj-msmark" />}
                {i % every === 0 && <text x={i * cw + cw / 2} y={H - 7} textAnchor="middle" className="nx-pj-axis">{shortDay(w.weekStart)}</text>}
              </g>
            );
          })}
        </svg>
      )}
      <div className="nx-q nx-s12 nx-pj-key"><span><i className="nx-pj-kbar" /> done</span>{added ? <span><i className="nx-pj-kline2" /> added</span> : <span>The history does not keep what was added.</span>}</div>
    </div>
  );
}
const addWeek = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);
