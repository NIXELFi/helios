import { useMemo, useState } from "react";
import { IconSearch } from "@tabler/icons-react";
import { widgetRegistry } from "@helios/widgets";
import { TextField, cx, openPopover, type FloatAt } from "../kit";
import { matchScore } from "../shell";
import { logs, useLogs } from "../../lib/logs/logs-store";
import type { WidgetType } from "../../workspaces/types";
import { channelName, unitOf } from "./names";
import { widgetWord } from "./HostedPane";
import { paneId, widgetHeight, type Pane } from "./layouts";
import { addPane, currentLayout, patchPane, setUi, ui } from "./model";
import { colOf } from "./compute/column";
import { defaultMathChannel } from "../../lib/math-channels";

/** What people call it. TPS and APS are told apart: the plate and the pedal are not the same channel. */
const ALSO: readonly (readonly [RegExp, string])[] = [
  [/water_temp|coolant/, "coolant ect engine coolant temperature water"], [/oil_temp/, "eot oil temperature"], [/oil_pressure/, "oil press eop"],
  [/engine\.tps/, "tps throttle plate position butterfly"], [/engine\.aps/, "aps accelerator pedal gas pedal"],
  [/engine\.rpm/, "revs engine speed tach"], [/intake_air|iat|air_temp/, "iat intake air temperature"], [/engine\.map|manifold/, "map manifold pressure boost"],
  [/lambda|afr/, "lambda afr o2 wideband air fuel"], [/egt|exhaust_temp/, "egt exhaust temperature"], [/battery/, "battery volts voltage"], [/fuel_pressure/, "fuel press rail"],
  [/vehicle_speed|gps\.speed/, "speed velocity mph kph"], [/steer/, "steering wheel angle"], [/brake.*pressure/, "brake pressure line pressure"], [/gear/, "gear position"],
  [/lat_g/, "lateral g acceleration cornering"], [/long_g/, "longitudinal g acceleration"], [/wheel_speed/, "wheel speed"], [/travel|damper|shock/, "damper shock suspension travel potentiometer"],
];
export const alsoCalled = (id: string): string => ALSO.filter(([re]) => re.test(id)).map(([, w]) => w).join(" ");

export interface SearchOptions {
  /** Put the choice in place of this pane. */
  replace?: string;
  /** Lay the choice over this pane. */
  overlay?: string;
  query?: string;
}

export function openChannelSearch(at: FloatAt, opts: SearchOptions = {}): void {
  openPopover(at, (close) => <ChannelSearch opts={opts} close={close} />, { label: "Add a channel", width: 440, align: "start" });
}

interface Row { id: string; title: string; fact: string; mark: string; run: () => void; score: number; head?: string }

const LANES: readonly (readonly [string, string])[] = [
  ["Wheel speed, four corners", "drivetrain.wheel_speed"], ["Suspension travel, four corners", "suspension.travel"], ["Tire surface temperature, four corners", "tire.surface_temp"], ["Strain, four corners", "chassis.strain"],
];
const SHOWN: readonly WidgetType[] = ["histogram", "xy_plot", "gps_track", "round_gauge", "bar_gauge", "fft", "values_table", "channel_report", "time_report", "sector_table", "zone_stats"];
/** Histogram, XY, map and the gauges: shown before the channels while nothing is typed. */
const FIRST = 5;
const MORE: readonly WidgetType[] = ["strip_chart", "lap_panel", "numeric_readout", "engine_bar", "steering_wheel", "tire_grid"];

/** A widget's own start, pointed at what this run really has. */
function startConfig(type: WidgetType): unknown {
  const d = JSON.parse(JSON.stringify(widgetRegistry.get(type).defaultConfig)) as Record<string, unknown>;
  const run = logs.current();
  const has = (id: string) => !!run && !!colOf(run.store, id);
  if (type === "xy_plot" && has("imu.lat_g") && has("imu.long_g")) {
    Object.assign(d, { xChannelId: "imu.lat_g", yChannelId: "imu.long_g", xMin: -2.5, xMax: 2.5, yMin: -2.5, yMax: 2.5 });
  }
  if (type === "tire_grid") {
    const ids = Object.fromEntries([["lf", "fl"], ["rf", "fr"], ["lr", "rl"], ["rr", "rr"]].map(([a, b]) => [a, `tire.surface_temp_${b}`]));
    Object.assign(d, { tempChannels: ids, pressureChannels: { lf: "", rf: "", lr: "", rr: "" } });
  }
  const layout = currentLayout();
  const shown = layout.panes.flatMap((p) => (p.kind === "trace" ? p.channels : [])).filter(has);
  const sel = layout.panes.find((p) => p.id === ui.getState().pane);
  const one = (sel?.kind === "trace" && has(sel.channels[0]!) ? sel.channels[0] : undefined) ?? (has("engine.rpm") ? "engine.rpm" : shown[0]);
  if (one && (type === "histogram" || type === "fft" || type === "numeric_readout" || type === "round_gauge" || type === "bar_gauge")) d.channelId = one;
  if (one && "units" in d && typeof d.channelId === "string") d.units = run ? unitOf(colOf(run.store, one)!.source) : d.units;
  if ((type === "values_table" || type === "channel_report" || type === "zone_stats") && shown.length) d.channelIds = shown.slice(0, type === "channel_report" ? 3 : 8);
  return d;
}

function ChannelSearch({ opts, close }: { opts: SearchOptions; close: () => void }) {
  const [q, setQ] = useState(opts.query ?? "");
  const [at, setAt] = useState(0);
  const [moved, setMoved] = useState(false);
  const sessions = useLogs((s) => s.sessions);
  const primaryId = useLogs((s) => s.primaryId);
  const run = sessions.find((s) => s.id === primaryId) ?? null;
  const used = useMemo(() => new Set(currentLayout().panes.flatMap((p) => (p.kind === "trace" || p.kind === "lanes" ? p.channels : []))), []);

  const rows = useMemo((): Row[] => {
    const t = q.trim();
    const put = (id: string) => {
      const name = run?.store.get(id);
      const words = name ? channelName(name) : id;
      if (opts.overlay) patchPane(opts.overlay, (p) => (p.kind === "trace" && !p.channels.includes(id) ? { ...p, channels: [...p.channels, id].slice(0, 4) } : p), `${words} laid over.`);
      else if (opts.replace) patchPane(opts.replace, (p) => ({ id: p.id, h: p.h, kind: "trace", channels: [id] }), `Now ${words}.`);
      else addPane({ id: paneId(), kind: "trace", channels: [id], h: 84 }, `Added ${words}.`);
    };
    const out: Row[] = [];
    for (const m of run?.store.list() ?? []) {
      const name = channelName(m);
      const score = t ? Math.max(matchScore(t, name) * 1.2, matchScore(t, m.id), matchScore(t, m.source_header ?? ""), matchScore(t, m.group) * 0.5, matchScore(t, alsoCalled(m.id)) * 0.8) : used.has(m.id) ? 0.5 : 1;
      if (score > 0) out.push({ id: m.id, title: name, fact: m.source === "math" ? "Math" : m.group, mark: unitOf(m), score, run: () => put(m.id) });
    }
    if (t) out.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
    else out.sort((a, b) => a.fact.localeCompare(b.fact) || a.title.localeCompare(b.title));
    if (opts.overlay || opts.replace) return out;
    const extra: Row[] = [];
    const add = (title: string, fact: string, pane: () => Pane) => {
      const score = t ? matchScore(t, `${title} ${fact}`) : 1;
      if (score > 0) extra.push({ id: `x:${title}`, title, fact, mark: "", score, run: () => addPane(pane(), `Added ${title}.`) });
    };
    for (const type of [...SHOWN, ...(t ? MORE : [])]) add(widgetWord(type), "Pane", () => ({ id: paneId(), kind: "widget", type, config: startConfig(type) as Extract<Pane, { kind: "widget" }>["config"], h: widgetHeight(type) }));
    if (!currentLayout().panes.some((p) => p.kind === "delta")) add("Delta", "Two laps", () => ({ id: paneId(), kind: "delta", h: 84 }));
    for (const [title, stem] of LANES) {
      const ids = ["fl", "fr", "rl", "rr"].map((c) => `${stem}_${c}`);
      if (run && ids.some((id) => colOf(run.store, id))) add(title, "One scale", () => ({ id: paneId(), kind: "lanes", name: title.replace(", four corners", ""), channels: ids, h: 168 }));
    }
    const math: Row = {
      id: "x:math", title: t && !out.length ? `New math channel "${t}"...` : "New math channel...", fact: "", mark: "", score: 0,
      run: () => {
        const list = logs.get().mathChannels;
        const fresh = defaultMathChannel(list.map((c) => c.id));
        logs.setMath([...list, t && !out.length ? { ...fresh, display_name: t } : fresh]);
        setUi({ panel: true, panelTab: "math", mathAt: list.length });
      },
    };
    const headed = (head: string, list: Row[]) => list.map((r, i) => (i ? r : { ...r, head }));
    if (t) return [...out, ...headed("Panes", extra.sort((a, b) => b.score - a.score)), math];
    // Nothing typed: nobody finds a histogram or a map by the name of a channel, so the first few come first.
    return [...headed("Panes", extra.slice(0, FIRST)), ...headed("Channels", out), ...headed("More panes", extra.slice(FIRST)), math];
  }, [q, run, opts, used]);

  // Nothing matched: making a math channel is a choice, never what Enter happens to do.
  const none = q.trim() !== "" && rows.length === 1 && rows[0]!.id === "x:math";
  const cur = none && !moved ? -1 : Math.min(at, rows.length - 1);
  const choose = (r: Row | undefined) => {
    if (!r) return;
    close();
    r.run();
  };
  return (
    <div className="nx-logs-find">
      <TextField value={q} onChange={(v) => { setQ(v); setAt(0); setMoved(false); }} icon={IconSearch} placeholder={opts.overlay ? "Lay a channel over it" : "Channel, unit or pane"} data-autofocus data-t="channel-search"
        role="combobox" aria-expanded="true" aria-controls="nx-logs-results" aria-activedescendant={rows[cur] ? `nx-logs-r${cur}` : undefined}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const n = Math.max(0, Math.min(rows.length - 1, cur + (e.key === "ArrowDown" ? 1 : -1)));
            setAt(n);
            setMoved(true);
            document.getElementById(`nx-logs-r${n}`)?.scrollIntoView({ block: "nearest" });
          } else if (e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            choose(rows[cur]);
          }
        }} />
      <div className="nx-logs-res nx-scroll" role="listbox" id="nx-logs-results" aria-label="Channels">
        {none && run && <p className="nx-q nx-logs-nofind">No channel or pane is called that.</p>}
        {rows.map((r, i) => (
          <div key={r.id}>
            {r.head && <div className="nx-logs-rh nx-q nx-s12">{r.head}</div>}
            <button type="button" role="option" id={`nx-logs-r${i}`} aria-selected={i === cur} tabIndex={-1} className={cx("nx-logs-rr", i === cur && "nx-on")} onPointerMove={() => i !== cur && !none && setAt(i)} onClick={() => choose(r)}>
              <span className="nx-cut">{r.title}</span>
              <span className="nx-q nx-s12">{used.has(r.id) ? "On screen" : r.fact}</span>
              <span className="nx-q nx-s12 nx-logs-ru">{r.mark}</span>
            </button>
          </div>
        ))}
        {!run && <p className="nx-q">Open a log first.</p>}
      </div>
      <div className="nx-logs-rf2 nx-q nx-s12">
        <span>{run ? `${run.store.list().length.toLocaleString("en-US")} channels in this run` : ""}</span>
        <span>{ui.getState().pane ? "Enter adds it under the selected pane" : "Enter adds it at the end"}</span>
      </div>
    </div>
  );
}
