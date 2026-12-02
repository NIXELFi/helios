import { useEffect, useMemo, useState } from "react";
import { BUILTIN_WIDGET_TYPES, widgetRegistry } from "@helios/widgets";
import { parseExpr, type LapDetectionConfig, type LapDetectionMode } from "@helios/lib";
import { Button, Command, DraftField, Facts, Inspector, NumberField, Popup, Section, Segmented, TextArea, TextField, cx, dateText } from "../kit";
import { logs, useLogs } from "../../lib/logs/logs-store";
import { MAX_MANUAL_CROSSINGS } from "../../lib/lap-config";
import { parseManualCrossingsUs } from "../../components/LapConfigDialog";
import { LAP_OPS, VECTOR_OPS } from "../../lib/vector-ops";
import type { LoadedSession } from "../../lib/session";
import type { TileSpec, WidgetType } from "../../workspaces/types";
import { matchScore } from "../shell";
import { colOf } from "./compute/column";
import { stats } from "./compute/range";
import { noFixOf, cleanTrack } from "./compute/geo";
import { countedByTime } from "../../lib/logs/lap-selection";
import { channelName, durationText, fmtValue, lapTime, unitOf } from "./names";
import { isLowLimit } from "./compute/findings";
import { speedIdOf } from "./compute/lap";
import { MathPanel, openMath } from "./MathPanel";
import { exportCsv, exportKml } from "./exports";
import { paneId, type Pane, type WidgetPane } from "./layouts";
import { hostedLabel, widgetWord } from "./HostedPane";
import { addPane, currentLayout, did, patchPane, patchWidget, removePane, removeWidget, setUi, useUi, useViewState, type Pair } from "./model";
import { removeRun } from "./runs";
import { paneName } from "./Traces";
import { plainUnit } from "../../lib/logs/source-units";

export function Panel({ pair }: { pair: Pair }) {
  const tab = useUi((s) => s.panelTab);
  return (
    <Inspector className="nx-logs-panel" label="Details">
      <div className="nx-logs-ptabs">
        <Segmented label="Details of" value={tab} onChange={(id) => setUi({ panelTab: id })} items={[{ id: "run", label: "Run" }, { id: "channel", label: "Channel" }, { id: "math", label: "Math" }]} />
      </div>
      {!pair.run ? <p className="nx-q nx-logs-p">Open a log first.</p> : tab === "math" ? <MathPanel pair={pair} /> : tab === "channel" ? <ChannelPanel pair={pair} /> : <RunPanel run={pair.run} />}
    </Inspector>
  );
}

/* ---------- the run ---------- */

function RunPanel({ run }: { run: LoadedSession }) {
  const ext = run.store.extentUs();
  const n = run.store.list().length;
  const rates = [...new Set(run.store.groups().map((g) => Math.round(g.nominalRateHz)))].sort((a, b) => b - a);
  const view = useViewState();
  const path = run.sourcePath ?? "";
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  const f = run.facts ?? {};
  return (
    <>
      <Section title="Run">
        <DraftField small label="Name" value={run.label} onCommit={(v) => {
          const t = v.trim();
          const before = run.label;
          logs.rename(run.id, t && t !== run.defaultLabel ? t : null);
          did("Renamed.", () => logs.rename(run.id, before === run.defaultLabel ? null : before));
        }} />
        <Facts rows={[
          run.defaultLabel && run.defaultLabel !== run.label ? ["File", run.defaultLabel] : null,
          ["Date", f.date ? dateText(f.date, { time: f.date.getHours() + f.date.getMinutes() > 0 }) : null],
          ["Venue", f.venue], ["Event", f.event], ["Session", f.session], ["Driver", f.driver], ["Car", f.car], ["Comment", f.comment],
          ["Length", durationText(ext.endUs - ext.startUs)],
          ["Channels", `${n.toLocaleString("en-US")}${rates.length ? `, ${rates.join(", ")} Hz` : ""}`],
          run.temporary ? ["Copy", "Dropped. Open it from its folder to keep it here"] : ["Folder", cut > 0 ? path.slice(0, cut) : null],
        ]} />
      </Section>
      <LapSetup key={run.id} run={run} />
      <ChannelList run={run} />
      <Section title="Save a copy">
        <div className="nx-logs-col">
          <Command onClick={() => void exportCsv(run, false)}>All of it as CSV...</Command>
          <Command why={view.zoomRange ? null : "Nothing is zoomed"} onClick={() => void exportCsv(run, true)}>The zoomed part as CSV...</Command>
          <Command why={cleanTrack(run) ? null : "No position in this run"} onClick={() => void exportKml(run)}>The track as KML...</Command>
        </div>
        <p className="nx-q nx-s12">CSV is written with the decimals each channel shows.</p>
      </Section>
      <div className="nx-logs-foot2"><Button onClick={() => removeRun(run.id)}>Remove from this list</Button></div>
    </>
  );
}

const MODES: readonly { id: LapDetectionMode; label: string }[] = [
  { id: "gps_line", label: "Start line on the track" }, { id: "beacon", label: "Beacon channel" }, { id: "expression", label: "Expression" }, { id: "manual", label: "Typed times" }, { id: "none", label: "No laps" },
];

function LapSetup({ run }: { run: LoadedSession }) {
  const cfg = run.lapConfig;
  const list = run.store.list();
  const opts = useMemo(() => list.map((m) => ({ id: m.id, label: `${channelName(m)}${unitOf(m) ? `, ${unitOf(m)}` : ""}` })).sort((a, b) => a.label.localeCompare(b.label)), [run, run.store.revision]);
  const put = (next: LapDetectionConfig, text = "Laps cut again.") => {
    const before = cfg;
    const sel = logs.lapSelection.get();
    logs.setLapConfig(run.id, next);
    did(text, () => { logs.setLapConfig(run.id, before); logs.setLapsQuietly(sel); });
  };
  const counted = countedByTime(run.laps);
  const g = cfg.gpsLine ?? { latChannelId: "gps.lat", lonChannelId: "gps.lon", centerLat: NaN, centerLon: NaN, radiusM: 20 };
  const setG = (p: Partial<typeof g>) => put({ ...cfg, gpsLine: { ...g, ...p } });
  const b = cfg.beacon ?? { channelId: "system.beacon", threshold: 0.5 };
  const sp = speedIdOf(run);
  const hasTrack = !!cleanTrack(run);
  return (
    <Section title="Laps">
      <div className="nx-logs-form">
        <label>Found by</label>
        <Popup small label="Laps are found by" value={cfg.mode} options={MODES.map((m) => ({ ...m, why: m.id === "gps_line" && !hasTrack ? "No position in this run" : null }))} onChange={(mode) => put({ ...cfg, mode })} width="100%" />
        {cfg.mode === "gps_line" && (
          <>
            <label>Line</label>
            <span className="nx-logs-inl"><Button small why={hasTrack ? null : "No position in this run"} onClick={() => setUi({ picking: true, fold: false })}>Set on the track</Button></span>
            <label>Latitude</label>
            <NumberField small label="Latitude" value={Number.isFinite(g.centerLat) ? g.centerLat : null} min={-90} max={90} format={(v) => v.toFixed(7)} onCommit={(v) => v !== null && setG({ centerLat: v })} />
            <label>Longitude</label>
            <NumberField small label="Longitude" value={Number.isFinite(g.centerLon) ? g.centerLon : null} min={-180} max={180} format={(v) => v.toFixed(7)} onCommit={(v) => v !== null && setG({ centerLon: v })} />
            <label>Half width</label>
            <NumberField small label="Half width" unit="m" value={g.radiusM} min={1} max={2000} onCommit={(v) => v !== null && setG({ radiusM: v })} />
            <label data-tip="0 is north, 90 is east. Only crossings going this way count.">Heading</label>
            <NumberField small label="Heading" unit="deg" value={g.headingDeg ?? null} min={0} max={360} allowEmpty placeholder="Either way" onCommit={(v) => { const { headingDeg: _h, ...rest } = g; put({ ...cfg, gpsLine: v === null ? rest : { ...rest, headingDeg: v } }); }} />
            <label>From</label>
            <span className="nx-logs-two">
              <Popup small label="Latitude channel" value={g.latChannelId} options={opts} onChange={(id) => setG({ latChannelId: id })} width="100%" />
              <Popup small label="Longitude channel" value={g.lonChannelId} options={opts} onChange={(id) => setG({ lonChannelId: id })} width="100%" />
            </span>
          </>
        )}
        {cfg.mode === "beacon" && (
          <>
            <label>Channel</label>
            <Popup small label="Beacon channel" value={b.channelId} placeholder="Choose a channel" options={opts} onChange={(id) => put({ ...cfg, beacon: { ...b, channelId: id } })} width="100%" />
            <label>Above</label>
            <NumberField small label="Above" value={b.threshold} onCommit={(v) => v !== null && put({ ...cfg, beacon: { ...b, threshold: v } })} />
          </>
        )}
        {cfg.mode === "expression" && <><label>When</label><ExpressionDraft value={cfg.expression?.expression ?? ""} onCommit={(v) => put({ ...cfg, expression: { expression: v } })} /></>}
        {cfg.mode === "manual" && <><label>Times, s</label><ManualDraft value={cfg.manual?.crossingsUs ?? []} onCommit={(us) => put({ ...cfg, manual: { crossingsUs: us } })} /></>}
        <label data-tip="Distance along the lap is worked out from this.">Speed</label>
        <Popup small label="Speed channel" value={cfg.speedChannelId ?? "auto"} options={[{ id: "auto", label: sp && !cfg.speedChannelId ? `Automatic, ${channelName(run.store.get(sp)!)}` : "Automatic" }, "-", ...opts.filter((o) => /speed|velocity|m\/s|km\/h|mph/i.test(o.label)), "-", ...opts.filter((o) => !/speed|velocity|m\/s|km\/h|mph/i.test(o.label))]}
          onChange={(id) => { const { speedChannelId: _s, ...rest } = cfg; put(id === "auto" ? rest : { ...cfg, speedChannelId: id }, "Distance worked out again."); }} width="100%" />
      </div>
      <p className="nx-q nx-s12" role="status">
        {cfg.mode === "none" ? "The run is one piece." : counted.length ? `${counted.length} counted ${counted.length === 1 ? "lap" : "laps"}, best ${lapTime(run.laps!.laps[counted[0]!]!.durationS)}.` : "No lap is cut by this."}
        {cfg.mode === "gps_line" && noFixOf(run) ? " The run begins without a position." : ""}
      </p>
    </Section>
  );
}

/** Committed on Enter or blur. Functions that look across samples cannot be used here and are refused in words. */
export function lapExpressionError(src: string): string | null {
  const t = src.trim();
  if (!t) return null;
  const p = parseExpr(t);
  if (!p.ast) return (p.error ?? "Not an expression").replace(/[^\x20-\x7e]/g, "");
  const used = [...VECTOR_OPS, ...LAP_OPS].filter((f) => new RegExp(`\\b${f}\\s*\\(`).test(t));
  return used.length ? `${used.join(", ")} cannot be used here. Make a math channel of it and use that.` : null;
}

function ExpressionDraft({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  const [draft, set] = useState(value);
  useEffect(() => set(value), [value]);
  const err = lapExpressionError(draft);
  const commit = () => { if (!err && draft.trim() !== value) onCommit(draft.trim()); };
  return (
    <span className="nx-fieldwrap">
      <TextArea value={draft} rows={2} maxRows={6} label="A lap begins when this becomes true" placeholder="gps.speed < 5" spellCheck={false} maxLength={4000} onChange={set} onBlur={commit}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); commit(); } else if (e.key === "Escape" && draft !== value) { e.preventDefault(); e.stopPropagation(); set(value); } }} />
      {err && <span className="nx-fielderr" role="alert">{err}</span>}
    </span>
  );
}

function ManualDraft({ value, onCommit }: { value: readonly number[]; onCommit: (us: number[]) => void }) {
  const text = value.map((u) => (u / 1e6).toFixed(3)).join("\n");
  const [draft, set] = useState(text);
  const [typing, setTyping] = useState(false);
  useEffect(() => { if (!typing) set(text); }, [text, typing]);
  const bad = draft.split(/[\n,]/).map((s) => s.trim()).filter((s) => s && !Number.isFinite(Number(s)));
  const commit = () => {
    setTyping(false);
    if (bad.length) return;
    const us = parseManualCrossingsUs(draft).slice(0, MAX_MANUAL_CROSSINGS);
    if (us.join() !== value.join()) onCommit(us);
  };
  return (
    <span className="nx-fieldwrap">
      <TextArea value={draft} rows={3} maxRows={8} label="Seconds at the line, one per line" placeholder={"12.45\n72.10"} spellCheck={false} onChange={(v) => { setTyping(true); set(v); }} onBlur={commit}
        onKeyDown={(e) => { if (e.key === "Escape" && draft !== text) { e.preventDefault(); e.stopPropagation(); setTyping(false); set(text); } }} />
      {bad.length > 0 && <span className="nx-fielderr" role="alert">{`${bad[0]} is not a number`}</span>}
      <Command onClick={() => { const us = parseManualCrossingsUs(`${draft}\n${(logs.cursor.get() / 1e6).toFixed(3)}`); onCommit(us); }}>Add the cursor</Command>
    </span>
  );
}

function ChannelList({ run }: { run: LoadedSession }) {
  const [q, setQ] = useState("");
  const inspected = useUi((s) => s.channelId);
  const rows = useMemo(() => {
    const all = run.store.list().map((m) => ({ m, name: channelName(m) }));
    const hit = q.trim() ? all.map((x) => ({ ...x, s: Math.max(matchScore(q, x.name), matchScore(q, x.m.id), matchScore(q, x.m.source_header ?? ""), matchScore(q, x.m.group)) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s) : all.sort((a, b) => a.m.group.localeCompare(b.m.group) || a.name.localeCompare(b.name));
    return hit;
  }, [run, run.store.revision, q]);
  const remapped = Object.keys(run.channelOverrides).length;
  return (
    <Section title="Channels" count={run.store.list().length} command={remapped ? <span className="nx-q nx-s12">{remapped} remapped</span> : undefined}>
      <TextField small value={q} onChange={setQ} placeholder="Name, id, column or group" label="Find a channel" />
      <div className="nx-logs-chlist nx-scroll">
        {rows.map(({ m, name }) => (
          <button key={m.id} type="button" className={cx("nx-logs-chrow", inspected === m.id && "nx-on")} onClick={() => setUi({ channelId: m.id, pane: currentLayout().panes.find((p) => p.kind === "trace" && p.channels.includes(m.id))?.id ?? null, panelTab: "channel" })}>
            <span className="nx-cut">{name}</span>
            <span className="nx-q nx-s12">{run.channelOverrides[m.id] ? "Remapped" : m.source === "math" ? "Math" : unitOf(m)}</span>
          </button>
        ))}
        {rows.length === 0 && <p className="nx-q nx-s12">Nothing named that.</p>}
      </div>
    </Section>
  );
}

/* ---------- a channel, or a pane's settings ---------- */

function ChannelPanel({ pair }: { pair: Pair }) {
  const paneSel = useUi((s) => s.pane);
  const channelId = useUi((s) => s.channelId);
  const layouts = useUi((s) => s.layouts);
  const pane = useMemo(() => currentLayout().panes.find((p) => p.id === paneSel) ?? null, [paneSel, layouts]);
  if (pane?.kind === "widget") return <WidgetSettings key={pane.id} pane={pane} pair={pair} />;
  if (pane?.kind === "row") return <>{pane.items.map((x) => <WidgetSettings key={x.id} pane={x} pair={pair} />)}</>;
  const ids = pane && (pane.kind === "trace" || pane.kind === "lanes") && (!channelId || pane.channels.includes(channelId)) ? pane.channels : channelId ? [channelId] : pane && pane.kind !== "delta" ? pane.channels : [];
  if (!ids.length) return <p className="nx-q nx-logs-p">{pane?.kind === "delta" ? "Delta is the main lap's time minus the reference's at the same point of the lap. It ends at the gap in the toolbar." : "Choose a pane or a channel."}</p>;
  return (
    <>
      {pane?.kind === "trace" && <PaneScale pane={pane} />}
      {ids.map((id) => <ChannelFacts key={id} id={id} pair={pair} />)}
      {pane && pane.kind !== "delta" && ids === pane.channels && <div className="nx-logs-foot2"><Button onClick={() => removePane(pane.id, paneName(pane, pair))}>Remove</Button></div>}
    </>
  );
}

function PaneScale({ pane }: { pane: Extract<Pane, { kind: "trace" }> }) {
  const r = pane.range;
  const set = (range: [number, number] | null) => patchPane(pane.id, (p) => {
    // Either choice replaces the ranges a classic layout brought, channel by channel.
    const { range: _r, ranges: _rs, ...rest } = p as Extract<Pane, { kind: "trace" }>;
    return range ? { ...rest, range } : rest;
  }, range ? "Scale set." : "Automatic scale.");
  return (
    <Section title="Scale">
      <div className="nx-logs-form">
        <label>Scale</label>
        <Popup small label="Scale" value={r ? "own" : "auto"} options={[{ id: "auto", label: "Automatic" }, { id: "own", label: "Fixed" }]} onChange={(v) => {
          if (v === "auto") return set(null);
          const c = logs.current() ? colOf(logs.current()!.store, pane.channels[0]!) : null;
          const ext = logs.current()?.store.extentUs();
          const s = c && ext ? stats(c, ext.startUs, ext.endUs) : null;
          set(s && s.max > s.min ? [Number(s.min.toPrecision(3)), Number(s.max.toPrecision(3))] : [0, 100]);
        }} />
        {r && (
          <>
            <label>Lowest</label><NumberField small label="Lowest" value={r[0]} max={r[1] - 1e-9} onCommit={(v) => v !== null && v < r[1] && set([v, r[1]])} />
            <label>Highest</label><NumberField small label="Highest" value={r[1]} min={r[0] + 1e-9} onCommit={(v) => v !== null && v > r[0] && set([r[0], v])} />
          </>
        )}
      </div>
    </Section>
  );
}

function ChannelFacts({ id, pair }: { id: string; pair: Pair }) {
  const run = pair.run!;
  const c = colOf(run.store, id);
  const m = run.store.get(id);
  const headers = useMemo(() => run.store.listSourceHeaders(), [run, run.store.revision]);
  const mathAt = useLogs((s) => s.mathChannels.findIndex((x) => x.id === id));
  if (!m && !c) return <Section title={id}><p className="nx-q">Not in this run.</p></Section>;
  const meta = m ?? c!.meta;
  const s = c && pair.main ? stats(c, pair.main.startUs, pair.main.endUs) : null;
  const rs = c && pair.ref ? colOf(pair.ref.session.store, id) : null;
  const r2 = rs && pair.ref ? stats(rs, pair.ref.startUs, pair.ref.endUs) : null;
  const src = c?.source ?? meta;
  const over = run.channelOverrides[id] ?? null;
  const isMath = meta.source === "math";
  const stated = isMath || src.source_units !== undefined;
  const limits = [src.warn !== undefined ? `warn ${fmtValue(src.warn, { decimals: 0 })}` : "", src.alarm !== undefined ? `alarm ${fmtValue(src.alarm, { decimals: 0 })}` : ""].filter(Boolean).join(", ");
  const shown = currentLayout().panes.some((p) => p.kind === "trace" && p.channels.includes(id));
  const mean = useMemo(() => {
    if (!c || !pair.main) return null;
    let sum = 0, n = 0;
    for (let i = 0; i < c.t.length; i++) { const u = c.t[i]!; if (u < pair.main.startUs || u > pair.main.endUs) continue; const v = c.v[i]!; if (Number.isFinite(v)) { sum += v; n++; } }
    return n ? sum / n : null;
  }, [c, pair.main]);
  return (
    <Section title={channelName(meta)} command={shown ? undefined : <Command onClick={() => addPane({ id: paneId(), kind: "trace", channels: [id], h: 84 }, `Added ${channelName(meta)}.`)}>Show it</Command>}>
      <Facts rows={[
        ["Id", meta.id],
        ["Unit", `${unitOf(src) || "None"}${stated ? "" : ", the file does not say"}`],
        ["Group", meta.group],
        ["Rate", c ? `${Math.round(c.group.nominalRateHz)} Hz` : null],
        ["Limits", limits ? `${limits}${isLowLimit(src) ? ", low side" : ""}${stated ? "" : ", not checked"}` : null],
        s && s.n ? [pair.main?.lap ? "This lap" : "This run", `${fmtValue(s.min, meta)} to ${fmtValue(s.max, meta)}`] : null,
        mean !== null ? ["Mean", fmtValue(mean, meta)] : null,
        r2 && r2.n ? ["Reference", `${fmtValue(r2.min, rs!.meta)} to ${fmtValue(r2.max, rs!.meta)}${rs!.unit !== c?.unit ? ` ${plainUnit(rs!.unit)}` : ""}`] : null,
      ]} />
      {isMath ? <Button small onClick={() => mathAt >= 0 && openMath(id)}>Edit the expression</Button> : (
        <div className="nx-logs-form">
          <label data-tip="Only for this file">Column</label>
          <Popup small label="Column in the file" value={over ? `h:${over}` : "auto"} width="100%"
            options={[{ id: "auto", label: `Automatic${meta.source_header ? `, ${plainText(meta.source_header)}` : ""}` }, "-" as const, ...headers.map((h) => ({ id: `h:${h.sourceHeader}`, label: plainText(h.sourceHeader) }))]}
            onChange={(v: string) => {
              const header = v === "auto" ? null : v.replace(/^h:/, "");
              logs.setOverride(run.id, id, header);
              did(header ? `${channelName(meta)} reads ${plainText(header)}.` : `${channelName(meta)} is automatic.`, () => logs.setOverride(run.id, id, over));
            }} />
        </div>
      )}
      {over && <p className="nx-q nx-s12">Its name stays, the numbers come from {plainText(over)}. Laps and math were worked out again.</p>}
    </Section>
  );
}

const plainText = (s: string) => s.replace(/[\u2013\u2014]/g, "-").replace(/[^\x20-\x7e]/g, "");

function WidgetSettings({ pane, pair }: { pane: WidgetPane; pair: Pair }) {
  const w = widgetRegistry.has(pane.type) ? widgetRegistry.get(pane.type) : null;
  if (!w) return null;
  const Editor = w.ConfigEditor;
  const put = (p: Partial<typeof pane>, text?: string) => patchWidget(pane.id, (x) => ({ ...x, ...p }), text);
  return (
    <>
      <Section title={hostedLabel(pane, pair)}>
        <div className="nx-logs-form">
          <label>Title</label><DraftField small label="Title" value={pane.title ?? ""} placeholder={widgetWord(pane.type)} onCommit={(v) => patchWidget(pane.id, (x) => { const { title: _t, ...rest } = x; return v.trim() ? { ...rest, title: v.trim().slice(0, 80) } : rest; })} />
          <label>Kind</label>
          <Popup small label="Kind" width="100%" value={pane.type} options={(BUILTIN_WIDGET_TYPES as WidgetType[]).filter((t) => t !== "alarm_panel").map((t) => ({ id: t, label: widgetWord(t) }))}
            onChange={(t) => put({ type: t, config: JSON.parse(JSON.stringify(widgetRegistry.get(t).defaultConfig)) as TileSpec["config"] }, `Now ${widgetWord(t)}.`)} />
        </div>
      </Section>
      <Section title="Settings">
        <div className="nx-logs-legacy helios-config">
          <Editor config={pane.config} onChange={(c: unknown) => put({ config: c as TileSpec["config"] })} availableChannels={pair.run?.store.list() ?? []} />
        </div>
        {pane.type === "gps_track" && <p className="nx-q nx-s12">The dark and satellite pictures load from CARTO and Esri, which see where the track is. Off unless you choose one.</p>}
      </Section>
      <div className="nx-logs-foot2"><Button onClick={() => removeWidget(pane.id, hostedLabel(pane, pair))}>Remove</Button></div>
    </>
  );
}
