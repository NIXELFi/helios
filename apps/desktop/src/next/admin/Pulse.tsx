import { useEffect, useMemo, useRef, useState, type KeyboardEvent as RKeyboardEvent } from "react";
import { IconBug } from "@tabler/icons-react";
import { usePulse, type PulseState } from "../../modules/org/pulse/usePulse";
import {
  DOW_LABELS, GROWTH_METRICS, WORK_SOURCES, formatBytes, formatCount, formatMetric, lastDays, mean, niceMax, personLabel, rolling7, shortDay, toHeatGrid, toPoints, type GrowthMetric, type RangeDays,
} from "../../modules/org/pulse/pulse-lib";
import type { OpsDay } from "../../modules/org/pulse/types";
import { Button, Command, ErrorBlock, Face, Icon, LoadingRows, Mark, Popup, Section, SubteamGlyph, count, dateText, plural, subteamColor, timeText, useSize } from "../kit";
import { useAdmin } from "./data";
import { isQuiet, localDay, say } from "./model";

export type Metric = "active_users" | GrowthMetric | "users_new" | "notify_sent" | "db_bytes";
const METRICS: { id: Metric; label: string; bars: boolean }[] = [
  { id: "active_users", label: "People each day", bars: true },
  ...GROWTH_METRICS.map((g) => ({ id: g.key as Metric, label: g.key === "content_bytes" ? "Content in the vaults" : g.label, bars: false })),
  { id: "users_new", label: "New accounts", bars: true },
  { id: "notify_sent", label: "Notifications sent", bars: true },
  { id: "db_bytes", label: "Database size", bars: false },
];
export const fmt = (m: Metric, v: number): string => (m === "db_bytes" || m === "content_bytes" ? formatBytes(v) : m === "users_total" || m === "files_total" || m === "versions_total" ? formatMetric(m, v) : count(Math.round(v)));

export interface PulseProps {
  range: RangeDays;
  games: boolean;
  details: boolean;
  onPerson: (id: string) => void;
  onSubteam: (id: string) => void;
  onReports: () => void;
  newReports: number | null;
  publish: (s: PulseShare) => void;
}
/** What the toolbar needs of it. */
export type PulseShare = Pick<PulseState, "refreshedAt" | "loading" | "refresh">;

/** The server's own numbers. What fails later keeps the last ones and says so. */
export function Pulse(p: PulseProps) {
  const pulse = usePulse();
  const { publish } = p;
  const { refreshedAt, loading, refresh } = pulse;
  useEffect(() => publish({ refreshedAt, loading, refresh }), [refreshedAt, loading, refresh, publish]);
  const ov = pulse.overview;
  if (!ov) return <div className="nx-ad-main">{pulse.error ? <ErrorBlock page detail={say(pulse.error)} onRetry={pulse.refresh}>Pulse did not load.</ErrorBlock> : <LoadingRows rows={18} label="Counting" />}</div>;
  return (
    <div className="nx-ad-g" data-details={p.details} style={p.details ? { gridTemplateColumns: "minmax(0,1fr) var(--nx-ad-w)" } : undefined}>
      <div className="nx-ad-pulse nx-scroll" data-pane tabIndex={-1}>
        {pulse.error && <div className="nx-ad-line nx-ad-bad" role="alert"><span className="nx-cut">Reading it again failed. {say(pulse.error)} {pulse.refreshedAt ? `These are from ${timeText(pulse.refreshedAt)}.` : ""}</span><Button small onClick={pulse.refresh}>Try again</Button></div>}
        <Head pulse={pulse} />
        <Chart pulse={pulse} range={p.range} games={p.games} />
        <div className="nx-ad-two">
          <Heat pulse={pulse} games={p.games} />
          <ByTeam pulse={pulse} onSubteam={p.onSubteam} />
        </div>
        <Who pulse={pulse} games={p.games} onPerson={p.onPerson} />
      </div>
      {p.details && <Side pulse={pulse} {...p} />}
    </div>
  );
}

function Head({ pulse }: { pulse: PulseState }) {
  const ov = pulse.overview!;
  const total = ov.today.users_total;
  // The same weekday, over the last eight weeks.
  const dow = new Date().getUTCDay();
  const same = pulse.series.slice(0, -1).filter((d) => new Date(`${d.day}T00:00:00Z`).getUTCDay() === dow).slice(-8).map((d) => d.active_users);
  const wd = new Date(`${ov.today.day}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
  return (
    <div className="nx-ad-pulsehead">
      <h1 className="nx-h-big">{count(ov.online_now)} here now</h1>
      <p className="nx-q">{count(ov.today.active_users)} so far today, of {count(total)}.{same.length >= 4 ? ` A ${wd} is usually ${Math.round(mean(same))}.` : ""} {count(ov.active_7d)} this week, {count(ov.active_30d)} in 30 days. Days run on UTC.</p>
    </div>
  );
}

interface Geo { x0: number; x1: number; bw: number; y0: number; y1: number; h: number; rows: { y: number; key: keyof OpsDay; max: number; label: string }[] }
const ROW = 40;

function Chart({ pulse, range, games }: { pulse: PulseState; range: RangeDays; games: boolean }) {
  const [box, size] = useSize<HTMLDivElement>();
  const [metric, setMetric] = useState<Metric>("active_users");
  const [hi, setHi] = useState<number | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const days = useMemo(() => lastDays(pulse.series, range), [pulse.series, range]);
  const m = METRICS.find((x) => x.id === metric)!;
  const W = Math.max(420, size.w);
  const n = days.length;

  const view = useMemo(() => {
    if (!n) return null;
    const pts = toPoints(days, metric as keyof OpsDay);
    const avg = m.bars && n >= 7 ? rolling7(toPoints(lastDays(pulse.series, range + 6), metric as keyof OpsDay)).slice(-n) : null;
    const vals = pts.map((q) => q.value);
    const lo = m.bars ? 0 : Math.min(...vals);
    const hiV = Math.max(...vals, 1);
    // A growing total is drawn from near its own floor; a count is drawn from zero.
    const floor = m.bars ? 0 : Math.max(0, lo - (hiV - lo || hiV * 0.02) * 0.4);
    const top = m.bars ? niceMax(hiV) : hiV + (hiV - floor) * 0.1;
    const rows: Geo["rows"] = ([["vault_actions", "Vault"], ["pm_actions", "Projects"], ["users_new", "New accounts"], ...(games ? [["games_plays", "Games"]] : [])] as [keyof OpsDay, string][]).map(([key, label], i) => ({ key, label, y: 232 + i * (ROW + 14), max: Math.max(1, ...days.map((d) => Number(d[key]))) }));
    const geo: Geo = { x0: 52, x1: W - 96, bw: (W - 96 - 52) / n, y0: 28, y1: 204, h: 232 + rows.length * (ROW + 14) + 16, rows };
    const sy = (v: number) => geo.y1 - ((v - floor) / (top - floor || 1)) * (geo.y1 - geo.y0);
    const ticks = m.bars ? [0, top / 2, top].filter((v) => Number.isInteger(v) || v === 0 || v >= 1) : [floor, (floor + top) / 2, top];
    const x = (i: number) => geo.x0 + geo.bw * (i + 0.5);
    const dates = days.map((d, i) => ({ d, i })).filter(({ d, i }) => (range === 365 ? d.day.endsWith("-01") : range === 30 ? i % 7 === 1 : /-(01|15)$/.test(d.day)));
    return { pts, avg, geo, sy, ticks, x, dates };
  }, [days, metric, m.bars, n, W, games, pulse.series, range]);

  if (!view) return <p className="nx-q nx-ad-pad">No days are counted yet.</p>;
  const { pts, avg, geo, sy, ticks, x, dates } = view;
  const at = hi === null ? null : Math.max(0, Math.min(n - 1, hi));
  const cur = at === null ? n - 1 : at;
  const move = (clientX: number) => {
    const r = svg.current?.getBoundingClientRect();
    if (r) setHi(Math.max(0, Math.min(n - 1, Math.floor((clientX - r.left - geo.x0) / geo.bw))));
  };
  const onKey = (e: RKeyboardEvent) => {
    const d = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    if (e.key === "Escape" && hi !== null) { setHi(null); e.stopPropagation(); return; }
    if (e.key === "Home") setHi(0);
    else if (e.key === "End") setHi(n - 1);
    else if (d) setHi(Math.max(0, Math.min(n - 1, cur + d)));
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const tip = at === null ? "" : `${fmt(metric, pts[at]!.value)}${m.bars && metric === "active_users" ? " people" : ""}, ${shortDay(days[at]!.day)}`;
  const tw = tip.length * 7 + 18;
  const tx = at === null ? 0 : Math.max(geo.x0, Math.min(geo.x1 - tw, x(at) - tw / 2));
  const live = (i: number) => i === n - 1 && pulse.overview?.today.day === days[i]!.day;
  return (
    <div ref={box} className="nx-ad-chart">
      <div className="nx-ad-charthead"><Popup small label="Chart" value={metric} options={METRICS.map((x2) => ({ id: x2.id, label: x2.label }))} onChange={setMetric} />{!m.bars && n > 1 && <span className="nx-q">{pts[n - 1]!.value >= pts[0]!.value ? "+" : "-"}{fmt(metric, Math.abs(pts[n - 1]!.value - pts[0]!.value))} since {shortDay(days[0]!.day)}</span>}</div>
      <svg ref={svg} width={W} height={geo.h} viewBox={`0 0 ${W} ${geo.h}`} tabIndex={0} role="img" className="nx-ad-svg"
        aria-label={`${m.label}, ${n} days, ${fmt(metric, pts[n - 1]!.value)} on the last. Arrow keys read days. ${at === null ? "" : tip}`}
        onPointerMove={(e) => move(e.clientX)} onPointerLeave={() => setHi(null)} onKeyDown={onKey} onBlur={() => setHi(null)}>
        {ticks.map((v, i) => <g key={i}><path d={`M${geo.x0} ${sy(v).toFixed(1)}H${geo.x1}`} stroke={i ? "var(--nx-line)" : "var(--nx-line2)"} /><text x={geo.x0 - 8} y={sy(v) + 4} textAnchor="end" className="nx-ad-px">{fmt(metric, v)}</text></g>)}
        {m.bars
          ? pts.map((q, i) => {
              const wk = [0, 6].includes(new Date(`${q.iso}T00:00:00Z`).getUTCDay());
              const w = Math.max(1, geo.bw - (geo.bw > 8 ? 3 : geo.bw > 3 ? 1.2 : 0.4));
              return <rect key={q.iso} x={(geo.x0 + i * geo.bw).toFixed(1)} y={sy(q.value).toFixed(1)} width={w.toFixed(1)} height={Math.max(0, geo.y1 - sy(q.value)).toFixed(1)} rx={Math.min(3, w / 3)} fill={live(i) ? "var(--nx-accent)" : i === at ? "var(--nx-ink)" : "var(--nx-glyph)"} opacity={live(i) || i === at ? 1 : wk ? 0.4 : 0.75} />;
            })
          : <><path d={`M${pts.map((q, i) => `${x(i).toFixed(1)} ${sy(q.value).toFixed(1)}`).join("L")}`} fill="none" stroke="var(--nx-ink2)" strokeWidth={1.75} strokeLinejoin="round" />{live(n - 1) && <circle cx={x(n - 1)} cy={sy(pts[n - 1]!.value)} r={3.5} fill="var(--nx-accent)" />}</>}
        {avg && <><path d={`M${avg.map((q, i) => `${x(i).toFixed(1)} ${sy(q.value).toFixed(1)}`).join("L")}`} fill="none" stroke="var(--nx-ink)" strokeWidth={1.6} strokeLinejoin="round" /><text x={geo.x1 + 8} y={sy(avg[n - 1]!.value) + 4} className="nx-ad-px">7 day mean</text></>}
        {geo.rows.map((r) => {
          const py = (v: number) => r.y + ROW - (v / r.max) * (ROW - 14);
          const line = days.map((d, i) => `${x(i).toFixed(1)} ${py(Number(d[r.key])).toFixed(1)}`).join("L");
          return (
            <g key={r.key}>
              <path d={`M${geo.x0} ${r.y + ROW + 0.5}H${geo.x1}`} stroke="var(--nx-line)" />
              <path d={`M${line}`} fill="none" stroke="var(--nx-ink2)" strokeWidth={1.5} strokeLinejoin="round" />
              <text x={geo.x0} y={r.y + 10} className="nx-ad-px nx-b6">{r.label}</text>
              <text x={geo.x1 + 8} y={r.y + ROW - 2} className="nx-ad-px">{count(Number(days[cur]![r.key]))}{at === null && live(n - 1) ? " today" : ""}</text>
              {at !== null && <circle cx={x(at)} cy={py(Number(days[at]![r.key]))} r={3} fill="var(--nx-ink)" stroke="var(--nx-content)" strokeWidth={1.5} />}
            </g>
          );
        })}
        {dates.map(({ d, i }) => <text key={d.day} x={x(i)} y={geo.h - 4} textAnchor="middle" className="nx-ad-px">{shortDay(d.day)}</text>)}
        {at !== null && (
          <>
            <path d={`M${x(at).toFixed(1)} 22V${geo.h - 18}`} stroke="var(--nx-ink)" />
            <circle cx={x(at)} cy={sy(pts[at]!.value)} r={4} fill="var(--nx-ink)" stroke="var(--nx-content)" strokeWidth={2} />
            <rect x={tx} y={0} width={tw} height={22} rx={5} fill="var(--nx-float)" stroke="var(--nx-line2)" />
            <text x={tx + tw / 2} y={15} textAnchor="middle" className="nx-ad-px nx-b6">{tip}</text>
          </>
        )}
      </svg>
    </div>
  );
}

function Heat({ pulse, games }: { pulse: PulseState; games: boolean }) {
  const [box, size] = useSize<HTMLDivElement>();
  const grid = useMemo(() => toHeatGrid(pulse.hourly, new Date().getTimezoneOffset(), (s) => games || WORK_SOURCES.has(s)), [pulse.hourly, games]);
  const max = Math.max(1, ...grid.flat());
  const W = Math.max(280, size.w), x0 = 36, cw = (W - x0) / 24, ch = 22;
  const hour = (h: number) => `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;
  let best = { d: 0, h: 0, n: -1 };
  grid.forEach((r, d) => r.forEach((v, h) => { if (v > best.n) best = { d, h, n: v }; }));
  return (
    <section ref={box}>
      <h2 className="nx-b6 nx-ad-h3">When the team works <span className="nx-q">{games ? "with games" : "Vault and Projects"}, your time</span></h2>
      <svg width={W} height={7 * ch + 20} viewBox={`0 0 ${W} ${7 * ch + 20}`} role="img" aria-label={best.n > 0 ? `Busiest ${DOW_LABELS[best.d]} at ${hour(best.h)}` : "No activity yet"} className="nx-ad-svg">
        {grid.map((r, d) => (
          <g key={d}>
            <text x={0} y={d * ch + 15} className="nx-ad-px">{DOW_LABELS[d]}</text>
            {r.map((v, h) => <rect key={h} x={(x0 + h * cw + 1).toFixed(1)} y={d * ch + 1} width={(cw - 2).toFixed(1)} height={ch - 2} rx={3} fill={`color-mix(in oklab, var(--nx-ink2) ${Math.round((v / max) * 88)}%, var(--nx-well))`} data-tip={`${DOW_LABELS[d]} ${hour(h)}, ${count(v)}`} />)}
          </g>
        ))}
        {[0, 6, 12, 18].map((h) => <text key={h} x={x0 + h * cw + 1} y={7 * ch + 15} className="nx-ad-px">{hour(h)}</text>)}
      </svg>
    </section>
  );
}

function ByTeam({ pulse, onSubteam }: { pulse: PulseState; onSubteam: (id: string) => void }) {
  const a = useAdmin();
  const rows = useMemo(() => {
    const week = Date.now() - 7 * 864e5;
    return a.subteams.map((s) => {
      const l = pulse.people.filter((p) => (p.subteam ?? "").trim().toLowerCase() === s.name.trim().toLowerCase());
      return { s, n: l.length, on: l.filter((p) => p.online || (p.last_active && Date.parse(p.last_active) > week)).length };
    }).filter((r) => r.n > 0);
  }, [a.subteams, pulse.people]);
  if (!rows.length) return <section />;
  return (
    <section>
      <h2 className="nx-b6 nx-ad-h3">Here this week, by subteam</h2>
      <div className="nx-ad-byteam">
        {rows.map((r) => (
          <button key={r.s.id} type="button" onClick={() => onSubteam(r.s.id)} data-tip={`${r.on} of ${r.n} used Helios this week`}>
            <SubteamGlyph code={r.s.code} /><span className="nx-cut">{r.s.name}</span>
            <span className="nx-ad-pips" aria-hidden>{Array.from({ length: Math.min(r.n, 24) }, (_, i) => <i key={i} style={{ background: i < Math.round((r.on / r.n) * Math.min(r.n, 24)) ? subteamColor(r.s.code) : "var(--nx-well3)" }} />)}</span>
            <span className="nx-q nx-num">{r.on} of {r.n}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

function Who({ pulse, games, onPerson }: { pulse: PulseState; games: boolean; onPerson: (id: string) => void }) {
  const a = useAdmin();
  const [all, setAll] = useState(false);
  const of = (p: PulseState["people"][number]) => p.vault_actions_30d + p.pm_actions_30d + (games ? p.games_30d : 0);
  const rows = useMemo(() => [...pulse.people].sort((x, y) => of(y) - of(x)), [pulse.people, games]); // eslint-disable-line react-hooks/exhaustive-deps
  const max = Math.max(1, ...rows.map(of));
  const shown = all ? rows : rows.slice(0, 12);
  const known = (id: string) => a.people?.some((x) => x.user_id === id);
  return (
    <section className="nx-ad-whoact">
      <h2 className="nx-b6 nx-ad-h3">Most active, 30 days <span className="nx-q">Vault and Projects{games ? " and games" : ""}</span></h2>
      {shown.map((p) => (
        <button key={p.user_id} type="button" onClick={() => known(p.user_id) && onPerson(p.user_id)} data-tip={`Vault ${p.vault_actions_30d}, Projects ${p.pm_actions_30d}, games ${p.games_30d}`}>
          <Face name={personLabel(p)} size={20} /><span className="nx-cut">{personLabel(p)}</span><span className="nx-cut nx-q">{p.subteam}</span>
          <span className="nx-ad-bar" aria-hidden><i style={{ width: `${(p.vault_actions_30d / max) * 100}%` }} className="nx-ad-b1" /><i style={{ width: `${(p.pm_actions_30d / max) * 100}%` }} className="nx-ad-b2" />{games && <i style={{ width: `${(p.games_30d / max) * 100}%` }} className="nx-ad-b3" />}</span>
          <span className="nx-q nx-num">{formatCount(of(p))}</span>
        </button>
      ))}
      {rows.length > 12 && <Command className="nx-ad-add" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${rows.length}`}</Command>}
    </section>
  );
}

const CRON: Record<string, string> = { "* * * * *": "Every minute" };
function cronText(c: string): string {
  if (CRON[c]) return CRON[c]!;
  let m = /^\*\/(\d+) \* \* \* \*$/.exec(c);
  if (m) return `Every ${m[1]} minutes`;
  m = /^(\d+) \*\/(\d+) \* \* \*$/.exec(c);
  if (m) return `Every ${m[2]} hours`;
  m = /^(\d+) (\d+) \* \* \*$/.exec(c);
  if (m) return `Daily, ${Number(m[2]) % 12 || 12}:${m[1]!.padStart(2, "0")} ${Number(m[2]) < 12 ? "AM" : "PM"} UTC`;
  return c;
}

function Side({ pulse, onPerson, onReports, newReports }: { pulse: PulseState } & PulseProps) {
  const ov = pulse.overview!;
  const conn = ov.db.max_connections > 0 ? ov.db.connections / ov.db.max_connections : 0;
  const bad = ov.cron.filter((j) => j.active && j.last_status !== null && j.last_status !== "succeeded");
  const quiet = pulse.people.filter((p) => isQuiet(p, Date.now()));
  const looks = bad.length + (ov.notify.failed_24h > 0 ? 1 : 0) + (conn > 0.8 ? 1 : 0) + (newReports ? 1 : 0);
  const maxT = Math.max(1, ...ov.db.tables.map((t) => t.bytes));
  return (
    <aside className="nx-insp nx-ad-side" aria-label="Health" data-pane tabIndex={-1}>
      <div className="nx-inspbody nx-scroll">
        <Section title={looks ? "Needs a look" : "Nothing needs a look"}>
          {bad.map((j) => <div key={j.name} className="nx-ad-al"><Mark name="late" title="Failed" /><span className="nx-ad-nm"><span className="nx-b5 nx-cut">{j.name}</span><span className="nx-q nx-s12">{j.last_status}{j.last_start ? `, ${dateText(j.last_start, { time: true })}` : ""}</span></span></div>)}
          {ov.notify.failed_24h > 0 && <div className="nx-ad-al"><Mark name="late" title="Failed" /><span className="nx-ad-nm"><span className="nx-b5">{plural(ov.notify.failed_24h, "notification")} not delivered</span><span className="nx-q nx-s12">in 24 hours</span></span></div>}
          {conn > 0.8 && <div className="nx-ad-al"><Mark name="late" title="High" /><span className="nx-ad-nm"><span className="nx-b5">Connections are nearly full</span><span className="nx-q nx-s12">{ov.db.connections} of {ov.db.max_connections}</span></span></div>}
          {!!newReports && <button type="button" className="nx-ad-al" onClick={onReports}><Icon as={IconBug} /><span className="nx-ad-nm"><span className="nx-b5">{plural(newReports, "new report")}</span></span></button>}
          {!looks && <p className="nx-q">Jobs ran, notifications went out.</p>}
        </Section>
        <Section title="Room">
          <Meter label="Connections" text={`${ov.db.connections} of ${ov.db.max_connections}, ${ov.db.connections_active} active`} v={conn} />
          <dl className="nx-ad-kv">
            <dt>Files in storage</dt><dd>{formatBytes(ov.storage.bytes)}, {count(ov.storage.objects)} objects</dd>
            <dt>Database</dt><dd>{formatBytes(ov.db.bytes)}</dd>
            <dt>Read from memory</dt><dd>{ov.db.cache_hit_pct.toFixed(1)} percent</dd>
            <dt>Sessions</dt><dd>{count(ov.sessions_live)}</dd>
          </dl>
        </Section>
        <Section title="Vaults">
          {ov.vaults.map((v) => <div key={v.name} className="nx-ad-vt"><span className="nx-cut" data-tip={`${count(v.versions)} versions, ${count(v.actions_7d)} acts in 7 days`}>{v.name}</span><span className="nx-q nx-num">{count(v.files)}{v.locks ? `, ${v.locks} out` : ""}</span><span className="nx-q nx-num">{formatBytes(v.bytes)}</span></div>)}
          <p className="nx-q nx-s12">{plural(ov.drafts_unpublished, "draft")} not checked in, {count(ov.recycle_bin)} deleted but kept.</p>
        </Section>
        <Section title="Runs by itself">
          {ov.cron.filter((j) => !bad.includes(j)).map((j) => <div key={j.name} className="nx-ad-jb"><span className="nx-cut" data-tip={cronText(j.schedule)}>{j.name}</span><span className="nx-q nx-s12 nx-cut">{!j.active ? "Off" : j.last_status === null ? "Not run yet" : `${j.last_start ? dateText(j.last_start, { time: true }) : ""}${j.last_ms !== null ? `, ${j.last_ms < 1000 ? `${Math.round(j.last_ms)} ms` : `${(j.last_ms / 1000).toFixed(1)} s`}` : ""}`}</span></div>)}
          <div className="nx-ad-jb"><span>Notifications</span><span className="nx-q nx-s12 nx-cut">{count(ov.notify.sent_24h)} in 24 hours{ov.notify.queued ? `, ${ov.notify.queued} waiting` : ""}</span></div>
        </Section>
        {ov.db.tables.length > 0 && (
          <section className="nx-sec">
            <details className="nx-ad-log">
              <summary>Where the database grows</summary>
              {ov.db.tables.map((t) => <div key={t.name} className="nx-ad-tab"><span className="nx-cut" data-tip={`${t.name}${t.rows !== null ? `, ${count(t.rows)} rows` : ""}`}>{tableWords(t.name)}</span><span className="nx-ad-bar" aria-hidden><i className="nx-ad-b1" style={{ width: `${(t.bytes / maxT) * 100}%` }} /></span><span className="nx-q nx-num">{formatBytes(t.bytes)}</span></div>)}
            </details>
          </section>
        )}
        <Section title="Games">
          <p className="nx-q">{plural(ov.games.players_7d, "player")} this week, {plural(ov.games.bets_24h, "bet")} and {plural(ov.games.scores_24h, "score")} in 24 hours{ov.games.banned ? `, ${ov.games.banned} banned` : ""}.</p>
        </Section>
        {quiet.length > 0 && (
          <Section title="Quiet for two weeks" count={quiet.length}>
            <div className="nx-ad-faces">{quiet.slice(0, 60).map((p) => <button key={p.user_id} type="button" aria-label={personLabel(p)} data-tip={`${personLabel(p)}${p.subteam ? `, ${p.subteam}` : ""}, last here ${dateText(localDay(p.last_active!))}`} onClick={() => onPerson(p.user_id)}><Face name={personLabel(p)} size={24} /></button>)}</div>
          </Section>
        )}
      </div>
    </aside>
  );
}

/** The server's table names, as what they hold. The name itself is in the tooltip. */
const TABLE: Record<string, string> = { "pdm.versions": "File versions", "pdm.audit_log": "Vault history", "pdm.refs": "Assembly links", "pdm.files": "Files", "pdm.locks": "Check outs", "pm.activity": "Project history", "pm.tasks": "Tasks", "pm.comments": "Comments" };
const tableWords = (name: string): string => TABLE[name] ?? name.replace(/^[a-z]+\./, "").replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

const Meter = ({ label, text, v }: { label: string; text: string; v: number }) => (
  <div className="nx-ad-meter"><span>{label}</span><span className="nx-q nx-num">{text}</span><i aria-hidden><b style={{ transform: `scaleX(${Math.max(0.01, Math.min(1, v))})` }} /></i></div>
);
