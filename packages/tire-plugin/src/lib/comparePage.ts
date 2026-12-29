// Comparison page export: every plot of a comparison on one canvas, drawn
// with the same linked / zoomed views as on screen.

import { chartBounds, drawChart } from "../charts/chartDraw";
import type { ChartSpec, ChartView } from "../charts/plotSpec";
import { chartInk, resolveColor } from "../charts/theme";
import { copyPng, toast } from "../host";
import { refOf, logOnly } from "../project/store";
import type { CompareItem, TireProject } from "../project/types";
import { buildPlot } from "./plotSeries";

export const CELL_H = 380;

export interface CompareCell {
  id: string;
  spec: ChartSpec;
}

/** Zoom state of a comparison page: shared ranges per axis label, plus per-plot zoom for unlinked axes. */
export interface CompareZoom {
  zx: Record<string, [number, number]>;
  zy: Record<string, [number, number]>;
  own: Record<string, ChartView>;
}

export const NO_ZOOM: CompareZoom = { zx: {}, zy: {}, own: {} };

/** The view each cell draws with: linked axes share one range (union of the cells' bounds, or the zoom). */
export function cellViews(cells: CompareCell[], link: CompareItem["link"], z: CompareZoom = NO_ZOOM): Record<string, ChartView | null> {
  const lx = link === "x" || link === "xy";
  const ly = link === "y" || link === "xy";
  const auto = new Map(cells.map((c) => [c.id, chartBounds(c.spec)]));
  const ux = new Map<string, [number, number]>();
  const uy = new Map<string, [number, number]>();
  for (const c of cells) {
    const b = auto.get(c.id);
    if (!b) continue;
    const gx = ux.get(c.spec.xLabel);
    ux.set(c.spec.xLabel, gx ? [Math.min(gx[0], b.x0), Math.max(gx[1], b.x1)] : [b.x0, b.x1]);
    const gy = uy.get(c.spec.yLabel);
    uy.set(c.spec.yLabel, gy ? [Math.min(gy[0], b.y0), Math.max(gy[1], b.y1)] : [b.y0, b.y1]);
  }
  const out: Record<string, ChartView | null> = {};
  for (const c of cells) {
    const b = auto.get(c.id);
    if (!b) {
      out[c.id] = null;
      continue;
    }
    const o = z.own[c.id];
    const [x0, x1] = lx ? z.zx[c.spec.xLabel] ?? ux.get(c.spec.xLabel)! : o ? [o.x0, o.x1] : [b.x0, b.x1];
    const [y0, y1] = ly ? z.zy[c.spec.yLabel] ?? uy.get(c.spec.yLabel)! : o ? [o.y0, o.y1] : [b.y0, b.y1];
    out[c.id] = { x0, x1, y0, y1 };
  }
  return out;
}

/** The cells of a comparison that currently resolve to a plot (missing plots are skipped; empty plots have `reason`). */
export function compareCells(p: TireProject, c: CompareItem): { id: string; name: string; spec: ChartSpec | null; reason: string }[] {
  const out: { id: string; name: string; spec: ChartSpec | null; reason: string }[] = [];
  for (const id of c.plotIds) {
    const pl = p.plots.find((x) => x.id === id);
    if (!pl) continue;
    const v = buildPlot(p, pl);
    out.push({ id, name: pl.name, spec: v.type === "chart" ? v.spec : null, reason: v.type === "empty" ? v.reason : "" });
  }
  return out;
}

export interface CompareOpts {
  cellW?: number;
  cellH?: number;
  scale?: number;
  views?: Record<string, ChartView | null>;
}

const PAD = 16;
const GAP = 12;
const TITLE_H = 34;

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const t = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(t).width > maxW) {
      lines.push(line);
      line = word;
    } else line = t;
  }
  if (line) lines.push(line);
  return lines;
}

export async function compareBlob(p: TireProject, c: CompareItem, el: Element, o: CompareOpts = {}): Promise<Blob> {
  const cells = compareCells(p, c);
  const cellW = o.cellW ?? 640;
  const cellH = o.cellH ?? c.cellHeight ?? CELL_H;
  const scale = o.scale ?? 2;
  const cols = Math.max(1, Math.min(4, c.cols || 1));
  const rows = Math.max(1, Math.ceil(cells.length / cols));
  const W = PAD * 2 + cols * cellW + (cols - 1) * GAP;
  const H = PAD + TITLE_H + rows * cellH + (rows - 1) * GAP + PAD;
  const cv = document.createElement("canvas");
  cv.width = Math.round(W * scale);
  cv.height = Math.round(H * scale);
  const ctx = cv.getContext("2d")!;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  const ink = chartInk(el);
  const color = (col: string) => resolveColor(col, el);
  const family = ink.font.replace(/^\S+\s+/, "");

  ctx.fillStyle = ink.bg;
  ctx.fillRect(0, 0, W, H);
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.font = `600 15px ${family}`;
  ctx.fillStyle = ink.ink;
  ctx.fillText(c.name, PAD, PAD + 16);

  const views =
    o.views ??
    cellViews(
      cells.flatMap((x) => (x.spec ? [{ id: x.id, spec: x.spec }] : [])),
      c.link,
    );
  cells.forEach((cell, i) => {
    const x = PAD + (i % cols) * (cellW + GAP);
    const y = PAD + TITLE_H + Math.floor(i / cols) * (cellH + GAP);
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    ctx.rect(0, 0, cellW, cellH);
    ctx.clip();
    if (cell.spec) drawChart(ctx, cellW, cellH, cell.spec, views[cell.id] ?? null, ink, color, { background: true });
    else {
      ctx.fillStyle = ink.bg;
      ctx.fillRect(0, 0, cellW, cellH);
      ctx.font = `600 13px ${family}`;
      ctx.fillStyle = ink.ink;
      ctx.fillText(cell.name, 12, 24);
      ctx.font = `12px ${family}`;
      ctx.fillStyle = ink.ink2;
      wrapText(ctx, cell.reason, cellW - 24).forEach((l, j) => ctx.fillText(l, 12, 46 + j * 16));
    }
    ctx.restore();
    ctx.strokeStyle = ink.line;
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, cellW - 1, cellH - 1);
  });

  const blob = await new Promise<Blob | null>((r) => cv.toBlob(r, "image/png"));
  if (!blob) throw new Error("PNG encoding failed");
  return blob;
}

export async function comparePng(p: TireProject, c: CompareItem, el: Element, o: CompareOpts = {}): Promise<Uint8Array> {
  return new Uint8Array(await (await compareBlob(p, c, el, o)).arrayBuffer());
}

/** Copy the page as an image; toasts on failure. */
export async function copyCompare(p: TireProject, c: CompareItem, el: Element, o: CompareOpts = {}): Promise<boolean> {
  try {
    if (!(await copyPng(await compareBlob(p, c, el, o)))) throw new Error("copy failed");
    logOnly({ kind: "export", item: refOf("compare", c), summary: `Copied comparison “${c.name}” as an image` });
    toast("Copied");
    return true;
  } catch {
    toast("Couldn't copy here — use PNG", "warn");
    return false;
  }
}
