// What a Plot block draws, as a ChartSpec: used by the Plot block, comparisons,
// the PNG / CSV export and the project report, so all of them show the same thing.

import { mfEval, resolve, type ChannelId, type Conditions, type TireDataset } from "@helios/tire-core";
import { DASH_PATTERN, type ChartSpec, type MeshPoints, type SeriesSpec } from "../charts/plotSpec";
import { collectionData, conditionsOf, datasetOf } from "../project/cache";
import type { CurveVar, CurveVarId, CustomPlot, InputId, ModelItem, PlotItem, PlotKind, TireProject } from "../project/types";
import { carpet, combinedLoop, sweepAlpha, sweepKappa, vsLoad } from "./curves";
import { dataReader, defaultCustom, defaultRange, hasDataMapping, INPUT_IDS, mfInput, modelCan, modelValue, quantity, quantityAxis, type InputValues } from "./customPlot";
import { DEG, displayUnit, toDisplay } from "./format";
import { assignLooks, LOAD_COLORS, paint, sampleOf, type Vary } from "./looks";

export { customVarsFor, defaultCustom, QUANTITIES } from "./customPlot";

const MAX_COMBOS = 16;
const MAX_POINTS = 2500;

export type PlotView =
  | { type: "chart"; spec: ChartSpec; note?: string }
  | { type: "empty"; reason: string };

/** A series while it is being built: data series name the curve they belong to, for colour inheritance. */
type BSeries = SeriesSpec & { colorFrom?: string };

interface Coll {
  id: string;
  name: string;
  ds: TireDataset;
  cond: Conditions;
}

// ── curve variables ────────────────────────────────────────────────────────

/** Variables a plot kind can draw curves for. */
export function offeredVars(kind: PlotKind): CurveVarId[] {
  switch (kind) {
    case "fy-alpha":
    case "mz-alpha":
    case "fx-kappa":
    case "fy-fx":
      return ["FZ", "IA", "P"];
    case "mu-fz":
    case "k-fz":
    case "carpet":
      return ["IA", "P"];
    case "channels":
    case "custom":
      return [];
  }
}

/** The plot's curve variables; old projects (loads / camber / pressure) are migrated on read. */
export function curveVars(plot: PlotItem): Record<CurveVarId, CurveVar> {
  if (plot.curves) return plot.curves;
  return {
    FZ: { vary: true, values: plot.loads ?? [] },
    IA: { vary: false, values: [plot.camberDeg ?? 0] },
    P: { vary: false, values: plot.pressureKpa > 0 ? [plot.pressureKpa] : [] },
  };
}

const plotModels = (p: TireProject, plot: PlotItem): ModelItem[] => plot.modelIds.map((id) => p.models.find((m) => m.id === id)).filter((m): m is ModelItem => !!m);

/** MF 5.2 / PAC2002 has no pressure terms: when every selected model is one, pressure only filters the data. */
export function pressureLocked(p: TireProject, plot: PlotItem): boolean {
  const ms = plotModels(p, plot);
  return ms.length > 0 && ms.every((m) => m.model.variant === "mf52");
}

/** Whether this variable is drawn as a curve family (not held at one value). */
export function isVaried(p: TireProject, plot: PlotItem, v: CurveVarId): boolean {
  if (!offeredVars(plot.kind).includes(v) || plot.kind === "carpet") return false;
  if (v === "P" && pressureLocked(p, plot)) return false;
  const cv = curveVars(plot)[v];
  // A variation without values yet is held; old plots read an empty list as "every set point".
  return cv.vary && (cv.values.length > 0 || !plot.userValues);
}

/** Every data source of the plot: processed data sets, then raw data sets. */
function sources(p: TireProject, plot: PlotItem): Coll[] {
  const out: Coll[] = [];
  for (const id of plot.collectionIds) {
    const d = collectionData(p, id);
    const c = p.collections.find((x) => x.id === id);
    if (d && c) out.push({ id: c.id, name: c.name, ...d });
  }
  for (const id of plot.datasetIds ?? []) {
    const d = p.datasets.find((x) => x.id === id);
    if (!d || d.raw.columns.length === 0) continue;
    const ds = datasetOf(d);
    if (ds.n > 0) out.push({ id: d.id, name: d.name, ds, cond: conditionsOf(ds) });
  }
  return out;
}

const MERGE: Record<CurveVarId, number> = { FZ: 60, IA: 0.3, P: 5 };
const roundTo = (v: number, k: CurveVarId) => (k === "IA" ? Math.round(v * 10) / 10 : Math.round(v));

/** Set points of a variable in the plot's data (display units), else sensible defaults. */
export function candidateValues(p: TireProject, plot: PlotItem, v: CurveVarId): number[] {
  const out: number[] = [];
  for (const c of sources(p, plot)) {
    const lv = v === "FZ" ? c.cond.fz : v === "IA" ? c.cond.ia : c.cond.p;
    for (const l of lv?.levels ?? []) {
      const d = toDisplay(v, l);
      if (!out.some((x) => Math.abs(x - d) < MERGE[v])) out.push(d);
    }
  }
  if (out.length === 0) {
    const m = plotModels(p, plot)[0] ?? p.models[0];
    if (v === "FZ") {
      const fn = m?.model.coeffs.FNOMIN ?? 1100;
      out.push(0.5 * fn, fn, 1.5 * fn);
    } else if (v === "IA") out.push(0, 2, 4);
    else {
      const np = m?.model.coeffs.NOMPRES ?? 0;
      if (np > 0) out.push(np / 1000);
    }
  }
  return out.map((x) => roundTo(x, v)).sort((a, b) => a - b);
}

/** The values curves are drawn at ([] for pressure = model nominal / any). */
export function resolvedValues(p: TireProject, plot: PlotItem, v: CurveVarId): number[] {
  const cv = curveVars(plot)[v];
  if (isVaried(p, plot, v)) return cv.values.length ? [...cv.values].sort((a, b) => a - b) : candidateValues(p, plot, v);
  if (cv.values.length) return [cv.values[0]];
  if (v === "FZ") return [(plotModels(p, plot)[0] ?? p.models[0])?.model.coeffs.FNOMIN ?? 1100];
  return v === "IA" ? [0] : [];
}

/** One operating point (display units: N, deg, kPa). */
interface Combo {
  fz?: number;
  /** undefined (custom plots only) = not filtered. */
  ia?: number;
  /** null = model nominal / any pressure. */
  p: number | null;
  label: string;
  /** The varied values joined ("FZ=890|IA=2"), "all" when nothing varies. Part of every series key. */
  key: string;
  /** Value key per varied input, for its look. */
  at?: Partial<Record<InputId, string>>;
}

const sig3 = (x: number) => Number(x.toPrecision(3));

/** A curve value as the inspector shows it: "1112 N", "2°", "83 kPa"; custom plots add "α 4°", "κ 0.05", "60 km/h". */
export const valText = (v: InputId, x: number): string => {
  switch (v) {
    case "IA": return `${roundTo(x, v)}°`;
    case "FZ": return `${roundTo(x, v)} N`;
    case "P": return `${roundTo(x, v)} kPa`;
    case "SA": return `α ${sig3(x)}°`;
    case "SL": return `κ ${sig3(x)}`;
    case "V": return `${sig3(x)} km/h`;
  }
};

/** A value as series keys and looks name it. */
export const valueKey = (v: InputId, x: number): string => String(v === "FZ" || v === "IA" || v === "P" ? roundTo(x, v) : sig3(x));

/** Order variations are listed, coloured and keyed in. */
const VARY_ORDER: InputId[] = ["FZ", "IA", "P", "SA", "SL", "V"];

/** The inputs a plot draws curve families for, with their values. */
export function variedInputs(p: TireProject, plot: PlotItem): { by: InputId; values: number[] }[] {
  if (plot.kind === "custom") {
    const c = plot.custom ?? defaultCustom();
    if (c.type !== "xy") return [];
    return VARY_ORDER.filter((v) => v !== c.sweep.var && c.vars[v]?.vary && c.vars[v]!.values.length).map((by) => ({ by, values: [...c.vars[by]!.values].sort((a, b) => a - b) }));
  }
  return offeredVars(plot.kind)
    .filter((v) => isVaried(p, plot, v))
    .map((by) => ({ by, values: resolvedValues(p, plot, by) }));
}

/** Everything that tells this plot's curves apart, and how it is shown. */
export function variations(p: TireProject, plot: PlotItem): Vary[] {
  const ms = plotModels(p, plot);
  return assignLooks(plot, [
    ...(ms.length > 1 && plot.kind !== "carpet" ? [{ by: "model" as const, keys: ms.map((m) => m.id), hues: ms.map((m) => m.color) }] : []),
    ...variedInputs(p, plot).map(({ by, values }) => ({ by, keys: values.map((x) => valueKey(by, x)), hues: values.map((_, i) => LOAD_COLORS[i % LOAD_COLORS.length]) })),
  ]);
}

/** Curve colour when nothing varies by hue. */
export const baseColor = (plot: PlotItem): string => plot.style?.baseColor ?? LOAD_COLORS[0];

/** The colour of test data: its curve's when one tire is plotted; the tire's it was fitted to when that is known; else what its operating point gives. */
function dataColor(p: TireProject, plot: PlotItem, vs: Vary[], models: ModelItem[], srcId: string, at: Combo["at"]): string {
  if (models.length <= 1) return paint(vs, baseColor(plot), at ?? {}).color;
  const owners = models.filter((m) => p.fits.some((f) => f.outputModelId === m.id && f.steps.some((s) => s.collectionId === srcId)));
  if (owners.length === 1) return paint(vs, baseColor(plot), { ...at, model: owners[0].id }).color;
  return paint(vs, "--nx-ink2", at ?? {}, "model").color;
}

function buildCombos(p: TireProject, plot: PlotItem): { combos: Combo[]; total: number } {
  const off = offeredVars(plot.kind);
  const fzs: (number | undefined)[] = off.includes("FZ") ? resolvedValues(p, plot, "FZ") : [undefined];
  const ias = resolvedValues(p, plot, "IA");
  const pv = resolvedValues(p, plot, "P");
  const ps: (number | null)[] = pv.length ? pv : [null];
  const total = fzs.length * ias.length * ps.length;
  const combos: Combo[] = [];
  const vFz = isVaried(p, plot, "FZ");
  const vIa = isVaried(p, plot, "IA");
  const vP = isVaried(p, plot, "P");
  for (const fz of fzs)
    for (const ia of ias)
      for (const pr of ps) {
        if (combos.length >= MAX_COMBOS) break;
        const parts = [vFz && fz !== undefined ? valText("FZ", fz) : null, vIa ? valText("IA", ia) : null, vP && pr !== null ? valText("P", pr) : null];
        const keys = [vFz && fz !== undefined ? `FZ=${roundTo(fz, "FZ")}` : null, vIa ? `IA=${roundTo(ia, "IA")}` : null, vP && pr !== null ? `P=${roundTo(pr, "P")}` : null];
        const at: Combo["at"] = { ...(vFz && fz !== undefined ? { FZ: valueKey("FZ", fz) } : {}), ...(vIa ? { IA: valueKey("IA", ia) } : {}), ...(vP && pr !== null ? { P: valueKey("P", pr) } : {}) };
        combos.push({ fz, ia, p: pr, label: parts.filter(Boolean).join(" · "), key: keys.filter(Boolean).join("|") || "all", at });
      }
  return { combos, total };
}

// ── test data near a curve ─────────────────────────────────────────────────

const ok = (v: number) => Number.isFinite(v);

/** Samples within the window of a combo's Fz / IA / P (Fz only when the combo has one). */
function nearIdx(c: Coll, k: Combo, tol: number, slip?: (i: number) => boolean): number[] {
  const FZ = c.ds.ch.FZ;
  const IA = c.ds.ch.IA;
  const P = c.ds.ch.P;
  if (k.fz !== undefined && !FZ) return [];
  const g = (k.ia ?? 0) * DEG;
  const gTol = Math.max(tol * Math.abs(g), 0.25 * DEG);
  const pa = k.p !== null ? k.p * 1000 : null;
  const pTol = pa !== null ? Math.max(tol * pa, 3000) : 0;
  const fzTol = k.fz !== undefined ? Math.max(tol * k.fz, 20) : 0;
  const idx: number[] = [];
  for (let i = 0; i < c.ds.n; i++) {
    if (k.fz !== undefined) {
      const z = FZ![i];
      if (!ok(z) || Math.abs(z - k.fz) > fzTol) continue;
    }
    if (IA && k.ia !== undefined) {
      const a = IA[i];
      if (!ok(a) || Math.abs(a - g) > gTol) continue;
    }
    if (pa !== null && P) {
      const q = P[i];
      if (!ok(q) || Math.abs(q - pa) > pTol) continue;
    }
    if (slip && !slip(i)) continue;
    idx.push(i);
  }
  return idx;
}

/** With no pressure picked, curves run at the model's own pressure, so test data is held to it too. Gives the
 *  pressure (kPa) to hold a source to, or null when that isn't possible, and says so in `notes`. */
function ownPressure(models: ModelItem[], srcs: Coll[], tol: number, notes: string[]): (c: Coll) => number | null {
  const ps = models.filter((m) => m.model.variant !== "mf52").map((m) => resolve(m.model).c.INFLPRES);
  const some = srcs.filter((c) => c.ds.ch.P);
  if (!ps.length || !some.length) return () => null;
  if (Math.max(...ps) - Math.min(...ps) > 3000) {
    notes.push("These tires have different nominal pressures, so test data is shown at every pressure");
    return () => null;
  }
  const near = (x: number) => Math.abs(x - ps[0]) <= Math.max(tol * ps[0], 3000);
  const held = new Set(some.filter((c) => c.ds.ch.P!.some(near)));
  const other = some.filter((c) => !held.has(c));
  if (other.length) notes.push(`${other.map((c) => c.name).join(", ")}: no test data at the curves' ${Math.round(ps[0] / 1000)} kPa, so it is shown at the pressures it has`);
  return (c) => (held.has(c) ? ps[0] / 1000 : null);
}

/** Slip condition of an α / κ sweep at the plot's other slip. */
function slipTest(plot: PlotItem, c: Coll, tol: number): ((i: number) => boolean) | undefined {
  if (plot.kind === "fy-fx") return undefined;
  const lat = plot.kind !== "fx-kappa";
  if (plot.otherSlip === 0) return (i) => c.cond.kind[i] === (lat ? 0 : 1);
  if (lat) {
    const SL = c.ds.ch.SL;
    const kap = plot.otherSlip / 100;
    const t = Math.max(tol * Math.abs(kap), 0.005);
    return (i) => !!SL && ok(SL[i]) && Math.abs(SL[i] - kap) <= t;
  }
  const SA = c.ds.ch.SA;
  const al = plot.otherSlip * DEG;
  const t = Math.max(tol * Math.abs(al), 0.25 * DEG);
  return (i) => !!SA && ok(SA[i]) && Math.abs(SA[i] - al) <= t;
}

function points(c: Coll, idx: number[], xCh: ChannelId, yCh: ChannelId, max = MAX_POINTS): { x: number[]; y: number[] } {
  const X = c.ds.ch[xCh];
  const Y = c.ds.ch[yCh];
  const x: number[] = [];
  const y: number[] = [];
  if (!X || !Y) return { x, y };
  const step = Math.max(1, Math.ceil(idx.length / max));
  for (let j = 0; j < idx.length; j += step) {
    const a = X[idx[j]];
    const b = Y[idx[j]];
    if (!ok(a) || !ok(b)) continue;
    x.push(toDisplay(xCh, a));
    y.push(toDisplay(yCh, b));
  }
  return { x, y };
}

const percentile = (v: number[], q: number): number => {
  const s = [...v].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.round(q * (s.length - 1)))];
};

function slope(x: number[], y: number[]): number {
  const n = x.length;
  const mx = x.reduce((a, b) => a + b, 0) / n;
  const my = y.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i++) {
    sxy += (x[i] - mx) * (y[i] - my);
    sxx += (x[i] - mx) ** 2;
  }
  return sxx > 0 ? sxy / sxx : NaN;
}

/** One derived point per load level of a source, near the combo's camber and pressure. */
function derived(c: Coll, k: Combo, tol: number, what: "muY" | "muX" | "Kya" | "Kxk"): { x: number[]; y: number[] } {
  const out = { x: [] as number[], y: [] as number[] };
  const { FZ, FY, FX, SA, SL } = c.ds.ch;
  if (!FZ) return out;
  const groups = new Map<number, number[]>();
  for (const i of nearIdx(c, k, tol)) {
    const g = c.cond.fz.labels[i];
    if (g < 0) continue;
    (groups.get(g) ?? groups.set(g, []).get(g)!).push(i);
  }
  for (const idx of groups.values()) {
    if (idx.length < 30) continue;
    const lat = what === "muY" || what === "Kya";
    const F = lat ? FY : FX;
    const S = lat ? SA : SL;
    if (!F || !S) continue;
    const valid = idx.filter((i) => ok(F[i]) && ok(FZ[i]) && ok(S[i]));
    let v = NaN;
    if (what === "muY" || what === "muX") {
      // Peak grip only from a sweep that actually reached it (|α| ≥ 4°, |κ| ≥ 0.08).
      const sel = valid.filter((i) => c.cond.kind[i] === (lat ? 0 : 1) && FZ[i] > 1);
      const reach = sel.reduce((m, i) => Math.max(m, Math.abs(S[i])), 0);
      const r = sel.map((i) => Math.abs(F[i]) / FZ[i]);
      if (r.length >= 10 && reach >= (lat ? 4 * DEG : 0.08)) v = percentile(r, 0.98);
    } else {
      // Linear region near zero slip, with the other slip near zero. Selected by slip values, not the
      // sweep classification: near-zero-slip samples of a κ sweep are classed "lateral".
      const other = lat ? SL : SA;
      const lim = lat ? 1.5 * DEG : 0.03;
      const oLim = lat ? 0.02 : 1 * DEG;
      const w = valid.filter((i) => Math.abs(S[i]) < lim && (!other || (ok(other[i]) && Math.abs(other[i]) <= oLim)));
      const xs = w.map((i) => (lat ? S[i] / DEG : S[i]));
      const spread = xs.length ? Math.max(...xs) - Math.min(...xs) : 0;
      if (w.length >= 10 && spread >= (lat ? 0.5 : 0.01)) v = Math.abs(slope(xs, w.map((i) => F[i])));
    }
    if (!ok(v)) continue;
    out.x.push(idx.reduce((a, i) => a + FZ[i], 0) / idx.length);
    out.y.push(v);
  }
  return out;
}


const axis = (ch: string, name?: string) => `${name ?? ch}${displayUnit(ch) ? ` (${displayUnit(ch)})` : ""}`;

type Built = { type: "chart"; spec: ChartSpec & { series: BSeries[] }; note?: string } | { type: "empty"; reason: string };

const chartOf = (series: BSeries[], xLabel: string, yLabel: string, notes: string[], extra: Partial<ChartSpec> = {}): Built => ({
  type: "chart",
  spec: { xLabel, yLabel, series, legend: "below", ...extra },
  note: notes.join(" · ") || undefined,
});

/** The unstyled plot, series still carrying their colour-inheritance links. */
function construct(p: TireProject, plot: PlotItem): Built {
  const models = plotModels(p, plot);
  const srcs = sources(p, plot);
  const one = models.length <= 1;
  const showData = models.length === 0 || plot.showData !== false;
  const tol = (plot.tolPct ?? 10) / 100;
  const none = { type: "empty", reason: "Pick a model, processed data or a data set to plot." } as const;
  const dataSeries: BSeries[] = [];
  const curveSeries: BSeries[] = [];
  const notes: string[] = [];
  const cc = (ci: number) => LOAD_COLORS[ci % LOAD_COLORS.length];
  const vs = variations(p, plot);
  const look = (cb: Combo, m?: ModelItem) => {
    const k = paint(vs, baseColor(plot), { ...cb.at, ...(m ? { model: m.id } : {}) });
    return { color: k.color, dash: DASH_PATTERN[k.dash] };
  };
  const dcol = (cb: Combo, c: Coll) => dataColor(p, plot, vs, models, c.id, cb.at);
  const width = plot.style?.lineWidth ?? 2;
  // Data shares its curve's colour, so the legend lists each source once.
  const dataLabel = (cb: Combo, c: Coll, what = "") => [c.name, what, cb.label].filter(Boolean).join(" · ");
  const dataLegend = (c: Coll, what = "") => [c.name, what].filter(Boolean).join(" · ");
  const finish = (xLabel: string, yLabel: string): Built => chartOf([...dataSeries, ...curveSeries], xLabel, yLabel, notes);
  const tag = (t?: string) => (t ? `:${t}` : "");
  /** Stable series keys: the curve of one model / varied-value set, and the data of one source near it. */
  const curveKey = (m: ModelItem, cb: Combo, t?: string) => `c:${m.id}:${cb.key}${tag(t)}`;
  const dataKey = (c: Coll, cb: Combo, t?: string) => `d:${c.id}:${cb.key}${tag(t)}`;
  /** Data takes its curve's colour override when there is exactly one model. */
  const from = (cb: Combo, t?: string) => (models.length === 1 ? curveKey(models[0], cb, t) : undefined);

  if (plot.kind === "custom") return buildCustom(p, plot);

  if (plot.kind === "channels") {
    if (!srcs.length) return { type: "empty", reason: "Pick processed data or a data set." };
    const xCh = plot.x as ChannelId;
    const yCh = plot.y as ChannelId;
    srcs.forEach((c, ci) => {
      const X = c.ds.ch[xCh];
      const Y = c.ds.ch[yCh];
      if (!X || !Y) return;
      const step = Math.max(1, Math.ceil(c.ds.n / 6000));
      const x: number[] = [];
      const y: number[] = [];
      for (let i = 0; i < c.ds.n; i += step) {
        x.push(toDisplay(xCh, X[i]));
        y.push(toDisplay(yCh, Y[i]));
      }
      dataSeries.push({ key: `d:${c.id}`, label: c.name, x, y, mode: "points", color: cc(ci), alpha: 0.4 });
    });
    return finish(axis(xCh), axis(yCh));
  }

  if (plot.kind === "carpet") {
    const m = models[0];
    if (!m) return { type: "empty", reason: "Pick a model." };
    const ia = resolvedValues(p, plot, "IA")[0] ?? 0;
    const pk = resolvedValues(p, plot, "P")[0];
    const fzMax = Math.max(...candidateValues(p, plot, "FZ"), 2 * (m.model.coeffs.FNOMIN ?? 1100)) * 1.1;
    const c = carpet(m.model, plot.carpetOut, { gammaDeg: ia, p: pk !== undefined && !pressureLocked(p, plot) ? pk * 1000 : undefined, fzMax });
    if (plot.carpetView === "mesh") {
      const out = plot.carpetOut;
      const pts: MeshPoints[] = [];
      if (showData) {
        const zCh: ChannelId = out === "Fy" ? "FY" : "MZ";
        const own = pk === undefined ? ownPressure([m], srcs, tol, notes) : () => null;
        srcs.forEach((s, si) => {
          const k: Combo = { ia, p: pk ?? own(s), label: "", key: "all" };
          const { SA, FZ } = s.ds.ch;
          const Z = s.ds.ch[zCh];
          if (!SA || !FZ || !Z) return;
          const idx = nearIdx(s, k, tol, (i) => s.cond.kind[i] === 0);
          const step = sampleSteps(idx.length, MAX_POINTS);
          const x: number[] = [];
          const y: number[] = [];
          const z: number[] = [];
          for (let j = 0; j < idx.length; j += step) {
            const i = idx[j];
            if (!ok(SA[i]) || !ok(FZ[i]) || !ok(Z[i])) continue;
            x.push(toDisplay("SA", SA[i]));
            y.push(toDisplay("FZ", FZ[i]));
            z.push(toDisplay(zCh, Z[i]));
          }
          if (x.length) pts.push({ label: s.name, color: cc(si), x, y, z });
        });
      }
      return chartOf([], "slip angle α (°)", "Fz (N)", notes, { mesh: { ...c, zLabel: out === "Fy" ? "Fy (N)" : "Mz (N·m)", colormap: "diverging", style: plot.meshStyle ?? "mesh", points: pts.length ? pts : undefined } });
    }
    return chartOf([], "slip angle α (°)", "Fz (N)", [], { heat: { ...c, zLabel: plot.carpetOut === "Fy" ? "Fy (N)" : "Mz (N·m)", colormap: "diverging", contours: 0 } });
  }

  if (!models.length && !srcs.length) return none;
  const { combos, total } = buildCombos(p, plot);
  if (total > combos.length) notes.push(`Showing ${combos.length} of ${total} curves`);
  // Pressure passed to the model: only when it is a curve variable with a value.
  const pres = (cb: Combo) => (cb.p !== null && !pressureLocked(p, plot) ? cb.p * 1000 : undefined);
  const own = showData && combos.some((cb) => cb.p === null) ? ownPressure(models, srcs, tol, notes) : () => null;
  const atOwn = (c: Coll, cb: Combo): Combo => (cb.p === null ? { ...cb, p: own(c) } : cb);
  const curveLabel = (cb: Combo, m: ModelItem) => (one ? cb.label || m.name : [m.name, cb.label].filter(Boolean).join(" · "));

  switch (plot.kind) {
    case "fy-alpha":
    case "mz-alpha":
    case "fx-kappa": {
      const lat = plot.kind !== "fx-kappa";
      const out = plot.kind === "fy-alpha" ? "Fy" : plot.kind === "mz-alpha" ? "Mz" : "Fx";
      const yCh: ChannelId = plot.kind === "fy-alpha" ? "FY" : plot.kind === "mz-alpha" ? "MZ" : "FX";
      const pure = plot.otherSlip === 0;
      combos.forEach((cb, ci) => {
        if (showData)
          srcs.forEach((c, si) => {
            const d = points(c, nearIdx(c, atOwn(c, cb), tol, slipTest(plot, c, tol)), lat ? "SA" : "SL", yCh);
            if (d.x.length) dataSeries.push({ key: dataKey(c, cb), colorFrom: from(cb), label: dataLabel(cb, c), legend: dataLegend(c), ...d, mode: "points", color: dcol(cb, c), alpha: one ? 0.35 : 0.3, noLegend: ci > 0 });
          });
        models.forEach((m) => {
          const o = { Fz: cb.fz ?? 1100, gammaDeg: cb.ia ?? 0, p: pres(cb), other: lat ? plot.otherSlip / 100 : plot.otherSlip, pure };
          const s = lat ? sweepAlpha(m.model, out, o) : sweepKappa(m.model, out, o);
          curveSeries.push({ key: curveKey(m, cb), label: curveLabel(cb, m), ...s, width, ...look(cb, m) });
        });
      });
      return finish(lat ? "slip angle α (°)" : "slip ratio κ (−)", axis(yCh, out));
    }
    case "fy-fx": {
      combos.forEach((cb, ci) => {
        if (showData)
          srcs.forEach((c, si) => {
            const d = points(c, nearIdx(c, atOwn(c, cb), tol), "FX", "FY");
            if (d.x.length) dataSeries.push({ key: dataKey(c, cb), colorFrom: from(cb), label: dataLabel(cb, c), legend: dataLegend(c), ...d, mode: "points", color: dcol(cb, c), alpha: one ? 0.35 : 0.3, noLegend: ci > 0 });
          });
        models.forEach((m) => {
          // The loops of one combo share one key, so they are styled together.
          [1, 2, 4, 6, 8, 10].forEach((a, ai) => {
            curveSeries.push({ key: curveKey(m, cb), label: curveLabel(cb, m), ...combinedLoop(m.model, a, { Fz: cb.fz ?? 1100, gammaDeg: cb.ia ?? 0, p: pres(cb) }), width: width * 0.8, ...look(cb, m), noLegend: ai > 0 });
          });
        });
      });
      return finish("Fx (N)", "Fy (N)");
    }
    case "mu-fz":
    case "k-fz": {
      if (!models.length) return { type: "empty", reason: "Pick at least one model." };
      const mu = plot.kind === "mu-fz";
      const fzMax = Math.max(...candidateValues(p, plot, "FZ"), ...models.map((m) => 2 * (m.model.coeffs.FNOMIN ?? 1100))) * 1.15;
      const stiff = plot.stiffness;
      combos.forEach((cb, ci) => {
        const g = { gammaDeg: cb.ia ?? 0, p: pres(cb) };
        // μx: its own colour when nothing varies, else a dashed line, or a thin one when line type is taken.
        const single = vs.length === 0;
        const muxCol = (c: string) => (single ? cc(1) : c);
        if (showData && (mu || stiff !== "Kyg"))
          srcs.forEach((c, si) => {
            const kinds: { what: "muY" | "muX" | "Kya" | "Kxk"; tag: string; col: string }[] = mu
              ? [
                  { what: "muY", tag: "μy", col: dcol(cb, c) },
                  { what: "muX", tag: "μx", col: muxCol(dcol(cb, c)) },
                ]
              : [{ what: stiff as "Kya" | "Kxk", tag: "", col: dcol(cb, c) }];
            for (const k of kinds) {
              const d = derived(c, atOwn(c, cb), tol, k.what);
              if (d.x.length)
                dataSeries.push({ key: dataKey(c, cb, k.tag), colorFrom: from(cb, k.tag), label: dataLabel(cb, c, k.tag), legend: dataLegend(c, k.tag), ...d, mode: "points", color: k.col, alpha: 0.9, size: 4.5, noLegend: ci > 0 });
            }
          });
        models.forEach((m) => {
          const k = look(cb, m);
          if (mu) {
            const lineTaken = vs.some((v) => v.line);
            const lab = (t: string) => [one ? "" : m.name, t, cb.label].filter(Boolean).join(" · ");
            curveSeries.push({ key: curveKey(m, cb, "μy"), label: lab("μy"), ...vsLoad(m.model, "muY", g, fzMax), width, ...k });
            curveSeries.push({ key: curveKey(m, cb, "μx"), label: lab("μx"), ...vsLoad(m.model, "muX", g, fzMax), width: lineTaken ? width * 0.55 : width, color: muxCol(k.color), dash: lineTaken ? k.dash : [7, 4] });
          } else curveSeries.push({ key: curveKey(m, cb), label: curveLabel(cb, m), ...vsLoad(m.model, stiff, g, fzMax), width, ...k });
        });
      });
      if (!mu && stiff === "Kyg" && showData && srcs.length) notes.push("Camber stiffness has no direct data estimate");
      const yl = mu ? "friction μ (−)" : stiff === "Kya" ? "cornering stiffness (N/°)" : stiff === "Kyg" ? "camber stiffness (N/°)" : "slip stiffness (N/−)";
      return finish("Fz (N)", yl);
    }
  }
  return none;
}

// ── custom plot ────────────────────────────────────────────────────────────

/** Set points the data shows for a custom plot's input ([] for SA / SL / V: type them in). */
export function customCandidates(p: TireProject, plot: PlotItem, v: InputId): number[] {
  return v === "FZ" || v === "IA" || v === "P" ? candidateValues(p, plot, v) : [];
}

/** Held at the value a new custom plot has (nothing the user asked for). */
const isDefaultHeld = (v: InputId, cv: CurveVar | undefined): boolean => !cv || !cv.values.length || ((v === "IA" || v === "SL") && cv.values[0] === 0);

interface CCombo extends Combo {
  vals: InputValues;
}

const sampleSteps = (n: number, max: number) => Math.max(1, Math.ceil(n / max));

function buildCustom(p: TireProject, plot: PlotItem): Built {
  const c: CustomPlot = plot.custom ?? defaultCustom();
  const models = plotModels(p, plot);
  const srcs = sources(p, plot);
  if (!models.length && !srcs.length) return { type: "empty", reason: "Pick a model, processed data or a data set to plot." };
  const tol = (plot.tolPct ?? 10) / 100;
  const cc = (ci: number) => LOAD_COLORS[ci % LOAD_COLORS.length];
  const fzDef = (models[0] ?? p.models[0])?.model.coeffs.FNOMIN ?? 1100;
  const valuesOf = (v: InputId) => [...(c.vars[v]?.values ?? [])].sort((a, b) => a - b);
  const notes: string[] = [];
  const num = (v: number | undefined, d: number) => (v !== undefined && Number.isFinite(v) ? v : d);

  // ── heat map / mesh ────────────────────────────────────────────────────
  if (c.type === "heat" || c.type === "mesh") {
    const is3d = c.type === "mesh";
    const what = is3d ? "Mesh plots" : "Heat maps";
    const xi = quantity(c.x)?.input;
    const yi = quantity(c.y)?.input;
    if (!xi || !yi) return { type: "empty", reason: `${what} need inputs on both axes.` };
    if (xi === yi) return { type: "empty", reason: `Pick two different inputs for the ${is3d ? "mesh" : "heat map"} axes.` };
    const zq = c.z ?? "FY";
    if (!modelCan(zq)) return { type: "empty", reason: `${what} need a model output for ${is3d ? "the height" : "colour"}.` };
    const m = models[0];
    if (!m) return { type: "empty", reason: "Pick a model." };
    const [dx0, dx1] = defaultRange(xi);
    const [dy0, dy1] = defaultRange(yi);
    const x0 = num(c.sweep.from, dx0);
    const x1 = num(c.sweep.to, dx1);
    const y0 = num(c.yFrom, dy0);
    const y1 = num(c.yTo, dy1);
    if (!(x1 > x0) || !(y1 > y0)) return { type: "empty", reason: "Set a range (from < to) on both axes." };
    const r = resolve(m.model);
    const lock = m.model.variant === "mf52";
    const held: InputValues = {};
    for (const v of INPUT_IDS) if (v !== xi && v !== yi && c.vars[v]?.values.length) held[v] = c.vars[v]!.values[0];
    const xs: number[] = [];
    const ys: number[] = [];
    const gx = is3d ? 60 : 80;
    const gy = is3d ? 40 : 50;
    for (let i = 0; i <= gx; i++) xs.push(x0 + ((x1 - x0) * i) / gx);
    for (let j = 0; j <= gy; j++) ys.push(y0 + ((y1 - y0) * j) / gy);
    const fz0 = m.model.coeffs.FNOMIN ?? fzDef;
    const z = ys.map((yv) =>
      xs.map((xv) => {
        const inp = mfInput({ ...held, [xi]: xv, [yi]: yv }, fz0, lock);
        return modelValue(zq, r, inp, mfEval(r, inp));
      }),
    );
    if (is3d) {
      const notes3: string[] = [];
      const pts: MeshPoints[] = [];
      if (plot.showData !== false && srcs.length) {
        const zr = hasDataMapping(zq);
        const own = xi === "P" || yi === "P" || held.P !== undefined ? () => null : ownPressure([m], srcs, tol, notes3);
        srcs.forEach((s, si) => {
          const X = dataReader(xi, s.ds);
          const Y = dataReader(yi, s.ds);
          const Z = dataReader(zq, s.ds);
          if (!X || !Y || !Z) {
            if (si === 0) notes3.push(`No test data for ${(!zr || !Z ? quantity(zq) : !X ? quantity(xi) : quantity(yi))?.label}`);
            return;
          }
          // Same windows as the curves' data layer; the plotted axes don't filter.
          const k: Combo = {
            fz: xi === "FZ" || yi === "FZ" ? undefined : (held.FZ ?? fz0),
            ia: xi === "IA" || yi === "IA" ? undefined : (held.IA ?? 0),
            p: xi === "P" || yi === "P" ? null : (held.P ?? own(s)),
            label: "",
            key: "all",
          };
          const { SA, SL, V } = s.ds.ch;
          const tests: ((i: number) => boolean)[] = [];
          if (xi !== "SA" && yi !== "SA" && held.SA !== undefined) {
            const a = held.SA * DEG;
            const t = Math.max(tol * Math.abs(a), 0.25 * DEG);
            tests.push((i) => !!SA && ok(SA[i]) && Math.abs(SA[i] - a) <= t);
          }
          if (xi !== "SL" && yi !== "SL" && held.SL !== undefined) {
            const a = held.SL;
            const t = Math.max(tol * Math.abs(a), 0.005);
            tests.push((i) => !!SL && ok(SL[i]) && Math.abs(SL[i] - a) <= t);
          }
          if (xi !== "V" && yi !== "V" && held.V !== undefined) {
            const a = held.V / 3.6;
            const t = Math.max(tol * Math.abs(a), 2 / 3.6);
            tests.push((i) => !!V && ok(V[i]) && Math.abs(V[i] - a) <= t);
          }
          const idx = nearIdx(s, k, tol, tests.length ? (i) => tests.every((f) => f(i)) : undefined);
          const step = sampleSteps(idx.length, MAX_POINTS);
          const px: number[] = [];
          const py: number[] = [];
          const pz: number[] = [];
          for (let j = 0; j < idx.length; j += step) {
            const a = X(idx[j]);
            const b = Y(idx[j]);
            const d = Z(idx[j]);
            if (ok(a) && ok(b) && ok(d) && a >= x0 && a <= x1 && b >= y0 && b <= y1) (px.push(a), py.push(b), pz.push(d));
          }
          if (px.length) pts.push({ label: s.name, color: cc(si), x: px, y: py, z: pz });
        });
      }
      return chartOf([], quantityAxis(xi), quantityAxis(yi), notes3, {
        mesh: { z, xs, ys, zLabel: quantityAxis(zq), colormap: c.colormap ?? "diverging", style: c.meshStyle ?? "mesh", points: pts.length ? pts : undefined },
      });
    }
    return chartOf([], quantityAxis(xi), quantityAxis(yi), [], { heat: { z, xs, ys, zLabel: quantityAxis(zq), colormap: c.colormap ?? "diverging", contours: c.contours ?? 8 } });
  }

  // ── xy ─────────────────────────────────────────────────────────────────
  const sweepVar = c.sweep.var;
  const xLabel = quantityAxis(c.x);
  const yLabel = quantityAxis(c.y);
  // A variation without values yet is simply held at its default.
  const active = VARY_ORDER.filter((v) => v !== sweepVar && c.vars[v]?.vary && valuesOf(v).length > 0);
  // Data only, no operating point asked for: every sample.
  const everything = models.length === 0 && active.length === 0 && !INPUT_IDS.some((v) => v !== sweepVar && !isDefaultHeld(v, c.vars[v]));
  const vs = variations(p, plot);
  const width = plot.style?.lineWidth ?? 2;

  const series: BSeries[] = [];
  const dataSeries: BSeries[] = [];
  const showData = models.length === 0 || plot.showData !== false;

  if (everything) {
    const xr = srcs.map((s) => dataReader(c.x, s.ds));
    const yr = srcs.map((s) => dataReader(c.y, s.ds));
    srcs.forEach((s, si) => {
      const X = xr[si];
      const Y = yr[si];
      if (!X || !Y) return;
      const step = sampleSteps(s.ds.n, 6000);
      const x: number[] = [];
      const y: number[] = [];
      for (let i = 0; i < s.ds.n; i += step) {
        const a = X(i);
        const b = Y(i);
        if (ok(a) && ok(b)) (x.push(a), y.push(b));
      }
      dataSeries.push({ key: `d:${s.id}`, label: s.name, x, y, mode: "points", color: cc(si), alpha: 0.4 });
    });
    notes.push("Showing every sample; add values to pick operating points");
    if (srcs.length && !dataSeries.length) notes.push("The data has no channel for these axes");
    return chartOf(dataSeries, xLabel, yLabel, notes);
  }

  // Combos: product of the varied inputs' values, each with the held inputs' values.
  const held: InputValues = {};
  for (const v of INPUT_IDS) if (v !== sweepVar && !active.includes(v) && c.vars[v]?.values.length) held[v] = c.vars[v]!.values[0];
  let combos: CCombo[] = [{ vals: { ...held }, label: "", key: "", p: null }];
  for (const v of active) combos = combos.flatMap((cb) => valuesOf(v).map((x) => ({ ...cb, vals: { ...cb.vals, [v]: x } })));
  const total = combos.length;
  combos = combos.slice(0, MAX_COMBOS);
  if (total > combos.length) notes.push(`Showing ${combos.length} of ${total} curves`);
  for (const cb of combos) {
    const parts = active.map((v) => ({ v, x: cb.vals[v]! }));
    cb.label = parts.map((q) => valText(q.v, q.x)).join(" · ");
    cb.key = parts.map((q) => `${q.v}=${sig3(q.x)}`).join("|") || "all";
    cb.at = Object.fromEntries(parts.map((q) => [q.v, valueKey(q.v, q.x)]));
  }

  const one = models.length <= 1;
  const curveKey = (m: ModelItem, cb: CCombo) => `c:${m.id}:${cb.key}`;
  const modelOk = modelCan(c.x) && modelCan(c.y);
  const own = showData && modelOk && sweepVar !== "P" && combos.some((cb) => cb.vals.P === undefined) ? ownPressure(models, srcs, tol, notes) : () => null;
  if (models.length && !modelOk) notes.push("Model curves need model quantities on both axes");

  combos.forEach((cb, ci) => {
    // Data near the combo's operating point (inputs that are swept don't filter).
    if (showData)
      srcs.forEach((s, si) => {
        const X = dataReader(c.x, s.ds);
        const Y = dataReader(c.y, s.ds);
        if (!X || !Y) {
          if (ci === 0 && si === 0) notes.push(`No test data for ${!X && !hasDataMapping(c.x) ? quantity(c.x)?.label : quantity(c.y)?.label}`);
          return;
        }
        const k: Combo = {
          fz: sweepVar === "FZ" ? undefined : (cb.vals.FZ ?? fzDef),
          ia: sweepVar === "IA" ? undefined : (cb.vals.IA ?? 0),
          p: sweepVar === "P" ? null : (cb.vals.P ?? own(s)),
          label: cb.label,
          key: cb.key,
        };
        const { SA, SL, V } = s.ds.ch;
        const tests: ((i: number) => boolean)[] = [];
        if (sweepVar !== "SA" && cb.vals.SA !== undefined) {
          const a = cb.vals.SA * DEG;
          const t = Math.max(tol * Math.abs(a), 0.25 * DEG);
          tests.push((i) => !!SA && ok(SA[i]) && Math.abs(SA[i] - a) <= t);
        }
        if (sweepVar !== "SL" && cb.vals.SL !== undefined) {
          const a = cb.vals.SL;
          const t = Math.max(tol * Math.abs(a), 0.005);
          tests.push((i) => !!SL && ok(SL[i]) && Math.abs(SL[i] - a) <= t);
        }
        if (sweepVar !== "V" && cb.vals.V !== undefined) {
          const a = cb.vals.V / 3.6;
          const t = Math.max(tol * Math.abs(a), 2 / 3.6);
          tests.push((i) => !!V && ok(V[i]) && Math.abs(V[i] - a) <= t);
        }
        const idx = nearIdx(s, k, tol, tests.length ? (i) => tests.every((f) => f(i)) : undefined);
        const step = sampleSteps(idx.length, MAX_POINTS);
        const x: number[] = [];
        const y: number[] = [];
        for (let j = 0; j < idx.length; j += step) {
          const a = X(idx[j]);
          const b = Y(idx[j]);
          if (ok(a) && ok(b)) (x.push(a), y.push(b));
        }
        if (!x.length) return;
        dataSeries.push({
          key: `d:${s.id}:${cb.key}`,
          colorFrom: models.length === 1 ? curveKey(models[0], cb) : undefined,
          label: [s.name, cb.label].filter(Boolean).join(" · "),
          legend: s.name,
          x,
          y,
          mode: "points",
          color: dataColor(p, plot, vs, models, s.id, cb.at),
          alpha: one ? 0.35 : 0.3,
          noLegend: ci > 0,
        });
      });
    if (!modelOk) return;
    models.forEach((m) => {
      const r = resolve(m.model);
      const lock = m.model.variant === "mf52";
      const x: number[] = [];
      const y: number[] = [];
      const n = 121;
      for (let i = 0; i < n; i++) {
        const sv = c.sweep.from + ((c.sweep.to - c.sweep.from) * i) / (n - 1);
        const inp = mfInput({ ...cb.vals, [sweepVar]: sv }, fzDef, lock);
        const o = mfEval(r, inp);
        const a = modelValue(c.x, r, inp, o);
        const b = modelValue(c.y, r, inp, o);
        if (ok(a) && ok(b)) (x.push(a), y.push(b));
      }
      const k = paint(vs, baseColor(plot), { ...cb.at, model: m.id });
      series.push({ key: curveKey(m, cb), label: one ? cb.label || m.name : [m.name, cb.label].filter(Boolean).join(" · "), x, y, width, color: k.color, dash: DASH_PATTERN[k.dash] });
    });
  });
  return chartOf([...dataSeries, ...series], xLabel, yLabel, notes);
}

// ── public builders ────────────────────────────────────────────────────────

const stripLinks = (s: BSeries): SeriesSpec => {
  const { colorFrom: _c, ...rest } = s;
  return rest;
};

/** Apply the plot's style (title, legend, axes, bands, per-series overrides) to a spec. */
export function applyStyle(spec: ChartSpec, plot: PlotItem): ChartSpec {
  const st = plot.style ?? {};
  const title = st.title ?? plot.name;
  const series: SeriesSpec[] = [];
  for (const raw of spec.series as BSeries[]) {
    const own = st.series?.[raw.key];
    if (own?.hidden) continue;
    const color = own?.color ?? (raw.colorFrom ? st.series?.[raw.colorFrom]?.color : undefined);
    const s = stripLinks(raw);
    if (color) s.color = color;
    if (own?.width !== undefined) s.width = own.width;
    if (own?.dash) s.dash = DASH_PATTERN[own.dash];
    if (own?.alpha !== undefined) s.alpha = own.alpha;
    if (own?.size !== undefined && s.mode === "points") s.size = own.size;
    if (own?.label) s.legend = own.label;
    series.push(s);
  }
  return {
    ...spec,
    ...(spec.mesh && st.camera ? { mesh: { ...spec.mesh, camera: st.camera } } : {}),
    title: title || undefined,
    legend: st.legend ?? "below",
    xLabel: st.x?.label ? st.x.label : spec.xLabel,
    yLabel: st.y?.label ? st.y.label : spec.yLabel,
    xRange: [st.x?.min ?? null, st.x?.max ?? null],
    yRange: [st.y?.min ?? null, st.y?.max ?? null],
    bands: st.bands,
    series,
  };
}

/** The plot before its style is applied (used to list the series a user can style). */
export function rawPlot(p: TireProject, plot: PlotItem): PlotView {
  const b = construct(p, plot);
  return b.type === "chart" ? { ...b, spec: { ...b.spec, series: b.spec.series.map(stripLinks) } } : b;
}

/** What the plot draws, with its style applied. */
export function buildPlot(p: TireProject, plot: PlotItem): PlotView {
  const b = construct(p, plot);
  return b.type === "chart" ? { type: "chart", spec: splitLegend(p, plot, applyStyle(b.spec, plot)), note: b.note } : b;
}

/** Two or more variations: the legend lists each one's values with the look they
 *  give (tires by hue, loads by shade…) instead of every combination. Entries
 *  are legend-only series (no points). */
function splitLegend(p: TireProject, plot: PlotItem, spec: ChartSpec): ChartSpec {
  const vs = variations(p, plot).filter((v) => v.keys.length > 1);
  const curves = spec.series.filter((s) => s.key.startsWith("c:"));
  const tags = plot.kind === "mu-fz" ? ["μy", "μx"] : [];
  if (!curves.length || vs.length + (tags.length ? 1 : 0) < 2) return spec;
  const width = plot.style?.lineWidth ?? 2;
  const series: SeriesSpec[] = spec.series.map((s) => (s.key.startsWith("c:") ? { ...s, noLegend: true } : s));
  for (const v of vs)
    v.keys.forEach((k, i) => {
      // Shades of grey stand for "this shade of any hue"; line types are drawn in neutral ink.
      const base = v.color === "sat" ? curves[0].color.replace(/^shade\(([^|]+).*$/, "$1") : v.color === "none" ? "--nx-ink2" : v.color === "light" && vs.some((o) => o.color === "hue") ? "#808080" : baseColor(plot);
      const look = sampleOf(v, i, base);
      const text = v.by === "model" ? (p.models.find((m) => m.id === k)?.name ?? k) : valText(v.by, Number(k));
      series.push({ key: `lg:${v.by}:${k}`, label: text, x: [], y: [], color: look.color, width, dash: DASH_PATTERN[look.dash] });
    });
  for (const t of tags) {
    const f = curves.find((s) => s.key.endsWith(`:${t}`));
    const lineTaken = vs.some((v) => v.line);
    if (f) series.push({ key: `lg:t:${t}`, label: t, x: [], y: [], color: "--nx-ink2", width: f.width, dash: lineTaken ? [] : f.dash });
  }
  return { ...spec, series };
}

export interface StylableSeries {
  key: string;
  label: string;
  color: string;
  mode: "line" | "points";
  width?: number;
  dash?: number[];
}

/** The series a user can style: unique by key, curves first, then data. */
export function stylable(view: PlotView): StylableSeries[] {
  if (view.type !== "chart") return [];
  const seen = new Set<string>();
  const out: StylableSeries[] = [];
  for (const s of view.spec.series) {
    if (seen.has(s.key)) continue;
    seen.add(s.key);
    out.push({ key: s.key, label: s.label, color: s.color, mode: s.mode ?? "line", width: s.width, dash: s.dash });
  }
  return [...out.filter((s) => s.key.startsWith("c:")), ...out.filter((s) => !s.key.startsWith("c:"))];
}

/** The plotted series as CSV (one row per point), or the heat-map grid. */
export function plotCsv(view: PlotView): string {
  if (view.type !== "chart") return "";
  const { spec } = view;
  const clean = (s: string) => s.replace(/,/g, ";");
  if ((spec.heat || spec.mesh) && !spec.series.length) {
    const h = (spec.heat ?? spec.mesh)!;
    const rows = [`${clean(spec.yLabel)} \\ ${clean(spec.xLabel)},${h.xs.join(",")}`];
    h.ys.forEach((y, j) => rows.push(`${y},${h.z[j].join(",")}`));
    return rows.join("\n");
  }
  const rows = [`series,${clean(spec.xLabel)},${clean(spec.yLabel)}`];
  for (const s of spec.series) for (let i = 0; i < s.x.length; i++) rows.push(`"${s.label.replace(/"/g, "'")}",${s.x[i]},${s.y[i]}`);
  return rows.join("\n");
}
