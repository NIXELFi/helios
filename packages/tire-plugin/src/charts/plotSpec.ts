// What a chart draws, as plain data. Plot blocks, comparisons, the report and
// PNG / clipboard export all draw from one ChartSpec, so the image a user
// copies has the same title, legend, axis titles and bands as the screen.

/** Where the legend sits: under the plot, inside one of its corners, or hidden. */
export type LegendPos = "below" | "top-left" | "top-right" | "bottom-left" | "bottom-right" | "none";

export const LEGEND_POS: { value: LegendPos; label: string }[] = [
  { value: "below", label: "Below the plot" },
  { value: "top-left", label: "Inside, top left" },
  { value: "top-right", label: "Inside, top right" },
  { value: "bottom-left", label: "Inside, bottom left" },
  { value: "bottom-right", label: "Inside, bottom right" },
  { value: "none", label: "Hidden" },
];

export type DashStyle = "solid" | "dash" | "dot" | "dashdot" | "longdash";

export const DASH_PATTERN: Record<DashStyle, number[]> = {
  solid: [],
  dash: [7, 4],
  dot: [2, 3],
  dashdot: [10, 3, 2, 3],
  longdash: [14, 5],
};

/** A shaded range of one axis, e.g. the −12…12° slip-angle sweep. Display units. */
export interface Band {
  id: string;
  axis: "x" | "y";
  from: number;
  to: number;
  /** CSS colour or token ("--nx-tr-speed"). Default: a neutral ink. */
  color?: string;
  /** Fill opacity 0–1. Default 0.12. */
  alpha?: number;
  /** Drawn on the band and listed in the legend. */
  label?: string;
}

export interface SeriesSpec {
  /** Stable id used for per-series styling (same key = styled together, e.g. the loops of one friction ellipse). */
  key: string;
  /** Full name (CSV export). */
  label: string;
  /** Legend text when shorter than label. */
  legend?: string;
  x: ArrayLike<number>;
  y: ArrayLike<number>;
  /** CSS colour or token name ("--nx-tr-speed"). */
  color: string;
  mode?: "line" | "points";
  /** Line width (px). */
  width?: number;
  dash?: number[];
  /** Point opacity. */
  alpha?: number;
  /** Marker radius (px). Set → round markers; unset → small squares. */
  size?: number;
  /** Not listed in the legend (e.g. the 2nd…nth loop of one curve set). */
  noLegend?: boolean;
}

export interface HeatSpec {
  /** z[iy][ix] on the xs × ys grid. */
  z: number[][];
  xs: number[];
  ys: number[];
  zLabel: string;
  /** diverging = blue–white–red, symmetric about 0; sequential = viridis. */
  colormap: "diverging" | "sequential";
  /** Number of contour lines (0 / absent = none). */
  contours?: number;
}

/** Viewpoint of a mesh plot, degrees. zoom 1 = fit. */
export interface MeshCamera {
  az: number;
  el: number;
  zoom?: number;
}

export const DEFAULT_CAMERA: MeshCamera = { az: -35, el: 28, zoom: 1 };

/** Test data drawn as 3D points over a mesh. */
export interface MeshPoints {
  label: string;
  color: string;
  x: ArrayLike<number>;
  y: ArrayLike<number>;
  z: ArrayLike<number>;
  noLegend?: boolean;
}

/** A model output z drawn as a 3D surface over x × y. */
export interface MeshSpec {
  /** z[iy][ix] on the xs × ys grid, display units. */
  z: number[][];
  xs: number[];
  ys: number[];
  zLabel: string;
  colormap: "diverging" | "sequential";
  /** mesh = hidden-line wireframe coloured by z; surface = faces coloured by z. */
  style: "mesh" | "surface";
  points?: MeshPoints[];
  /** Saved view; absent = DEFAULT_CAMERA. */
  camera?: MeshCamera;
}

export interface ChartSpec {
  /** Drawn at the top of the chart (and the exported image). Empty / absent = no title. */
  title?: string;
  xLabel: string;
  yLabel: string;
  series: SeriesSpec[];
  /** Drawn under the series. */
  heat?: HeatSpec;
  /** When set the chart is 3D: xLabel / yLabel name the x / y axes; series, heat and bands are ignored. */
  mesh?: MeshSpec;
  bands?: Band[];
  legend: LegendPos;
  /** User axis limits, display units; null = automatic on that end. */
  xRange?: [number | null, number | null];
  yRange?: [number | null, number | null];
  symmetricY?: boolean;
}

/** The visible data window (zoom), in display units. */
export interface ChartView {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}
