/* A shipped widget inside a pane, with its own configuration and drawing. */
import { useCallback, useMemo } from "react";
import { widgetRegistry } from "@helios/widgets";
import { logs, useLogs } from "../../lib/logs/logs-store";
import { buildWidgetProps } from "../../lib/logs/widget-slices";
import { useThemeVersion } from "../../lib/theme";
import { ErrorBoundary } from "../../components/ErrorBoundary";
import type { TileSpec } from "../../workspaces/types";
import type { WidgetPane } from "./layouts";
import { patchWidget, useUi, type Pair } from "./model";
import { channelName } from "./names";
import { DRAWN, Gauge } from "./Gauge";
import { Histogram, TimeReport } from "./Histogram";

const WORDS: Record<string, string> = {
  xy_plot: "XY plot", fft: "Spectrum", histogram: "Histogram", gps_track: "Track map", lap_panel: "Laps", time_report: "Time report", sector_table: "Sectors",
  channel_report: "Channel report", values_table: "Values", zone_stats: "Between markers", numeric_readout: "Number", round_gauge: "Round gauge", bar_gauge: "Bar gauge",
  engine_bar: "RPM bar", steering_wheel: "Steering wheel", tire_grid: "Tires", strip_chart: "Strip chart", lap_delta: "Delta",
};
export const widgetWord = (type: string): string => WORDS[type] ?? (widgetRegistry.has(type) ? widgetRegistry.get(type).label : type);

const plain = (s: string) => s.replace(/[\u2013\u2014]/g, "-").replace(/\u00b7/g, ",").replace(/[^\x20-\x7e]/g, "").replace(/\s+/g, " ").trim();

export function hostedLabel(p: WidgetPane, pair: Pair): string {
  const w = widgetRegistry.has(p.type) ? widgetRegistry.get(p.type) : null;
  const list = (pair.run?.store.list() ?? []).map((m) => ({ ...m, display_name: channelName(m) }));
  const sub = w?.summarize?.(p.config, list);
  return sub ? `${widgetWord(p.type)}, ${plain(sub)}` : widgetWord(p.type);
}

export function HostedPane({ pane, pair }: { pane: WidgetPane; pair: Pair }) {
  if (DRAWN.has(pane.type)) return pair.run ? <Gauge pane={pane} run={pair.run} /> : null;
  return <Hosted pane={pane} pair={pair} />;
}

function Hosted({ pane, pair }: { pane: WidgetPane; pair: Pair }) {
  const sessions = useLogs((s) => s.sessions);
  const selection = useLogs((s) => s.selection);
  const whole = useUi((s) => s.whole);
  const theme = useThemeVersion();
  const run = pair.run;
  // The shipped widgets read every run at the same clock: a whole run joins them only when both clocks begin together.
  const apart = !!pair.ref && !pair.ref.lap && Math.abs(pair.ref.startUs - (pair.main?.startUs ?? 0)) > 1000;
  const other = pair.ref && !apart && pair.ref.session.id !== run?.id ? pair.ref.session : null;
  const revision = (run?.store.revision ?? 0) + (other?.store.revision ?? 0);
  // The run on screen and the one it is compared with; more only as overlaid laps.
  const visible = useMemo(() => {
    const ids = new Set([run?.id, other?.id, ...pair.overlays.map((o) => o.subject.session.id)]);
    return sessions.filter((s) => ids.has(s.id));
  }, [sessions, run, other, pair.overlays]);
  const data = useMemo(
    () => (run ? buildWidgetProps({ widgetType: pane.type, config: pane.config }, run, visible) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pane.type, pane.config, run, visible, revision],
  );
  const channels = useMemo(() => run?.store.list() ?? [], [run, revision]);
  const onConfig = useCallback((c: unknown) => patchWidget(pane.id, (p) => ({ ...p, config: c as TileSpec["config"] })), [pane.id]);
  const sel = useMemo(() => (whole ? { ...selection } : { main: pair.mainRef, ref: pair.refRef, overlays: pair.overlays.map((o) => o.ref) }), [whole, selection, pair]);
  if (!run || !data) return null;
  if (pane.type === "histogram") return <Histogram pane={pane} run={run} overlays={data.overlays} />;
  if (pane.type === "time_report") return <TimeReport pane={pane} overlays={data.overlays} />;
  const R = data.widget.Render;
  return (
    <div className="nx-logs-host">
      <ErrorBoundary label={widgetWord(pane.type)} compact>
        <R
          key={`${theme}:${run.laps?.cacheKey ?? ""}:${revision}`}
          config={pane.config}
          slice={data.slice}
          cursorEmitter={logs.cursor}
          timeRange={{ startUs: data.range.startUs, endUs: data.range.endUs }}
          overlays={data.overlays}
          viewState={logs.view}
          laps={run.laps}
          lapSelectionEmitter={logs.lapSelection}
          lapSelection={sel}
          gpsPickerEmitter={logs.picker}
          availableChannels={channels}
          onConfigChange={onConfig}
        />
      </ErrorBoundary>
    </div>
  );
}
