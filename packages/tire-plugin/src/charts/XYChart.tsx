// XY chart: thin wrapper over the canvas chart engine (PlotCanvas / chartDraw)
// that keeps the original series-array API for the fit, dataset and explore views.

import { useMemo } from "react";
import { chartBounds, chartPng, drawChart } from "./chartDraw";
import { PlotCanvas } from "./PlotCanvas";
import type { ChartSpec, SeriesSpec } from "./plotSpec";
import type { ChartInk } from "./theme";

export type XYSeries = Omit<SeriesSpec, "key"> & { key?: string };

interface Props {
  title?: string;
  series: XYSeries[];
  xLabel?: string;
  yLabel?: string;
  height?: number;
  /** Force symmetric y axis around 0. */
  symmetricY?: boolean;
  xRange?: [number | null, number | null];
  yRange?: [number | null, number | null];
}

type Bounds = { x0: number; x1: number; y0: number; y1: number } | null;
type Opts = Pick<Props, "xLabel" | "yLabel" | "symmetricY" | "xRange" | "yRange">;

function toSpec(series: XYSeries[], o: Opts & { title?: string }, legend: ChartSpec["legend"]): ChartSpec {
  return {
    title: o.title,
    xLabel: o.xLabel ?? "",
    yLabel: o.yLabel ?? "",
    series: series.map((s, i) => ({ ...s, key: s.key ?? s.label + i })),
    legend,
    xRange: o.xRange,
    yRange: o.yRange,
    symmetricY: o.symmetricY,
  };
}

export function xyBounds(series: XYSeries[], o: Opts): Bounds {
  return chartBounds(toSpec(series, o, "none"));
}

/** Draw a chart (no legend) into a 2D context already scaled to CSS pixels. */
export function drawXY(ctx: CanvasRenderingContext2D, w: number, height: number, series: XYSeries[], bounds: Bounds, o: Opts, ink: ChartInk, color: (c: string) => string, top = 0): void {
  ctx.save();
  ctx.translate(0, top);
  drawChart(ctx, w, height - top, toSpec(series, o, "none"), bounds, ink, color);
  ctx.restore();
}

/** Render a chart (with title and legend) to PNG bytes, off-screen. `el`
 *  supplies the theme tokens. */
export function xyPng(series: XYSeries[], o: Opts & { title?: string }, el: Element, w = 900, h = 520, scale = 2): Promise<Uint8Array> {
  return chartPng(toSpec(series, o, "below"), el, { w, h, scale });
}

export function XYChart({ title, series, xLabel, yLabel, height = 300, symmetricY, xRange, yRange }: Props) {
  const spec = useMemo(
    () => toSpec(series, { title, xLabel, yLabel, symmetricY, xRange, yRange }, "below"),
    [series, title, xLabel, yLabel, symmetricY, xRange, yRange],
  );
  return <PlotCanvas spec={spec} height={height} />;
}
