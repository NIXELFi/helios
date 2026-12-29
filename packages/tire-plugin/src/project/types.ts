// A tire project: everything one tire's modelling work needs, in one file.
// Blocks (data sets, processed data sets [kind "collection"], models, fits, plots) reference each other
// by id; derived data (built datasets, collection results) is cached, never
// saved.

import type { Band, DashStyle, LegendPos, MeshCamera } from "../charts/plotSpec";
import type { CollectionStep, Mapping, Metrics, RawTable, SignConvention, StageDef, TireModel, VehicleHint } from "@helios/tire-core";

export type BlockKind = "dataset" | "collection" | "model" | "fit" | "plot" | "compare";

export interface ItemBase {
  id: string;
  name: string;
  notes: string;
  created: number;
  modified: number;
}

/** How a log is shown (channels, colours, layout). Display state: saved with
 *  the project, never written to the changelog. */
export interface TraceView {
  /** Channel refs shown, in plot order (ChannelId or raw column name). */
  on: string[];
  /** Colour per channel ref (hex). */
  colors: Record<string, string>;
  layout: "stacked" | "overlay";
  x: "time" | "sample";
  minmax: boolean;
}

export interface DatasetItem extends ItemBase {
  /** File the data came from. */
  file: string;
  raw: RawTable;
  mapping: Mapping;
  convention: SignConvention;
  /** Bumped whenever mapping/convention change (collection caches key on it). */
  rev: number;
  view?: TraceView;
}

export interface CollectionItem extends ItemBase {
  /** Data set ids and/or processed data set ids, in append order. */
  sources: string[];
  steps: CollectionStep[];
  /** steps[0..applied) are committed (what fits/plots/report see); the rest are queued. Absent = all committed (older files). */
  applied?: number;
  /** What a tool's primary button does: commit at once ("step") or add to the queue ("queue"). Default "step". Display state. */
  mode?: "step" | "queue";
  rev: number;
  view?: TraceView;
}

export const appliedOf = (c: CollectionItem) => Math.min(c.applied ?? c.steps.length, c.steps.length);

export interface ModelItem extends ItemBase {
  model: TireModel;
  origin: string;
  color: string;
}

export interface FitStep {
  id: string;
  stageId: string;
  enabled: boolean;
  collectionId: string | null;
  /** Point restrictions; null = the stage's own defaults. */
  only: StageDef["only"] | null;
  locked: string[];
  bounds: Record<string, [number, number]>;
}

export interface FitSettings {
  maxPoints: number;
  robust: number;
  maxIter: number;
  seed: boolean;
}

export interface FitStepResult {
  stepId: string;
  stageId: string;
  params: string[];
  before: Record<string, number>;
  after: Record<string, number>;
  stdErr: Record<string, number>;
  atBound: string[];
  iterations: number;
  reason: string;
  points: number;
  metricsBefore: Metrics;
  metricsAfter: Metrics;
  /** false = the step found nothing better, so its starting coefficients were kept. Absent (older files) = kept. */
  kept?: boolean;
}

export interface FitRun {
  at: number;
  startModel: string;
  results: FitStepResult[];
  skipped: { stepId: string; reason: string }[];
  cancelled: boolean;
}

export interface FitItem extends ItemBase {
  startModelId: string | null;
  /** Model the fit writes; created on first run. */
  outputModelId: string | null;
  steps: FitStep[];
  settings: FitSettings;
  lastRun: FitRun | null;
}

export type PlotKind = "fy-alpha" | "mz-alpha" | "fx-kappa" | "fy-fx" | "mu-fz" | "k-fz" | "carpet" | "channels" | "custom";

export type CurveVarId = "FZ" | "IA" | "P";

/** One operating variable of a plot. Values are in display units: N, deg, kPa. */
export interface CurveVar {
  /** true = draw one curve per value (a curve family); false = held at values[0]. */
  vary: boolean;
  /** Empty with vary = every set point in the plot's data (auto). Empty without vary: FZ → FNOMIN, IA → 0, P → model nominal. */
  values: number[];
}

export interface AxisStyle {
  label?: string;
  /** Display units; null / absent = auto. */
  min?: number | null;
  max?: number | null;
}

export interface SeriesStyle {
  color?: string;
  width?: number;
  dash?: DashStyle;
  size?: number;
  alpha?: number;
  hidden?: boolean;
  label?: string;
}

/** What a plot's curves differ in: the tires, or an operating condition. */
export type VaryBy = "model" | InputId;
/** The colour property that tells a variation's values apart. */
export type VaryColor = "hue" | "sat" | "light" | "none";

/** How one variation is shown. color / line absent = chosen automatically. Overrides are per value (model id, or the value as text). */
export interface VaryLook {
  color?: VaryColor;
  line?: boolean;
  colors?: Record<string, string>;
  /** Saturation or luminosity, 0–100. */
  levels?: Record<string, number>;
  dashes?: Record<string, DashStyle>;
}

export interface PlotStyle {
  /** undefined → the plot's name; "" → no title. */
  title?: string;
  /** Default "below". */
  legend?: LegendPos;
  x?: AxisStyle;
  y?: AxisStyle;
  /** By SeriesSpec.key. */
  series?: Record<string, SeriesStyle>;
  bands?: Band[];
  /** Curve colour when no variation uses hue. */
  baseColor?: string;
  /** Width of every curve, px (default 2). */
  lineWidth?: number;
  /** px, default 520. */
  height?: number;
  /** Mesh plots: the saved view (set quietly when the user rotates). */
  camera?: MeshCamera;
}

export type InputId = "SA" | "SL" | "FZ" | "IA" | "P" | "V";

export interface CustomPlot {
  type: "xy" | "heat" | "mesh";
  /** Quantity ids (see QUANTITIES). xy: any quantity on either axis. heat: x and y must be inputs. */
  x: string;
  y: string;
  /** heat only: the output drawn as colour. */
  z?: string;
  /** xy model curves sweep this input over [from, to] (display units). heat: the x range. */
  sweep: { var: InputId; from: number; to: number };
  /** heat only: y range (display units). */
  yFrom?: number;
  yTo?: number;
  /** Every input except the swept one(s): held at one value or varied (user values). */
  vars: Partial<Record<InputId, CurveVar>>;
  /** heat, default 8. */
  contours?: number;
  /** heat, default diverging. */
  colormap?: "diverging" | "sequential";
  /** mesh, default "mesh". */
  meshStyle?: "mesh" | "surface";
}

export interface PlotItem extends ItemBase {
  kind: PlotKind;
  modelIds: string[];
  collectionIds: string[];
  /** Raw data sets drawn as test data (alongside collections). */
  datasetIds?: string[];
  /** @deprecated Replaced by `curves`; only read to migrate old projects. */
  loads: number[];
  /** @deprecated Replaced by `curves`; only read to migrate old projects. */
  camberDeg: number;
  /** @deprecated Replaced by `curves`; only read to migrate old projects (kPa; 0 = model nominal). */
  pressureKpa: number;
  curves?: Record<CurveVarId, CurveVar>;
  /** Overlay test data near each curve's operating point. Default true. */
  showData?: boolean;
  /** Nearness window, % of each value. Default 10. */
  tolPct?: number;
  /** κ (%) for α sweeps / α (deg) for κ sweeps; 0 = pure slip. */
  otherSlip: number;
  /** Data-only plots: channels on each axis. */
  x: string;
  y: string;
  stiffness: "Kya" | "Kxk" | "Kyg";
  carpetOut: "Fy" | "Mz";
  /** Carpet: draw as a heat map (default) or a rotatable 3D mesh with the test data. */
  carpetView?: "heat" | "mesh";
  /** Carpet mesh: wireframe (default) or coloured surface. */
  meshStyle?: "mesh" | "surface";
  /** true (all new plots): curve values are only what the user entered, so an empty varied list draws nothing. Absent (old files): empty = every detected set point. */
  userValues?: boolean;
  /** How each variation is shown. Absent = a plot from before this existed. */
  looks?: Partial<Record<VaryBy, VaryLook>>;
  style?: PlotStyle;
  custom?: CustomPlot;
}

export interface CompareItem extends ItemBase {
  plotIds: string[];
  /** 1–4, default 2. */
  cols: number;
  /** Share zoom / axis limits between plots whose axis label matches. */
  link: "none" | "x" | "y" | "xy";
  /** px, default 380. */
  cellHeight?: number;
}

export interface ProjectMeta {
  name: string;
  tire: string;
  size: string;
  rim: string;
  compound: string;
  testSource: string;
  owner: string;
  description: string;
  tags: string[];
  vehicle: VehicleHint | null;
  created: number;
  modified: number;
}

export type ChangeKind = "create" | "add" | "edit" | "delete" | "run" | "import" | "export" | "save";

export interface ChangeEntry {
  id: string;
  at: number;
  kind: ChangeKind;
  /** Item the change is about (null = the project itself). */
  item: { kind: BlockKind | "project"; id: string; name: string } | null;
  summary: string;
  /** Fields touched, for merged edits ("PDY1, PKY1"). */
  fields?: string[];
}

export interface TireProject {
  format: "tirelab";
  version: 2;
  id: string;
  meta: ProjectMeta;
  datasets: DatasetItem[];
  collections: CollectionItem[];
  models: ModelItem[];
  fits: FitItem[];
  plots: PlotItem[];
  /** Absent in files saved before comparisons existed (normalised to [] on open). */
  compares: CompareItem[];
  changelog: ChangeEntry[];
  /** Sidebar organisation (folders, renamed sections). Absent in older files. */
  tree?: ProjectTree;
}

export interface TreeFolder {
  id: string;
  kind: BlockKind;
  name: string;
  parent: string | null;
}

export interface ProjectTree {
  /** User-renamed section headings (default SECTION_LABEL). */
  labels: Partial<Record<BlockKind, string>>;
  folders: TreeFolder[];
  /** Item id → folder id (absent = section root). */
  place: Record<string, string>;
  /** Folder ids and section kinds that are collapsed. */
  collapsed: string[];
}

const EMPTY_TREE: ProjectTree = { labels: {}, folders: [], place: {}, collapsed: [] };

/** The project's tree, or an empty one for files saved before folders existed. */
export function treeOf(p: TireProject): ProjectTree {
  return p.tree ?? EMPTY_TREE;
}

export type Selection = { kind: "project" } | { kind: "changelog" } | { kind: BlockKind; id: string };

export const KIND_LABEL: Record<BlockKind, string> = {
  dataset: "Data set",
  collection: "Processed data set",
  model: "Model",
  fit: "Fit",
  plot: "Plot",
  compare: "Comparison",
};

export const SECTION_LABEL: Record<BlockKind, string> = {
  dataset: "Data sets",
  collection: "Processing",
  model: "Models",
  fit: "Fits",
  plot: "Plots",
  compare: "Comparisons",
};

export const LIST_KEY = {
  dataset: "datasets",
  collection: "collections",
  model: "models",
  fit: "fits",
  plot: "plots",
  compare: "compares",
} as const satisfies Record<BlockKind, keyof TireProject>;
