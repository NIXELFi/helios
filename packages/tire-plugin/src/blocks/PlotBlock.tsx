import { useEffect, useMemo, useRef, useState } from "react";
import { IconClipboard, IconCopy, IconFileTypeCsv, IconLayoutColumns, IconPhoto, IconRulerMeasure, IconX } from "@tabler/icons-react";
import type { ChannelId } from "@helios/tire-core";
import { chartBlob, chartBounds, chartPng } from "../charts/chartDraw";
import { setExportLight, useExportLight, withExportInk } from "../charts/theme";
import { PlotCanvas } from "../charts/PlotCanvas";
import { DASH_PATTERN, LEGEND_POS, type Band, type ChartView, type DashStyle, type LegendPos } from "../charts/plotSpec";
import { AddButton, FixedSection, TiresSection, VariationsSection, type Edit } from "./PlotVary";
import { copyPng as copyImage, toast } from "../host";
import { exportFile } from "../lib/exportFile";
import { defaultRange, INPUT_IDS, quantity, QUANTITIES } from "../lib/customPlot";
import { slug } from "../lib/format";
import { buildPlot, defaultCustom, plotCsv, rawPlot, stylable, variations, type PlotView } from "../lib/plotSeries";
import { ColorPicker } from "../nx/ColorPicker";
import { Btn, Check, Cmd, Empty, Icon, NumField, Popup, Sec, Seg, Switch, Tb, TextField } from "../nx/kit";
import { duplicateItem, editCompare, editPlot, newCompare, PLOT_LABEL, setPlotCamera, setPlotStyle } from "../project/actions";
import { findItem, logOnly, refOf, useProject } from "../project/store";
import type { AxisStyle, CustomPlot, InputId, PlotItem, PlotKind, SeriesStyle } from "../project/types";
import { Frame } from "../shell/Frame";
import { ItemInspector } from "../shell/ItemInspector";
import { MenuButton, type MenuItem } from "../shell/Menu";

const KINDS = (Object.keys(PLOT_LABEL) as PlotKind[]).map((k) => ({ value: k, label: PLOT_LABEL[k] }));
const CHANNELS: ChannelId[] = ["SA", "SL", "IA", "FZ", "FY", "FX", "MZ", "MX", "P", "V", "ET", "RL", "TSTC"];
const LEGENDS = LEGEND_POS.map((o) => ({ value: o.value, label: o.label }));
const DASHES: { value: DashStyle; label: string }[] = [
  { value: "solid", label: "Solid" },
  { value: "dash", label: "Dash" },
  { value: "dot", label: "Dot" },
  { value: "dashdot", label: "Dash-dot" },
  { value: "longdash", label: "Long dash" },
];
const MAX_SERIES = 24;

const sig3 = (x: number) => Number(x.toPrecision(3));
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const clean10 = (x: number) => Number(x.toPrecision(10));
const isInput = (id: string): id is InputId => (INPUT_IDS as string[]).includes(id);

// ── block ──────────────────────────────────────────────────────────────────

export function PlotBlock({ id }: { id: string }) {
  const p = useProject((x) => x);
  const plot = findItem(p, "plot", id);
  const chartRef = useRef<HTMLDivElement>(null);
  const view = useMemo(() => (plot ? buildPlot(p, plot) : null), [p, plot]);
  const [zoom, setZoom] = useState<ChartView | null>(null);
  const kind = plot?.kind;
  useEffect(() => setZoom(null), [id, kind]);
  if (!plot || !view) return <Frame title="Plot">{<Empty title="This plot was deleted" />}</Frame>;

  const edit: Edit = (fn, what) => editPlot(plot.id, fn, [what]);
  const height = plot.style?.height ?? 520;
  const spec = view.type === "chart" ? view.spec : null;
  const is3d = !!spec?.mesh;
  // The saved view (style.camera is already folded into spec.mesh.camera).
  const camera = spec?.mesh?.camera ?? undefined;

  const size = () => {
    const el = chartRef.current;
    return el ? { el, w: Math.max(200, Math.round(el.clientWidth)), h: height } : null;
  };
  const savePng = async () => {
    const s = size();
    if (!s || !spec) return;
    if (await exportFile(`${slug(plot.name)}.png`, () => withExportInk(s.el, (el) => chartPng(spec, el, { view: zoom, camera, w: s.w, h: s.h, scale: 2 })))) {
      logOnly({ kind: "export", item: refOf("plot", plot), summary: `Exported plot “${plot.name}” as PNG` });
      toast("Saved PNG");
    }
  };
  const copyPng = async () => {
    const s = size();
    if (!s || !spec) return;
    if (await copyImage(await withExportInk(s.el, (el) => chartBlob(spec, el, { view: zoom, camera, w: s.w, h: s.h, scale: 2 })))) toast("Copied plot image");
    else toast("Couldn't copy here — use Save PNG", "warn");
  };
  const exportCsv = async () => {
    if (await exportFile(`${slug(plot.name)}.csv`, () => plotCsv(view))) {
      logOnly({ kind: "export", item: refOf("plot", plot), summary: `Exported plot “${plot.name}” data as CSV` });
      toast("Saved CSV");
    }
  };
  const axesToZoom = () => {
    if (!zoom) return;
    setPlotStyle(
      plot.id,
      {
        x: { ...plot.style?.x, min: sig3(Math.min(zoom.x0, zoom.x1)), max: sig3(Math.max(zoom.x0, zoom.x1)) },
        y: { ...plot.style?.y, min: sig3(Math.min(zoom.y0, zoom.y1)), max: sig3(Math.max(zoom.y0, zoom.y1)) },
      },
      "axis limits",
    );
    setZoom(null);
  };

  const compareItems: MenuItem[] = [
    ...(p.compares.length ? ([{ head: "Add to comparison" }] as MenuItem[]) : []),
    ...p.compares.map<MenuItem>((c) => ({
      label: c.name,
      disabled: c.plotIds.includes(plot.id),
      hint: c.plotIds.includes(plot.id) ? "added" : undefined,
      onClick: () => editCompare(c.id, (x) => ({ ...x, plotIds: [...x.plotIds, plot.id] }), ["plots"]),
    })),
    ...(p.compares.length ? (["sep"] as MenuItem[]) : []),
    { label: "New comparison", onClick: () => void newCompare([plot.id]) },
  ];

  return (
    <Frame
      title={plot.name}
      kind={`Plot · ${PLOT_LABEL[plot.kind]}`}
      center={
        <Popup<PlotKind>
          sm
          width={190}
          value={plot.kind}
          onChange={(k) => edit((pl) => ({ ...pl, kind: k, ...(k === "custom" && !pl.custom ? { custom: defaultCustom() } : {}) }), "kind")}
          options={KINDS}
        />
      }
      commands={
        <>
          <Tb icon={IconCopy} label="Duplicate plot" onClick={() => duplicateItem("plot", plot.id)} />
          {zoom && !is3d && <Tb icon={IconRulerMeasure} label="Set the axes to the zoomed range" onClick={axesToZoom} />}
          <MenuButton
            label="Compare"
            className="nx-btn nx-sm"
            right
            trigger={
              <>
                <Icon as={IconLayoutColumns} />
                Compare
              </>
            }
            items={compareItems}
          />
          <Btn sm icon={IconFileTypeCsv} disabled={view.type === "empty"} onClick={() => void exportCsv()}>
            CSV
          </Btn>
          <Btn sm icon={IconPhoto} disabled={view.type === "empty"} onClick={() => void savePng()}>
            PNG
          </Btn>
        </>
      }
      inspector={
        <ItemInspector kind="plot" item={plot}>
          <PlotSettings plot={plot} view={view} edit={edit} />
        </ItemInspector>
      }
    >
      <div className="tl-pad">
        {view.type === "chart" && view.note && <p className="nx-q tl-small tl-pl-note">{view.note}</p>}
        {view.type === "empty" ? (
          <Empty title="Nothing to draw">{view.reason}</Empty>
        ) : (
          <div ref={chartRef}>
            <PlotCanvas
              key={plot.id}
              spec={view.spec}
              height={height}
              view={zoom}
              onViewChange={setZoom}
              camera={camera}
              onCameraChange={(c) => setPlotCamera(plot.id, c)}
              tools={
                <>
                  <Tb icon={IconClipboard} label="Copy image" onClick={() => void copyPng()} />
                  <Tb icon={IconPhoto} label="Save PNG" onClick={() => void savePng()} />
                </>
              }
            />
          </div>
        )}
      </div>
    </Frame>
  );
}

// ── custom plot section ────────────────────────────────────────────────────

const quantityLabel = (id: string) => {
  const q = quantity(id);
  return q ? `${q.label} (${q.unit}) · ${q.group}` : id;
};
const INPUT_OPTS = INPUT_IDS.map((i) => ({ value: i as string, label: quantityLabel(i) }));
const ANY_OPTS = QUANTITIES.map((q) => ({ value: q.id, label: quantityLabel(q.id) }));
const OUT_OPTS = QUANTITIES.filter((q) => !q.input && q.group !== "Data only").map((q) => ({ value: q.id, label: quantityLabel(q.id) }));

function CustomSection({ plot, edit }: { plot: PlotItem; edit: Edit }) {
  const c: CustomPlot = plot.custom ?? defaultCustom();
  const heat = c.type === "heat" || c.type === "mesh";
  const mesh = c.type === "mesh";
  const set = (fn: (c: CustomPlot) => CustomPlot, what: string) => edit((pl) => ({ ...pl, custom: fn(pl.custom ?? defaultCustom()) }), what);

  const setType = (type: "xy" | "heat" | "mesh") =>
    set((cc) => {
      if (type === "xy") return { ...cc, type };
      const x = isInput(cc.x) ? cc.x : "SA";
      const y = isInput(cc.y) && cc.y !== x ? cc.y : x === "FZ" ? "IA" : "FZ";
      const [f, t] = defaultRange(x as InputId);
      const [yf, yt] = defaultRange(y as InputId);
      return { ...cc, type, x, y, z: cc.z && !isInput(cc.z) ? cc.z : "FY", sweep: { var: x as InputId, from: f, to: t }, yFrom: yf, yTo: yt };
    }, "plot type");

  const setX = (x: string) =>
    set((cc) => {
      if (!isInput(x)) return { ...cc, x };
      const [f, t] = defaultRange(x);
      let y = cc.y;
      if (heat && y === x) y = INPUT_IDS.find((i) => i !== x && i !== "SA") ?? "FZ";
      return { ...cc, x, y, sweep: { var: x, from: f, to: t } };
    }, "x quantity");
  const setY = (y: string) =>
    set((cc) => {
      if (!heat || !isInput(y)) return { ...cc, y };
      const [f, t] = defaultRange(y);
      return { ...cc, y, yFrom: f, yTo: t, x: cc.x === y ? (INPUT_IDS.find((i) => i !== y) ?? "SA") : cc.x };
    }, "y quantity");
  const setSweepVar = (v: InputId) => {
    const [f, t] = defaultRange(v);
    set((cc) => ({ ...cc, sweep: { var: v, from: f, to: t } }), "sweep");
  };

  return (
    <Sec title="Setup" fold="plot.setup" defaultOpen summary={`${quantity(c.y)?.label ?? c.y} vs ${quantity(c.x)?.label ?? c.x}`}>
      <div className="tl-block">
        <Seg<"xy" | "heat" | "mesh"> value={c.type} onChange={setType} options={[{ value: "xy", label: "Curves" }, { value: "heat", label: "Heat map" }, { value: "mesh", label: "Mesh" }]} />
        <div className="tl-row">
          <span className="tl-lab0">X</span>
          <Popup sm width={200} value={c.x} onChange={setX} options={heat ? INPUT_OPTS : ANY_OPTS} />
        </div>
        <div className="tl-row">
          <span className="tl-lab0">Y</span>
          <Popup sm width={200} value={c.y} onChange={setY} options={heat ? INPUT_OPTS.filter((o) => o.value !== c.x) : ANY_OPTS} />
        </div>
        {heat && (
          <div className="tl-row">
            <span className="tl-lab0">Colour (Z)</span>
            <Popup sm width={200} value={c.z ?? "FY"} onChange={(z) => set((cc) => ({ ...cc, z }), "z quantity")} options={OUT_OPTS} />
          </div>
        )}
        <div className="tl-row">
          <span className="tl-lab0">{heat ? "X range" : "Sweep"}</span>
          {!heat && (
            <Popup
              sm
              width={104}
              value={c.sweep.var}
              disabled={isInput(c.x)}
              title={isInput(c.x) ? "Follows the X quantity" : undefined}
              onChange={(v) => setSweepVar(v as InputId)}
              options={INPUT_IDS.map((i) => ({ value: i, label: quantity(i)?.label ?? i }))}
            />
          )}
          <NumField value={c.sweep.from} width={72} onCommit={(v) => v !== null && set((cc) => ({ ...cc, sweep: { ...cc.sweep, from: v } }), "sweep")} title="From" />
          <span className="nx-q">to</span>
          <NumField value={c.sweep.to} width={72} onCommit={(v) => v !== null && set((cc) => ({ ...cc, sweep: { ...cc.sweep, to: v } }), "sweep")} title="To" />
        </div>
        {heat && (
          <>
            <div className="tl-row">
              <span className="tl-lab0">Y range</span>
              <NumField value={c.yFrom ?? null} width={72} onCommit={(v) => v !== null && set((cc) => ({ ...cc, yFrom: v }), "y range")} title="From" />
              <span className="nx-q">to</span>
              <NumField value={c.yTo ?? null} width={72} onCommit={(v) => v !== null && set((cc) => ({ ...cc, yTo: v }), "y range")} title="To" />
            </div>
            {mesh ? (
              <div className="tl-row">
                <span className="tl-lab0">Style</span>
                <Seg<"mesh" | "surface">
                  value={c.meshStyle ?? "mesh"}
                  onChange={(m) => set((cc) => ({ ...cc, meshStyle: m }), "mesh style")}
                  options={[{ value: "mesh", label: "Mesh" }, { value: "surface", label: "Surface" }]}
                />
              </div>
            ) : (
              <div className="tl-row">
                <span className="tl-lab0">Contours</span>
                <NumField value={c.contours ?? 8} width={72} onCommit={(v) => v !== null && set((cc) => ({ ...cc, contours: clamp(Math.round(v), 0, 30) }), "contours")} />
              </div>
            )}
            <div className="tl-row">
              <span className="tl-lab0">Colormap</span>
              <Seg<"diverging" | "sequential">
                value={c.colormap ?? "diverging"}
                onChange={(m) => set((cc) => ({ ...cc, colormap: m }), "colormap")}
                options={[{ value: "diverging", label: "Diverging" }, { value: "sequential", label: "Sequential" }]}
              />
            </div>
          </>
        )}
      </div>
    </Sec>
  );
}

// ── inspector ──────────────────────────────────────────────────────────────

const rawSpecOf = (v: PlotView) => (v.type === "chart" ? v.spec : null);

const dashOf = (d: number[] | undefined): DashStyle => {
  if (!d || d.length === 0) return "solid";
  return (Object.keys(DASH_PATTERN) as DashStyle[]).find((k) => DASH_PATTERN[k].join() === d.join()) ?? "solid";
};

const niceFloor = (x: number, step: number) => clean10(Math.floor(x / step + 1e-9) * step);
const niceCeil = (x: number, step: number) => clean10(Math.ceil(x / step - 1e-9) * step);
function niceStep(span: number): number {
  const t = span / 20;
  if (!(t > 0)) return 1;
  const pow = Math.pow(10, Math.floor(Math.log10(t)));
  const f = t / pow;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * pow;
}

function PlotSettings({ plot, view, edit }: { plot: PlotItem; view: PlotView; edit: Edit }) {
  const p = useProject((x) => x);
  const raw = useMemo(() => rawPlot(p, plot), [p, plot]);
  const series = useMemo(() => stylable(raw), [raw]);
  // Colour each series is drawn in now (data points follow their curve's colour), for the swatches.
  const drawn = useMemo(() => new Map(view.type === "chart" ? view.spec.series.map((s) => [s.key, s.color] as const) : []), [view]);
  const [allSeries, setAllSeries] = useState(false);
  const exportLight = useExportLight();
  const isChannels = plot.kind === "channels";
  const isCustom = plot.kind === "custom";
  const is3d = !!rawSpecOf(raw)?.mesh;
  const usesData = plot.kind !== "carpet" || plot.carpetView === "mesh";
  const overlay = usesData && !isChannels && plot.modelIds.some((id) => p.models.some((m) => m.id === id));
  const vs = useMemo(() => variations(p, plot), [p, plot]);
  const st = plot.style ?? {};
  const rawSpec = raw.type === "chart" ? raw.spec : null;
  const style = (patch: Parameters<typeof setPlotStyle>[1], what: string) => setPlotStyle(plot.id, patch, what);

  const toggle = (key: "collectionIds" | "datasetIds", id: string, on: boolean) =>
    edit((pl) => ({ ...pl, [key]: on ? [...(pl[key] ?? []), id] : (pl[key] ?? []).filter((x) => x !== id) }), "test data");
  const chosenData = [
    ...plot.collectionIds.map((id) => ({ key: "collectionIds" as const, id, name: p.collections.find((c) => c.id === id)?.name })),
    ...(plot.datasetIds ?? []).map((id) => ({ key: "datasetIds" as const, id, name: p.datasets.find((d) => d.id === id)?.name })),
  ].filter((d) => d.name !== undefined);
  const moreProc = p.collections.filter((c) => !plot.collectionIds.includes(c.id));
  const moreSets = p.datasets.filter((d) => !(plot.datasetIds ?? []).includes(d.id));
  const dataItems: MenuItem[] = [
    ...(moreProc.length ? [{ head: "Processed data" }, ...moreProc.map((c) => ({ label: c.name, onClick: () => toggle("collectionIds", c.id, true) }))] : []),
    ...(moreSets.length ? [{ head: "Data sets" }, ...moreSets.map((d) => ({ label: d.name, onClick: () => toggle("datasetIds", d.id, true) }))] : []),
  ];

  // series styling
  const setSeries = (key: string, patch: Partial<SeriesStyle>) => {
    const next: SeriesStyle = { ...st.series?.[key], ...patch };
    for (const k of Object.keys(next) as (keyof SeriesStyle)[]) if (next[k] === undefined) delete next[k];
    const all = { ...st.series };
    if (Object.keys(next).length) all[key] = next;
    else delete all[key];
    style({ series: all }, "series style");
  };

  // axes
  const setAxis = (ax: "x" | "y", patch: Partial<AxisStyle>) => {
    const next: AxisStyle = { ...st[ax], ...patch };
    for (const k of Object.keys(next) as (keyof AxisStyle)[]) if (next[k] === undefined) delete next[k];
    style({ [ax]: Object.keys(next).length ? next : undefined }, `${ax} axis`);
  };

  // bands
  const bands = st.bands ?? [];
  const setBands = (next: Band[]) => style({ bands: next }, "shaded ranges");
  const patchBand = (id: string, patch: Partial<Band>) => setBands(bands.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  const newId = () => `band-${Math.random().toString(36).slice(2, 8)}`;
  const addBand = () => {
    const b = view.type === "chart" ? chartBounds(view.spec) : null;
    const x0 = b ? Math.min(b.x0, b.x1) : 0;
    const x1 = b ? Math.max(b.x0, b.x1) : 1;
    const w = x1 - x0;
    setBands([...bands, { id: newId(), axis: "x", from: sig3(x0 + w * 0.25), to: sig3(x0 + w * 0.75) }]);
  };
  const dataX = useMemo(() => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of rawSpec?.series ?? []) {
      if (s.mode !== "points") continue;
      const n = Math.min(s.x.length, s.y.length);
      for (let i = 0; i < n; i++) {
        const x = s.x[i];
        if (Number.isFinite(x)) {
          if (x < lo) lo = x;
          if (x > hi) hi = x;
        }
      }
    }
    return hi > lo ? { lo, hi } : null;
  }, [rawSpec]);
  const addDataBand = () => {
    if (!dataX) return;
    const step = niceStep(dataX.hi - dataX.lo);
    setBands([...bands, { id: newId(), axis: "x", from: niceFloor(dataX.lo, step), to: niceCeil(dataX.hi, step), label: "Data range" }]);
  };

  const shown = allSeries ? series : series.slice(0, MAX_SERIES);
  const titleOn = st.title !== "";

  return (
    <>
      {isCustom && <CustomSection plot={plot} edit={edit} />}
      {(plot.kind === "k-fz" || plot.kind === "carpet") && (
        <Sec title="Setup" fold="plot.setup" defaultOpen summary={plot.kind === "carpet" ? `${plot.carpetOut}, ${plot.carpetView === "mesh" ? "mesh" : "heat map"}` : { Kya: "cornering", Kxk: "slip", Kyg: "camber" }[plot.stiffness]}>
          <div className="tl-block">
            {plot.kind === "k-fz" ? (
              <Seg<PlotItem["stiffness"]>
                value={plot.stiffness}
                onChange={(v) => edit((pl) => ({ ...pl, stiffness: v }), "stiffness")}
                options={[
                  { value: "Kya", label: "Cornering" },
                  { value: "Kxk", label: "Slip" },
                  { value: "Kyg", label: "Camber" },
                ]}
              />
            ) : (
              <>
                <Seg<PlotItem["carpetOut"]>
                  value={plot.carpetOut}
                  onChange={(v) => edit((pl) => ({ ...pl, carpetOut: v }), "output")}
                  options={[
                    { value: "Fy", label: "Fy" },
                    { value: "Mz", label: "Mz" },
                  ]}
                />
                <Seg<"heat" | "mesh">
                  value={plot.carpetView ?? "heat"}
                  onChange={(v) => edit((pl) => ({ ...pl, carpetView: v }), "carpet view")}
                  options={[
                    { value: "heat", label: "Heat map" },
                    { value: "mesh", label: "Mesh" },
                  ]}
                />
                {plot.carpetView === "mesh" && (
                  <Seg<"mesh" | "surface">
                    value={plot.meshStyle ?? "mesh"}
                    onChange={(v) => edit((pl) => ({ ...pl, meshStyle: v }), "mesh style")}
                    options={[
                      { value: "mesh", label: "Mesh" },
                      { value: "surface", label: "Surface" },
                    ]}
                  />
                )}
              </>
            )}
          </div>
        </Sec>
      )}
      {isChannels && (
        <Sec title="Channels" fold="plot.setup" defaultOpen summary={`${plot.y} vs ${plot.x}`}>
          <div className="tl-block">
            <div className="tl-row">
              <span className="tl-lab0">X</span>
              <Popup sm width={100} value={plot.x} onChange={(v) => edit((pl) => ({ ...pl, x: v }), "x channel")} options={CHANNELS.map((c) => ({ value: c, label: c }))} />
            </div>
            <div className="tl-row">
              <span className="tl-lab0">Y</span>
              <Popup sm width={100} value={plot.y} onChange={(v) => edit((pl) => ({ ...pl, y: v }), "y channel")} options={CHANNELS.map((c) => ({ value: c, label: c }))} />
            </div>
          </div>
        </Sec>
      )}
      {!isChannels && <TiresSection p={p} plot={plot} vs={vs} edit={edit} />}
      <VariationsSection p={p} plot={plot} vs={vs} edit={edit} />
      <FixedSection p={p} plot={plot} edit={edit} />
      {usesData && (
        <Sec title="Test data" fold={isChannels ? "plot.data.channels" : "plot.data"} defaultOpen={isChannels} summary={chosenData.length ? `${chosenData.map((d) => d.name).join(", ")}${overlay && plot.showData === false ? " (hidden)" : ""}` : "none"}>
          <div className="tl-vp-rows">
            {chosenData.map((d) => (
              <div key={d.id} className="tl-vp-row">
                <span className="tl-vp-name nx-cut" title={d.name}>
                  {d.name}
                </span>
                <Tb icon={IconX} label={`Remove ${d.name}`} onClick={() => toggle(d.key, d.id, false)} />
              </div>
            ))}
            {(dataItems.length > 0 || !chosenData.length) && <AddButton label="Add data" items={dataItems.length ? dataItems : [{ head: "No test data in this project yet" }]} />}
            {overlay && chosenData.length > 0 && (
              <div className="tl-row" style={{ marginTop: 6 }}>
                <Switch checked={plot.showData !== false} onChange={(v) => edit((pl) => ({ ...pl, showData: v }), "show data")} label="Show" />
                {plot.showData !== false && (
                  <span className="tl-row tl-tight nx-q tl-small" title="Data within ± this % of each curve's load, camber and pressure">
                    points within
                    <NumField value={plot.tolPct ?? 10} unit="%" width={62} onCommit={(v) => v !== null && edit((pl) => ({ ...pl, tolPct: Math.min(50, Math.max(1, v)) }), "data window")} />
                  </span>
                )}
              </div>
            )}
          </div>
        </Sec>
      )}

      <Sec title="Appearance" fold="plot.look" summary={[titleOn ? "" : "no title", `legend ${LEGENDS.find((l) => l.value === (st.legend ?? "below"))!.label.toLowerCase()}`].filter(Boolean).join(" · ")}>
        <div className="tl-block">
          <div className="tl-row">
            <span className="tl-lab0">Title</span>
            {titleOn ? (
              <div className="tl-pl-grow">
                <TextField sm value={st.title ?? ""} placeholder={plot.name} onCommit={(v) => style({ title: v.trim() === "" ? undefined : v }, "title")} />
              </div>
            ) : (
              <span className="nx-q tl-small">Hidden</span>
            )}
          </div>
          <Check checked={titleOn} onChange={(on) => style({ title: on ? undefined : "" }, "title")}>
            Show title
          </Check>
          <div className="tl-row">
            <span className="tl-lab0">Legend</span>
            <Popup<LegendPos> sm width={170} value={st.legend ?? "below"} onChange={(v) => style({ legend: v }, "legend")} options={LEGENDS} />
          </div>
          <div className="tl-row">
            <span className="tl-lab0">Height</span>
            <NumField value={st.height ?? 520} unit="px" onCommit={(v) => v !== null && style({ height: clamp(Math.round(v), 240, 1200) }, "height")} />
          </div>
          {!isChannels && !is3d && rawSpec && !rawSpec.heat && (
            <div className="tl-row">
              <span className="tl-lab0">Line width</span>
              <NumField value={st.lineWidth ?? 2} unit="px" onCommit={(v) => v !== null && style({ lineWidth: clamp(v, 0.5, 6) }, "line width")} />
            </div>
          )}
          <Switch checked={exportLight} onChange={setExportLight} label="Light background for images" />
        </div>
      </Sec>

      <Sec title="Axes" fold="plot.axes" summary={st.x || st.y ? "customised" : "automatic"}>
        <div className="tl-block">
          {(["x", "y"] as const).map((ax) => {
            const a = st[ax];
            const auto = rawSpec ? (ax === "x" ? rawSpec.xLabel : rawSpec.yLabel) : "";
            return (
              <div key={ax} className="tl-lab">
                <div className="tl-row">
                  <span className="tl-pl-sub">{ax.toUpperCase()} axis</span>
                  <span style={{ marginLeft: "auto" }}>
                    <Cmd disabled={!a} onClick={() => style({ [ax]: undefined }, `${ax} axis`)}>
                      Reset
                    </Cmd>
                  </span>
                </div>
                <TextField sm value={a?.label ?? ""} placeholder={auto || "automatic"} onCommit={(v) => setAxis(ax, { label: v.trim() === "" ? undefined : v })} />
                {!is3d && (
                  <div className="tl-row">
                    <NumField value={a?.min ?? null} allowEmpty placeholder="auto" width={80} title="Minimum" onCommit={(v) => setAxis(ax, { min: v })} />
                    <span className="nx-q">to</span>
                    <NumField value={a?.max ?? null} allowEmpty placeholder="auto" width={80} title="Maximum" onCommit={(v) => setAxis(ax, { max: v })} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </Sec>

      {series.length > 0 && (
        <Sec
          title="Single curves"
          fold="plot.series"
          summary={`${series.length}${st.series && Object.keys(st.series).length ? `, ${Object.keys(st.series).length} changed` : ""}`}
          actions={
            <Cmd disabled={!st.series || Object.keys(st.series).length === 0} onClick={() => style({ series: undefined }, "series style")}>
              Reset
            </Cmd>
          }
        >
          <div className="tl-block tl-tightblock">
            <p className="nx-q tl-small" style={{ margin: 0 }}>Rename, hide or restyle one curve. This overrides its variation point.</p>
            {shown.map((s) => {
              const own = st.series?.[s.key];
              const pts = s.mode === "points";
              return (
                <div key={s.key} className="tl-pl-serrow">
                  <div className="tl-row">
                    <ColorPicker value={own?.color} defaultColor={own?.color ? s.color : drawn.get(s.key) ?? s.color} label={`Colour: ${s.label}`} onChange={(c) => setSeries(s.key, { color: c })} />
                    <Check checked={!own?.hidden} title="Show on the chart" onChange={(on) => setSeries(s.key, { hidden: on ? undefined : true })} />
                    <div className="tl-pl-grow">
                      <TextField sm value={own?.label ?? ""} placeholder={s.label} onCommit={(v) => setSeries(s.key, { label: v.trim() === "" ? undefined : v })} />
                    </div>
                  </div>
                  <div className="tl-row">
                    {pts ? (
                      <>
                        <NumField value={own?.size ?? 0} width={64} title="Marker size (0 = small squares, 1–8 round)" onCommit={(v) => v !== null && setSeries(s.key, { size: v <= 0 ? undefined : clamp(v, 1, 8) })} />
                        <NumField value={own?.alpha ?? null} allowEmpty placeholder="opacity" width={78} title="Opacity (0.05–1)" onCommit={(v) => setSeries(s.key, { alpha: v === null ? undefined : clamp(v, 0.05, 1) })} />
                      </>
                    ) : (
                      <>
                        <NumField value={own?.width ?? s.width ?? 1.5} width={64} title="Line width (0.5–6 px)" onCommit={(v) => v !== null && setSeries(s.key, { width: clamp(v, 0.5, 6) })} />
                        <Popup<DashStyle> sm width={96} value={own?.dash ?? dashOf(s.dash)} onChange={(d) => setSeries(s.key, { dash: d })} options={DASHES} />
                      </>
                    )}
                  </div>
                </div>
              );
            })}
            {series.length > MAX_SERIES && <Cmd onClick={() => setAllSeries(!allSeries)}>{allSeries ? "Show fewer" : `${series.length - MAX_SERIES} more…`}</Cmd>}
          </div>
        </Sec>
      )}

      <Sec title="Shaded ranges" fold="plot.bands" summary={bands.length ? bands.map((b) => b.label || `${b.from}…${b.to}`).join(", ") : "none"}>
        <div className="tl-block">
          {bands.map((b) => (
            <div key={b.id} className="tl-pl-serrow">
              <div className="tl-row">
                <Seg<"x" | "y"> value={b.axis} onChange={(a) => patchBand(b.id, { axis: a })} options={[{ value: "x", label: "X" }, { value: "y", label: "Y" }]} />
                <NumField value={b.from} width={70} title="From" onCommit={(v) => v !== null && patchBand(b.id, { from: v })} />
                <span className="nx-q">to</span>
                <NumField value={b.to} width={70} title="To" onCommit={(v) => v !== null && patchBand(b.id, { to: v })} />
                <span style={{ marginLeft: "auto" }}>
                  <Tb icon={IconX} label="Remove range" onClick={() => setBands(bands.filter((x) => x.id !== b.id))} />
                </span>
              </div>
              <div className="tl-row">
                <ColorPicker value={b.color} defaultColor="--nx-ink2" label="Range colour" onChange={(c) => patchBand(b.id, { color: c })} />
                <div className="tl-pl-grow">
                  <TextField sm value={b.label ?? ""} placeholder="Label" onCommit={(v) => patchBand(b.id, { label: v.trim() === "" ? undefined : v })} />
                </div>
                <NumField value={b.alpha ?? 0.12} width={64} title="Opacity (0–1)" onCommit={(v) => v !== null && patchBand(b.id, { alpha: clamp(v, 0, 1) })} />
              </div>
            </div>
          ))}
          <div className="tl-row">
            <Btn sm onClick={addBand} disabled={view.type !== "chart" || is3d}>
              Add range
            </Btn>
            <Btn sm onClick={addDataBand} disabled={!dataX} title={dataX ? "Shade the span of the test data on X" : "No test data on the chart"}>
              Add data range
            </Btn>
          </div>
        </div>
      </Sec>
    </>
  );
}
