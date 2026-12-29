// The log view: a data file from start to finish as MoTeC-style time traces,
// with the channel list beside it. The default view of a data set, and the
// top of every collection (there with the collection's keep mask shaded).

import { useMemo, useState } from "react";
import { IconLayoutSidebarLeftCollapse, IconLayoutSidebarLeftExpand } from "@tabler/icons-react";
import { CHANNEL_DEF, channelData, channelRefs, extraRef, type ChannelId, type TireDataset } from "@helios/tire-core";
import { ChannelPanel, TRACE_PALETTE, type PanelChannel } from "../charts/ChannelPanel";
import { TimePlot, type TraceChannel, type TraceLimit } from "../charts/TimePlot";
import { displayUnit, toDisplay } from "../lib/format";
import { Popup, Seg, Tb } from "../nx/kit";
import { datasetOf } from "../project/cache";
import type { DatasetItem, TraceView } from "../project/types";

const DEFAULT_ON: string[] = ["FZ", "SA", "SL", "IA", "P", "FY", "FX", "MZ"];

const isChannelId = (ref: string): ref is ChannelId => ref in CHANNEL_DEF;

/** Display-unit copy of a channel, cached on the source array. */
const shown = new WeakMap<Float64Array, Float64Array>();
function displayData(ref: string, data: Float64Array): Float64Array {
  if (!isChannelId(ref) || toDisplay(ref, 1) === 1) return data;
  let out = shown.get(data);
  if (!out) {
    const k = toDisplay(ref, 1);
    out = new Float64Array(data.length);
    for (let i = 0; i < data.length; i++) out[i] = data[i] * k;
    shown.set(data, out);
  }
  return out;
}

const ranges = new WeakMap<Float64Array, [number, number]>();
function minMax(data: Float64Array): [number, number] {
  let r = ranges.get(data);
  if (!r) {
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < data.length; i++) {
      const v = data[i];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    r = [lo, hi];
    ranges.set(data, r);
  }
  return r;
}

function ascending(x: Float64Array): boolean {
  for (let i = 1; i < x.length; i++) if (!(x[i] >= x[i - 1])) return false;
  return true;
}
const asc = new WeakMap<Float64Array, boolean>();

export interface LogChannel {
  ref: string;
  label: string;
  unit: string;
  data: Float64Array;
  tire: boolean;
}

/** Plain data for a log: a dataset, the file units of its raw columns, and a label. */
export interface LogData {
  ds: TireDataset;
  units: Record<string, string>;
  name: string;
}

/** Every channel of a dataset: mapped tire channels (display units) then the other logged columns (`units` by raw column name). */
export function channelsOf(ds: TireDataset, units: Record<string, string>): LogChannel[] {
  return channelRefs(ds).map((ref) => {
    const raw = channelData(ds, ref)!;
    if (isChannelId(ref)) return { ref, label: ref, unit: displayUnit(ref), data: displayData(ref, raw), tire: true };
    return { ref, label: ref, unit: units[ref] ?? "", data: raw, tire: false };
  });
}

const rawUnits = new WeakMap<DatasetItem["raw"], Record<string, string>>();
function unitsOfRaw(raw: DatasetItem["raw"]): Record<string, string> {
  let u = rawUnits.get(raw);
  if (!u) {
    u = {};
    for (const c of raw.columns) u[extraRef(c.name)] = c.unit;
    rawUnits.set(raw, u);
  }
  return u;
}

/** Every channel of a data set: mapped tire channels (display units) then the other logged columns. */
export function logChannels(item: DatasetItem, ds: TireDataset = datasetOf(item)): LogChannel[] {
  return channelsOf(ds, unitsOfRaw(item.raw));
}

export function defaultViewFor(ds: TireDataset): TraceView {
  const refs = channelRefs(ds);
  const on = DEFAULT_ON.filter((r) => refs.includes(r));
  return { on: on.length ? on : refs.slice(0, 6), colors: {}, layout: "stacked", x: "time", minmax: false };
}

export function defaultView(item: DatasetItem): TraceView {
  return defaultViewFor(datasetOf(item));
}

export function colorOf(view: TraceView, ref: string, refs: string[]): string {
  return view.colors[ref] ?? TRACE_PALETTE[Math.max(0, refs.indexOf(ref)) % TRACE_PALETTE.length];
}

/** x for a source: time when it has an ascending ET channel, else the file row. */
export function logX(ds: TireDataset, want: TraceView["x"]): { x: Float64Array; label: string; by: "time" | "sample" } {
  const et = ds.ch.ET;
  if (want === "time" && et) {
    let ok = asc.get(et);
    if (ok === undefined) asc.set(et, (ok = ascending(et)));
    if (ok) return { x: et, label: "time (s)", by: "time" };
  }
  const x = new Float64Array(ds.n);
  for (let i = 0; i < ds.n; i++) x[i] = ds.row ? ds.row[i] : i;
  return { x, label: "sample", by: "sample" };
}

export function LogView({
  sources,
  data,
  view,
  onView,
  masks,
  limits,
  selection,
  onSelect,
  source,
  onSource,
  extraToolbar,
}: {
  /** Data sets to show (ignored when `data` is given). */
  sources?: DatasetItem[];
  /** Plain data to show instead of data sets. */
  data?: LogData[];
  view: TraceView;
  onView: (v: TraceView) => void;
  /** Per source: 1 = kept by the collection. */
  masks?: Uint8Array[];
  /** Filter bounds, by channel ref, in canonical units (converted here). */
  limits?: TraceLimit[];
  selection?: [number, number] | null;
  onSelect?: (r: [number, number] | null) => void;
  source?: number;
  onSource?: (i: number) => void;
  extraToolbar?: React.ReactNode;
}) {
  const [panel, setPanel] = useState(true);
  const entries = useMemo<LogData[]>(() => data ?? (sources ?? []).map((item) => ({ ds: datasetOf(item), units: unitsOfRaw(item.raw), name: item.name })), [data, sources]);
  const k = Math.max(0, Math.min(source ?? 0, entries.length - 1));
  const { ds, units } = entries[k];
  const chans = useMemo(() => channelsOf(ds, units), [ds, units]);
  const refs = chans.map((c) => c.ref);
  const byRef = new Map(chans.map((c) => [c.ref, c]));
  const { x, label: xLabel } = useMemo(() => logX(ds, view.x), [ds, view.x]);
  const rows = useMemo(() => (view.x === "sample" ? x : logX(ds, "sample").x), [ds, view.x, x]);

  // Stable identities so the plot only redraws its traces when they change.
  const traceKey = view.on.map((r) => `${r}:${colorOf(view, r, refs)}`).join("|");
  const traces: TraceChannel[] = useMemo(
    () =>
      view.on
        .map((r) => byRef.get(r))
        .filter((c): c is LogChannel => !!c)
        .map((c) => ({ id: c.ref, label: c.label, unit: c.unit, color: colorOf(view, c.ref, refs), data: c.data })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chans, traceKey],
  );

  const panelRows: PanelChannel[] = [...view.on.filter((r) => byRef.has(r)), ...refs.filter((r) => !view.on.includes(r))]
    .map((r) => byRef.get(r)!)
    .map((c) => {
      const [lo, hi] = minMax(c.data);
      return { id: c.ref, label: c.label, unit: c.unit, color: colorOf(view, c.ref, refs), on: view.on.includes(c.ref), min: lo, max: hi, group: c.tire ? "Tire channels" : "Other logged" };
    });

  const limitKey = JSON.stringify(limits ?? null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const shownLimits = useMemo(() => limits?.map((l) => (isChannelId(l.channelId) ? { ...l, min: l.min === null ? null : toDisplay(l.channelId, l.min), max: l.max === null ? null : toDisplay(l.channelId, l.max) } : l)), [limitKey]);

  return (
    <div className="tl-lv">
      <div className="tl-lvbar">
        <Tb icon={panel ? IconLayoutSidebarLeftCollapse : IconLayoutSidebarLeftExpand} label={panel ? "Hide channel list" : "Show channel list"} onClick={() => setPanel(!panel)} />
        {entries.length > 1 && (
          <Popup sm width={200} value={String(k)} onChange={(v) => onSource?.(Number(v))} options={entries.map((s, i) => ({ value: String(i), label: s.name }))} title="Which source to show" />
        )}
        <Seg<TraceView["layout"]>
          value={view.layout}
          onChange={(layout) => onView({ ...view, layout })}
          options={[
            { value: "stacked", label: "Stacked" },
            { value: "overlay", label: "Overlay" },
          ]}
        />
        <Seg<TraceView["x"]>
          value={view.x}
          onChange={(xv) => onView({ ...view, x: xv })}
          options={[
            { value: "time", label: "Time", disabled: !ds.ch.ET },
            { value: "sample", label: "Sample" },
          ]}
        />
        <span className="nx-q tl-small">
          {ds.n.toLocaleString()} samples{masks?.[k] ? ` · ${countOnes(masks[k]).toLocaleString()} kept` : ""}
        </span>
        <span className="tl-grow" />
        {extraToolbar}
      </div>
      <div className={`tl-lvbody${panel ? "" : " tl-nopanel"}`}>
        {panel && (
          <div className="tl-lvpanel">
            <ChannelPanel
              channels={panelRows}
              onToggle={(id, on) => onView({ ...view, on: on ? [...view.on, id] : view.on.filter((r) => r !== id) })}
              onToggleAll={(on) => onView({ ...view, on: on ? [...view.on, ...refs.filter((r) => !view.on.includes(r))] : [] })}
              onColor={(id, hex) => onView({ ...view, colors: { ...view.colors, [id]: hex } })}
              onMove={(id, dir) => {
                const i = view.on.indexOf(id);
                const j = i + dir;
                if (i < 0 || j < 0 || j >= view.on.length) return;
                const on = view.on.slice();
                [on[i], on[j]] = [on[j], on[i]];
                onView({ ...view, on });
              }}
              showMinMax={view.minmax}
              onShowMinMax={(minmax) => onView({ ...view, minmax })}
            />
          </div>
        )}
        <div className="tl-lvplot">
          <TimePlot x={x} xLabel={xLabel} channels={traces} layout={view.layout} mask={masks?.[k]} limits={shownLimits} selection={selection} onSelect={onSelect} time={ds.ch.ET} sample={rows} />
        </div>
      </div>
    </div>
  );
}

function countOnes(m: Uint8Array): number {
  let n = 0;
  for (let i = 0; i < m.length; i++) n += m[i];
  return n;
}
