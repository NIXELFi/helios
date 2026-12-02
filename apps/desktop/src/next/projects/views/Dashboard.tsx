import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { IconBoxMultiple, IconChevronLeft, IconChevronRight, IconPlus, IconTrash, IconX } from "@tabler/icons-react";
import type { CalendarEvent, Milestone, Subteam, TaskRow } from "@helios/pm-ui";
import { daysUntilDue } from "@helios/pm-ui";
import { usePmStore, selectIsAdmin, scopeTasksToSubteam, type CrossTeamRelation } from "@pm/lib/pmStore";
import { usePrimaryOnly } from "@pm/lib/primaryOnly";
import { STATUS_WORD, PRIORITY_WORD, TYPE_WORD } from "@pm/lib/labels";
import { useDashboardPhotos, type DashboardPhoto } from "@pm/lib/useDashboardPhotos";
import {
  GROUP_KEYS, GROUP_LABEL, HISTOGRAM_BUCKETS, HISTOGRAM_BUCKET_LABEL, HISTOGRAM_FIELDS, HISTOGRAM_FIELD_LABEL, METRIC_KEYS, METRIC_LABEL, TASK_SET_LABEL, WORKLOAD_MEASURE_LABEL,
  computeMetric, filterSet, groupTasks, nextEventDate, subteamStats, taskDateHistogram, workloadByOwner,
  type Bucket, type GroupKey, type HistogramBucketSize, type HistogramDateField, type HistogramResult, type MetricResult, type MetricKey, type TaskSet, type WorkloadMeasure,
} from "@pm/lib/dashboardMetrics";
import {
  DEFAULT_WINDOW_DAYS, DEADLINE_WINDOW_BOUNDS, EVENT_LIMIT_BOUNDS, SIZE_LABEL, WIDGET_KIND_META, WIDGET_SIZES,
  activeTab, addTab, addWidget, deleteTab, kindAvailable, moveWidget, removeWidget, renameTab, setActiveTab, updateWidget,
  type ChartKind, type CrossDirection, type DashboardConfig, type Widget, type WidgetKind, type WidgetSize,
} from "@pm/lib/dashboardSettings";
import { useSharedDashboardLayout, type SharedLayoutStatus } from "@pm/lib/useSharedDashboardLayout";
import { Button, Command, ConfirmDialog, Empty, Icon, NumberField, Popup, ToolButton, cx, dateText, subteamColor, useSize } from "../../kit";
import { Bar, Pick } from "../parts/Bar";
import { PRIORITY_TONE, STATUS_TONE, TYPE_TONE, ownerTone } from "../parts/tint";
import { TeamGlyph } from "../parts/TeamGlyph";
import { owns, isLate } from "../model/tasks";
import type { Scope } from "../place";
import { useUi } from "../state";
import { SeasonStage } from "../parts/SeasonStage";
import type { Work } from "../data";

/** Classic's tile names in plain words: no symbols, `late` as everywhere else. */
const METRIC_WORD: Partial<Record<MetricKey, string>> = { overdue: "Late", due_soon: "Due in 7 days", critical_open: "Open on the critical path" };
const plain = (t: string) => t.replace(/\s*[\u2014\u2013]\s*/g, ": ").replace(/\s*\u2026/g, "...").replace(/\u2264/g, "within").replace(/(\d+)\/(\d+)/, "$1 of $2");

/** How many of the six columns a tile of each size takes, by how wide the page is. */
const SPAN: Record<WidgetSize, number> = { sm: 2, md: 3, lg: 4, xl: 6 };
export function tileSpans(sizes: readonly WidgetSize[], width: number): number[] {
  const want = sizes.map((z) => (width > 0 && width < 760 ? 6 : width > 0 && width < 1100 ? (z === "xl" ? 6 : 3) : SPAN[z]));
  // A row that the next tile does not fit into is filled by the tile that ends it: no hole beside a tile.
  const out = [...want];
  let used = 0;
  let last = -1;
  want.forEach((n, i) => {
    if (used + n > 6) {
      if (last >= 0) out[last]! += 6 - used;
      used = 0;
    }
    used += n;
    last = i;
    if (used === 6) { used = 0; last = -1; }
  });
  if (last >= 0 && used < 6) out[last]! += 6 - used;
  return out;
}

/** A bucket's colour in the new look's palette: the same meaning as Classic's, the tokens of every other screen. */
function useBucketTone(): (by: GroupKey, b: { key: string; label: string; color: string }) => string {
  const subteams = usePmStore((s) => s.subteams);
  return (by, b) =>
    by === "status" ? (STATUS_TONE[b.key as keyof typeof STATUS_TONE] ?? b.color)
    : by === "priority" ? (PRIORITY_TONE[b.key as keyof typeof PRIORITY_TONE] ?? b.color)
    : by === "type" ? (TYPE_TONE[b.key] ?? b.color)
    : by === "subteam" ? subteamColor(subteams.find((x) => x.id === b.key)?.code, "solid")
    : by === "owner" ? (b.key === "__none__" ? "var(--nx-glyph)" : ownerTone(b.label))
    : b.key === "__none__" || b.key === "off" ? "var(--nx-glyph)" : b.color;
}
const dueWords = (days: number) => (days === 0 ? "today" : days > 0 ? String(days) : `${-days} late`);
const TONE: Record<MetricResult["tone"], string> = { neutral: "var(--nx-ink)", good: "var(--nx-ok)", warn: "var(--nx-tr-tps)", bad: "var(--nx-red)" };

/**
 * Classic's Dashboard: tabs of tiles that the team shares. The layout is read and
 * written by the same hook, in the same shape, as Classic's, so both looks show
 * one layout. Customize is for those with the right in this scope.
 */
export const Dashboard = memo(function Dashboard({ scope, work, subteam, title, onTask, onMilestone }: { scope: Scope; work: Work; subteam: Subteam | null; title: string; onTask: (id: string) => void; onMilestone: (m: Milestone) => void }) {
  const tasks = usePmStore((s) => s.tasks);
  const deps = usePmStore((s) => s.dependencies);
  const allEvents = usePmStore((s) => s.events);
  const me = usePmStore((s) => s.currentUserId);
  const isAdmin = usePmStore(selectIsAdmin);
  const [primaryOnly, setPrimaryOnly] = usePrimaryOnly();
  const isSubteamScope = subteam !== null;
  const { config, setConfig, canEdit, status, retry } = useSharedDashboardLayout({ subteamId: subteam?.id ?? null, teamSlug: subteam?.slug ?? null, isSubteamScope });
  const [editing, setEditing] = useState(false);
  useEffect(() => { if (!canEdit) setEditing(false); }, [canEdit]);
  const tab = activeTab(config);
  const toneOf = useBucketTone();
  const [grid, gridSize] = useSize<HTMLDivElement>();

  const scoped = useMemo(() => {
    if (subteam) return scopeTasksToSubteam(tasks, deps, subteam.id, primaryOnly);
    const all = scope.kind === "mine" ? tasks.filter((t) => owns(t, me)) : scope.kind === "late" ? tasks.filter((t) => isLate(t, work.today)) : tasks;
    return all.map((task) => ({ task, relation: "owned" as CrossTeamRelation, bridgeTaskIds: [] as string[] }));
  }, [tasks, deps, subteam, primaryOnly, scope.kind, me, work.today]);
  const owned = useMemo(() => scoped.filter((r) => r.relation === "owned").map((r) => r.task), [scoped]);
  const prereq = useMemo(() => scoped.filter((r) => r.relation === "prerequisite_of_team"), [scoped]);
  const dependents = useMemo(() => scoped.filter((r) => r.relation === "dependent_on_team"), [scoped]);
  const events = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const list = subteam ? allEvents.filter((e) => e.all_subteams || e.subteam_ids.includes(subteam.id)) : allEvents;
    return list.map((e) => ({ e, when: nextEventDate(e, today) })).filter((x): x is { e: CalendarEvent; when: Date } => x.when !== null).sort((a, b) => a.when.getTime() - b.when.getTime());
  }, [allEvents, subteam]);

  const body = (w: Widget): ReactNode => {
    switch (w.kind) {
      case "metric": return <MetricTile r={computeMetric(owned, w.metric)} />;
      case "breakdown": {
        const g = groupTasks(filterSet(owned, w.set, w.windowDays), w.groupBy);
        const total = g.total;
        // One name for a thing: Classic's status names and the spelled-out type names, everywhere.
        const buckets = g.buckets.map((b) => ({ ...b, color: toneOf(w.groupBy, b), label: w.groupBy === "status" && b.key in STATUS_WORD ? STATUS_WORD[b.key as keyof typeof STATUS_WORD] : w.groupBy === "type" && b.key in TYPE_WORD ? TYPE_WORD[b.key as keyof typeof TYPE_WORD] : w.groupBy === "owner" && b.key === "__none__" ? "No owner" : b.label }));
        if (!total) return <p className="nx-q">No tasks in this set.</p>;
        return w.chart === "donut" ? <Donut buckets={buckets} total={total} /> : <Bars buckets={buckets} total={total} />;
      }
      case "deadlines": return <Deadlines owned={owned} windowDays={w.windowDays} allTeams={!subteam} onTask={onTask} />;
      case "events": return <Events rows={events.slice(0, w.limit)} />;
      case "cross": return <Cross rows={w.direction === "prereq" ? prereq : dependents} empty={w.direction === "prereq" ? "Nothing here waits on another subteam." : "No other subteam waits on this one."} onTask={onTask} />;
      case "workload": {
        const { rows, max } = workloadByOwner(filterSet(owned, w.set, w.windowDays), w.measure);
        return rows.length ? <Load rows={rows.map((r) => ({ ...r, label: r.key === "__none__" ? "No owner" : r.label, color: r.key === "__none__" ? "var(--nx-glyph)" : ownerTone(r.label) }))} max={max} measure={w.measure} /> : <p className="nx-q">Nobody carries any of these.</p>;
      }
      case "histogram": {
        const r = taskDateHistogram(filterSet(owned, w.set, DEFAULT_WINDOW_DAYS), w.field, w.bucket);
        return r.total ? <Histogram r={r} /> : <p className="nx-q">No {HISTOGRAM_FIELD_LABEL[w.field].toLowerCase()}s to chart.</p>;
      }
      case "subteam_table": return <SubteamTable stats={subteamStats(owned)} />;
      case "photos": return <Photos subteamId={subteam?.id ?? null} />;
    }
  };
  const widgetTitle = (w: Widget): string => {
    switch (w.kind) {
      case "metric": return METRIC_WORD[w.metric] ?? METRIC_LABEL[w.metric];
      case "breakdown": return `By ${GROUP_LABEL[w.groupBy].toLowerCase().replace(/\bmrl\b/, "MRL")}`;
      case "deadlines": return "Upcoming deadlines";
      case "events": return "Upcoming events";
      case "cross": return w.direction === "prereq" ? "Waiting on other subteams" : "Other subteams waiting on this one";
      case "workload": return `Workload, ${WORKLOAD_MEASURE_LABEL[w.measure].toLowerCase()}`;
      case "histogram": return `${HISTOGRAM_FIELD_LABEL[w.field]} histogram`;
      case "subteam_table": return "Subteam comparison";
      case "photos": return "Photos";
    }
  };
  const spans = useMemo(() => tileSpans(tab.widgets.map((w) => w.size), gridSize.w), [tab.widgets, gridSize.w]);
  const kinds = (Object.keys(WIDGET_KIND_META) as WidgetKind[]).filter((k) => kindAvailable(k, isSubteamScope));
  const first = config.tabs[0]?.id === tab.id;

  return (
    <div className="nx-pj-dash nx-scroll" data-t="dashboard">
      <Bar
        label="Dashboard"
        testId="dashboard-bar"
        right={
          <>
            <SyncBadge status={status} onRetry={retry} />
            {!subteam && scope.kind === "car" && isAdmin && <Command testId="subsystems" onClick={() => useUi.getState().showSheet({ kind: "subsystems" })}>Subsystems...</Command>}
            {canEdit && <Command aria-pressed={editing} testId="customize" onClick={() => setEditing((v) => !v)}>{editing ? "Done" : "Customize"}</Command>}
          </>
        }
      >
        <Tabs config={config} editing={editing} canEdit={canEdit}
          onSelect={(id) => setConfig((c) => setActiveTab(c, id))}
          onAdd={() => { setConfig((c) => addTab(c, `Tab ${c.tabs.length + 1}`)); setEditing(true); }}
          onRename={(id, name) => setConfig((c) => renameTab(c, id, name))}
          onDelete={(id) => setConfig((c) => deleteTab(c, id))} />
        {isSubteamScope && <Pick name="Shared tasks" testId="filter-led" on={primaryOnly} value={primaryOnly ? `Led by ${subteam.name}` : "Led or shared"} items={() => [{ label: `Every task ${subteam.name} is on`, checked: !primaryOnly, run: () => setPrimaryOnly(false) }, { label: `Only tasks led by ${subteam.name}`, checked: primaryOnly, run: () => setPrimaryOnly(true) }]} />}
      </Bar>
      {first && !editing && <div className="nx-pj-dashseason"><SeasonStage work={work} name={subteam ? title : scope.kind === "mine" ? "Your list" : "The team"} folded={false} onMilestone={onMilestone} /></div>}
      {editing && (
        <div className="nx-pj-addbar" role="group" aria-label="Add a tile">
          <span className="nx-q">Add a tile</span>
          {kinds.map((k) => <Button key={k} small icon={IconPlus} tip={plain(WIDGET_KIND_META[k].blurb)} onClick={() => setConfig((c) => addWidget(c, k))}>{WIDGET_KIND_META[k].label}</Button>)}
        </div>
      )}
      {tab.widgets.length === 0 ? (
        <Empty action={!editing && canEdit ? <Button onClick={() => setEditing(true)}>Add tiles</Button> : undefined}>{editing ? "This tab is empty. Add a tile from the row above." : canEdit ? "This tab is empty." : "This tab is empty. A lead or an exec can add tiles to it."}</Empty>
      ) : (
        <div className="nx-pj-tiles6" ref={grid}>
          {tab.widgets.map((w, i) => (
            <section key={w.id} className={cx("nx-pj-widget", w.kind === "metric" && "nx-pj-kpi")} data-size={w.size} style={{ gridColumn: `span ${spans[i] ?? 6}` }} data-editing={editing || undefined} aria-label={widgetTitle(w)}>
              <header className="nx-pj-widgethead">
                <h3 className="nx-b6 nx-cut">{widgetTitle(w)}</h3>
                {editing && (
                  <span className="nx-pj-widgetacts">
                    <ToolButton icon={IconChevronLeft} size={14} label="Move earlier" why={i === 0 ? "It is first" : null} onClick={() => setConfig((c) => moveWidget(c, w.id, -1))} />
                    <ToolButton icon={IconChevronRight} size={14} label="Move later" why={i === tab.widgets.length - 1 ? "It is last" : null} onClick={() => setConfig((c) => moveWidget(c, w.id, 1))} />
                    <ToolButton icon={IconTrash} size={14} label="Remove tile" onClick={() => setConfig((c) => removeWidget(c, w.id))} />
                  </span>
                )}
              </header>
              {editing && <Config w={w} onUpdate={(p) => setConfig((c) => updateWidget(c, w.id, p))} />}
              {body(w)}
            </section>
          ))}
        </div>
      )}
    </div>
  );
});

/* ---------- tabs ---------- */

function Tabs({ config, editing, canEdit, onSelect, onAdd, onRename, onDelete }: { config: DashboardConfig; editing: boolean; canEdit: boolean; onSelect: (id: string) => void; onAdd: () => void; onRename: (id: string, name: string) => void; onDelete: (id: string) => void }) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [del, setDel] = useState<{ id: string; name: string } | null>(null);
  const commit = () => { if (renaming) onRename(renaming, draft); setRenaming(null); };
  return (
    <div className="nx-pj-tabs" role="tablist" aria-label="Dashboard tabs">
      {config.tabs.map((t) => {
        const on = t.id === config.activeTabId;
        return (
          <span key={t.id} className="nx-pj-tabwrap">
            {renaming === t.id ? (
              <input autoFocus className="nx-pj-tabinput" aria-label="Tab name" value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); if (e.key === "Escape") setRenaming(null); }} />
            ) : (
              <button type="button" role="tab" aria-selected={on} className="nx-pj-tab" data-tip={editing && canEdit ? "Double click to rename" : undefined} onClick={() => onSelect(t.id)} onDoubleClick={canEdit ? () => { setRenaming(t.id); setDraft(t.name); } : undefined}>{t.name}</button>
            )}
            {editing && config.tabs.length > 1 && renaming !== t.id && <ToolButton icon={IconX} size={12} label={`Delete tab ${t.name}`} onClick={() => setDel({ id: t.id, name: t.name })} />}
          </span>
        );
      })}
      {canEdit && <button type="button" className="nx-pj-tab nx-pj-tabnew" aria-label="New tab" onClick={onAdd}><Icon as={IconPlus} size={14} />New</button>}
      {del && <ConfirmDialog title={`Delete the tab ${del.name}?`} confirm="Delete tab" onClose={() => setDel(null)} destructive onConfirm={() => { onDelete(del.id); setDel(null); }}>The tiles on it go too, for everyone.</ConfirmDialog>}
    </div>
  );
}

function SyncBadge({ status, onRetry }: { status: SharedLayoutStatus; onRetry: () => void }) {
  if (status === "saving") return <span className="nx-q nx-s12" role="status">Saving layout...</span>;
  if (status === "offline") return <span className="nx-q nx-s12" role="status" data-tip="The server could not be reached. This is the last layout this computer saw.">Offline copy</span>;
  if (status === "save_error") return <span className="nx-s12" role="alert"><b className="nx-b6 nx-danger">Layout not saved.</b> <Command onClick={onRetry}>Retry</Command></span>;
  return null;
}

/* ---------- tile settings ---------- */

function Config({ w, onUpdate }: { w: Widget; onUpdate: (p: (w: Widget) => Widget) => void }) {
  const sets = (Object.keys(TASK_SET_LABEL) as TaskSet[]).map((s) => ({ id: s, label: TASK_SET_LABEL[s] }));
  const L = (label: string, c: ReactNode) => <label className="nx-pj-cfg"><span className="nx-q nx-s12">{label}</span>{c}</label>;
  return (
    <div className="nx-pj-cfgbar">
      {w.kind === "breakdown" && <>
        {L("By", <Popup small label="Group by" width={130} value={w.groupBy} options={GROUP_KEYS.map((g) => ({ id: g, label: GROUP_LABEL[g] }))} onChange={(v) => onUpdate((x) => (x.kind === "breakdown" ? { ...x, groupBy: v as GroupKey } : x))} />)}
        {L("Chart", <Popup small label="Chart" width={96} value={w.chart} options={[{ id: "donut", label: "Donut" }, { id: "bar", label: "Bars" }]} onChange={(v) => onUpdate((x) => (x.kind === "breakdown" ? { ...x, chart: v as ChartKind } : x))} />)}
        {L("Set", <Popup small label="Set" width={176} value={w.set} options={sets} onChange={(v) => onUpdate((x) => (x.kind === "breakdown" ? { ...x, set: v } : x))} />)}
      </>}
      {w.kind === "metric" && L("Metric", <Popup small label="Metric" width={200} value={w.metric} options={METRIC_KEYS.map((m) => ({ id: m, label: METRIC_WORD[m] ?? METRIC_LABEL[m] }))} onChange={(v) => onUpdate((x) => (x.kind === "metric" ? { ...x, metric: v as MetricKey } : x))} />)}
      {w.kind === "cross" && L("Direction", <Popup small label="Direction" width={130} value={w.direction} options={[{ id: "prereq", label: "Prerequisites" }, { id: "dependent", label: "Dependents" }]} onChange={(v) => onUpdate((x) => (x.kind === "cross" ? { ...x, direction: v as CrossDirection } : x))} />)}
      {w.kind === "workload" && <>
        {L("Measure", <Popup small label="Measure" width={120} value={w.measure} options={(Object.keys(WORKLOAD_MEASURE_LABEL) as WorkloadMeasure[]).map((m) => ({ id: m, label: WORKLOAD_MEASURE_LABEL[m] }))} onChange={(v) => onUpdate((x) => (x.kind === "workload" ? { ...x, measure: v as WorkloadMeasure } : x))} />)}
        {L("Set", <Popup small label="Set" width={176} value={w.set} options={sets} onChange={(v) => onUpdate((x) => (x.kind === "workload" ? { ...x, set: v } : x))} />)}
      </>}
      {w.kind === "histogram" && <>
        {L("By", <Popup small label="Date field" width={96} value={w.field} options={HISTOGRAM_FIELDS.map((f) => ({ id: f, label: HISTOGRAM_FIELD_LABEL[f] }))} onChange={(v) => onUpdate((x) => (x.kind === "histogram" ? { ...x, field: v as HistogramDateField } : x))} />)}
        {L("Buckets", <Popup small label="Bucket size" width={96} value={w.bucket} options={HISTOGRAM_BUCKETS.map((b) => ({ id: b, label: HISTOGRAM_BUCKET_LABEL[b] }))} onChange={(v) => onUpdate((x) => (x.kind === "histogram" ? { ...x, bucket: v as HistogramBucketSize } : x))} />)}
        {L("Set", <Popup small label="Set" width={176} value={w.set} options={sets} onChange={(v) => onUpdate((x) => (x.kind === "histogram" ? { ...x, set: v } : x))} />)}
      </>}
      {w.kind === "deadlines" && L("Window", <NumberField small label="Window in days" unit="days" value={w.windowDays} min={DEADLINE_WINDOW_BOUNDS.min} max={DEADLINE_WINDOW_BOUNDS.max} width={92} onCommit={(n) => n !== null && onUpdate((x) => (x.kind === "deadlines" ? { ...x, windowDays: n } : x))} />)}
      {w.kind === "events" && L("Events", <NumberField small label="Events shown" value={w.limit} min={EVENT_LIMIT_BOUNDS.min} max={EVENT_LIMIT_BOUNDS.max} width={72} onCommit={(n) => n !== null && onUpdate((x) => (x.kind === "events" ? { ...x, limit: n } : x))} />)}
      {L("Size", <Popup small label="Size" width={92} value={w.size} options={WIDGET_SIZES.map((s) => ({ id: s, label: SIZE_LABEL[s] }))} onChange={(v) => onUpdate((x) => ({ ...x, size: v as WidgetSize }) as Widget)} />)}
    </div>
  );
}

/* ---------- tiles ---------- */

function MetricTile({ r }: { r: MetricResult }) {
  return (
    <div className="nx-pj-metric">
      <span className="nx-pj-metricn nx-num" style={{ color: TONE[r.tone] }}>{r.value}</span>
      {r.sub && <span className="nx-q nx-s12">{plain(r.sub)}</span>}
      {r.ratio !== null && <span className="nx-pj-ratio" aria-hidden><i style={{ width: `${Math.round(r.ratio * 100)}%`, background: TONE[r.tone] === TONE.neutral ? "var(--nx-ink2)" : TONE[r.tone] }} /></span>}
    </div>
  );
}

function Donut({ buckets, total }: { buckets: Bucket[]; total: number }) {
  const size = 124;
  const stroke = 20;
  const r = (size - stroke) / 2;
  const C = 2 * Math.PI * r;
  let acc = 0;
  return (
    <div className="nx-pj-donut">
      <div className="nx-pj-donutbox" style={{ width: size, height: size }}>
        <svg width={size} height={size} role="img" aria-label={buckets.map((b) => `${b.label} ${b.count}`).join(", ")}>
          {buckets.map((b) => {
            const frac = b.count / total;
            const el = <circle key={b.key} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={b.color} strokeWidth={stroke} strokeDasharray={`${frac * C} ${C - frac * C}`} strokeDashoffset={-acc * C} transform={`rotate(-90 ${size / 2} ${size / 2})`} />;
            acc += frac;
            return el;
          })}
        </svg>
        <span className="nx-pj-donutn"><b className="nx-num nx-b6">{total}</b><span className="nx-q nx-s12">tasks</span></span>
      </div>
      <ul className="nx-pj-legend">
        {buckets.map((b) => <li key={b.key}><i className="nx-pj-dot" style={{ background: b.color }} aria-hidden /><span className="nx-q nx-cut">{b.label}</span><span className="nx-num">{Math.round((b.count / total) * 100)}%</span></li>)}
      </ul>
    </div>
  );
}

function Bars({ buckets, total }: { buckets: Bucket[]; total: number }) {
  const max = buckets.reduce((m, b) => Math.max(m, b.count), 0);
  return (
    <ul className="nx-pj-bars">
      {buckets.map((b) => (
        <li key={b.key}>
          <span className="nx-pj-barlabel"><i className="nx-pj-dot" style={{ background: b.color }} aria-hidden /><span className="nx-q nx-cut">{b.label}</span></span>
          <span className="nx-pj-bartrack"><i style={{ width: `${max ? (b.count / max) * 100 : 0}%`, background: b.color }} /></span>
          <span className="nx-num nx-pj-barn">{b.count}<span className="nx-q"> {Math.round((b.count / total) * 100)}%</span></span>
        </li>
      ))}
    </ul>
  );
}

function Histogram({ r }: { r: HistogramResult }) {
  const max = r.bars.reduce((m, b) => Math.max(m, b.count), 0);
  return (
    <div className="nx-pj-histo">
      <div className="nx-pj-histbars">
        {r.bars.map((b) => (
          <div key={b.key} data-tip={`${b.label}: ${b.count}`} className="nx-pj-histcol">
            <span className="nx-num nx-q nx-s11">{b.count || ""}</span>
            <i style={{ height: `${max ? Math.max(b.count > 0 ? 3 : 0, (b.count / max) * 100) : 0}%` }} />
          </div>
        ))}
      </div>
      <div className="nx-pj-histfoot nx-q nx-s12"><span className="nx-cut">{r.bars[0]?.label}</span><span>{r.granularity}</span><span className="nx-cut">{r.bars[r.bars.length - 1]?.label}</span></div>
      {r.undated > 0 && <span className="nx-q nx-s12">{r.undated} undated, left out</span>}
    </div>
  );
}

function Load({ rows, max, measure }: { rows: { key: string; label: string; color: string; value: number }[]; max: number; measure: WorkloadMeasure }) {
  return (
    <ul className="nx-pj-bars">
      {rows.map((r) => (
        <li key={r.key}>
          <span className="nx-pj-barlabel"><i className="nx-pj-dot" style={{ background: r.color }} aria-hidden /><span className="nx-q nx-cut">{r.label}</span></span>
          <span className="nx-pj-bartrack"><i style={{ width: `${max ? (r.value / max) * 100 : 0}%`, background: r.color }} /></span>
          <span className="nx-num nx-pj-barn">{measure === "estimate" ? `${r.value} d` : r.value}</span>
        </li>
      ))}
    </ul>
  );
}

function Deadlines({ owned, windowDays, allTeams, onTask }: { owned: TaskRow[]; windowDays: number; allTeams: boolean; onTask: (id: string) => void }) {
  const rows = useMemo(() => owned.filter((t) => t.status !== "done").map((t) => ({ t, d: daysUntilDue(t.due_date) })).filter((x): x is { t: TaskRow; d: number } => x.d !== null && x.d <= windowDays).sort((a, b) => a.d - b.d), [owned, windowDays]);
  if (!rows.length) return <p className="nx-q">Nothing due in the next {windowDays} days.</p>;
  return (
    <div className="nx-pj-dtable" role="table" aria-label="Upcoming deadlines">
      <div className="nx-pj-minihead nx-q nx-s12" role="row"><span role="columnheader">Task</span><span role="columnheader">Status</span><span role="columnheader" className="nx-end">Days</span><span role="columnheader">Priority</span><span role="columnheader">Owner</span><span role="columnheader">Type</span><span role="columnheader">{allTeams ? "Subteam" : "Subsystem"}</span></div>
      {rows.map(({ t, d }) => (
        <button key={t.id} type="button" role="row" className="nx-pj-minirow" onClick={() => onTask(t.id)}>
          <span className="nx-cut" role="cell">{t.title}</span>
          <span role="cell"><span className="nx-pj-pill" data-st={t.status}><i />{STATUS_WORD[t.status]}</span></span>
          <span role="cell" className={cx("nx-num nx-end", d < 0 && "nx-b6")}>{dueWords(d)}</span>
          <span role="cell"><span className="nx-pj-pill" data-pr={t.priority}>{PRIORITY_WORD[t.priority]}</span></span>
          <span role="cell" className="nx-q nx-cut">{t.owner?.name ?? "No owner"}</span>
          <span role="cell"><span className="nx-pj-pill" data-type={t.type}>{TYPE_WORD[t.type]}</span></span>
          <span role="cell" className="nx-pj-minicell">{allTeams ? <><TeamGlyph code={t.subteam.code} size={14} /><span className="nx-cut">{t.subteam.name}</span></> : (t.subsystem?.name ? <span className="nx-cut">{t.subsystem.name}</span> : <span className="nx-q">None</span>)}</span>
        </button>
      ))}
    </div>
  );
}

function Events({ rows }: { rows: { e: CalendarEvent; when: Date }[] }) {
  if (!rows.length) return <p className="nx-q">Nothing scheduled.</p>;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return (
    <ul className="nx-pj-bars nx-pj-events">
      {rows.map(({ e, when }) => {
        const days = Math.round((new Date(when.getFullYear(), when.getMonth(), when.getDate()).getTime() - today.getTime()) / 86400000);
        return <li key={`${e.id}-${when.toISOString()}`}><span className="nx-cut">{e.title}</span><span className="nx-q nx-num">{dateText(when)}</span><span className={cx("nx-num nx-pj-evin", days <= 14 ? "nx-b6" : "nx-q")}>{days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`}</span></li>;
      })}
    </ul>
  );
}

function Cross({ rows, empty, onTask }: { rows: { task: TaskRow; relation: CrossTeamRelation }[]; empty: string; onTask: (id: string) => void }) {
  if (!rows.length) return <p className="nx-q">{empty}</p>;
  return (
    <ul className="nx-pj-cross">
      {rows.map((r) => <li key={r.task.id}><button type="button" onClick={() => onTask(r.task.id)}><i className="nx-pj-dot" data-st={r.task.status} aria-hidden /><span className="nx-cut">{r.task.title}</span><span className="nx-q nx-s12">{r.task.subteam.code}</span></button></li>)}
    </ul>
  );
}

function SubteamTable({ stats }: { stats: ReturnType<typeof subteamStats> }) {
  if (!stats.length) return <p className="nx-q">No tasks.</p>;
  return (
    <div className="nx-pj-dtable nx-pj-subtable" role="table" aria-label="Subteam comparison">
      <div className="nx-pj-minihead nx-q nx-s12" role="row"><span>Subteam</span><span className="nx-end">Total</span><span className="nx-end">Open</span><span className="nx-end">Late</span><span>Done</span></div>
      {stats.map((s) => (
        <div key={s.id} className="nx-pj-minirow" role="row">
          <span className="nx-pj-minicell"><TeamGlyph code={s.code} size={14} /><span className="nx-cut">{s.name}</span></span>
          <span className="nx-num nx-end">{s.total}</span><span className="nx-num nx-end">{s.open}</span>
          <span className={cx("nx-num nx-end", s.overdue ? "nx-b6" : "nx-q")}>{s.overdue}</span>
          <span className="nx-pj-comp"><span className="nx-pj-bartrack"><i style={{ width: `${Math.round(s.completion * 100)}%`, background: "var(--nx-ok)" }} /></span><span className="nx-q nx-num">{Math.round(s.completion * 100)}%</span></span>
        </div>
      ))}
    </div>
  );
}

function Photos({ subteamId }: { subteamId: string | null }) {
  const { loading, error, photos, canManage, uploading, upload, remove } = useDashboardPhotos(subteamId);
  const file = useRef<HTMLInputElement>(null);
  const [del, setDel] = useState<DashboardPhoto | null>(null);
  return (
    <div className="nx-pj-photos">
      {canManage && (
        <div>
          <Button small icon={IconPlus} busy={uploading} onClick={() => file.current?.click()}>{uploading ? "Uploading" : "Add photo"}</Button>
          <input ref={file} type="file" accept="image/*" hidden aria-label="Choose a photo" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(f); }} />
        </div>
      )}
      {error && <p className="nx-danger" role="alert">{error}</p>}
      {loading ? <p className="nx-q">Loading photos</p> : photos.length === 0 ? <p className="nx-q">No photos yet.</p> : (
        <ul className="nx-pj-photogrid">
          {photos.map((p) => (
            <li key={p.id}>
              <div className="nx-pj-photo">
                {p.url ? <img src={p.url} alt={p.caption ?? "Dashboard photo"} loading="lazy" /> : <span className="nx-q nx-s12">Unavailable</span>}
                {canManage && <span className="nx-pj-photox"><ToolButton icon={IconX} size={12} label="Remove photo" onClick={() => setDel(p)} /></span>}
              </div>
              {p.caption && <span className="nx-q nx-s12 nx-cut">{p.caption}</span>}
            </li>
          ))}
        </ul>
      )}
      {del && <ConfirmDialog title="Remove this photo?" confirm="Remove" onClose={() => setDel(null)} destructive onConfirm={() => { void remove(del); setDel(null); }}>It is gone for everyone.</ConfirmDialog>}
    </div>
  );
}

