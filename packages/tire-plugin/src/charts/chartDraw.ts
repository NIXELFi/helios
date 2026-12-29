// Pure canvas drawing for ChartSpec: title, legend, axis titles, bands, heat
// map + contours, grid, series. Used on screen (PlotCanvas) and for export.

import { contourLevels, contourLines, type Seg } from "./contour";
import { lerpMap, mapOf } from "./colormap";
import { drawMesh, meshValid, meshZRange } from "./mesh";
import { DEFAULT_CAMERA, type ChartSpec, type ChartView, type HeatSpec, type MeshCamera } from "./plotSpec";
import { chartInk, resolveColor, type ChartInk } from "./theme";
import { niceTicks, tickLabel } from "./useSize";

const ROW = 16;
const LEG_SAMPLE = 26;

const family = (ink: ChartInk) => ink.font.split(" ").slice(1).join(" ");

function validHeat(h: HeatSpec | undefined): h is HeatSpec {
  return !!h && h.xs.length > 1 && h.ys.length > 1 && h.z.length > 1;
}

/** [lo, hi] of the heat colour scale. */
function heatRange(h: HeatSpec): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (const row of h.z) for (const v of row) if (Number.isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; }
  if (!Number.isFinite(lo)) return [0, 1];
  if (h.colormap === "diverging") {
    const m = Math.max(Math.abs(lo), Math.abs(hi)) || 1;
    lo = -m;
    hi = m;
  }
  if (hi === lo) hi = lo + 1;
  return [lo, hi];
}

/** The colour bar of a chart: a heat map's, or a mesh's (z range incl. its points). */
function colorScale(spec: ChartSpec): { lo: number; hi: number; zLabel: string; colormap: "diverging" | "sequential" } | null {
  if (spec.mesh) {
    if (!meshValid(spec.mesh)) return null;
    const [lo, hi] = meshZRange(spec.mesh);
    return { lo, hi, zLabel: spec.mesh.zLabel, colormap: spec.mesh.colormap };
  }
  const heat = validHeat(spec.heat) ? spec.heat : undefined;
  if (!heat) return null;
  const [lo, hi] = heatRange(heat);
  return { lo, hi, zLabel: heat.zLabel, colormap: heat.colormap };
}

// ---------------------------------------------------------------- bounds

export function chartBounds(spec: ChartSpec): ChartView | null {
  if (spec.mesh) return null;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const s of spec.series) {
    const n = Math.min(s.x.length, s.y.length);
    for (let i = 0; i < n; i++) {
      const x = s.x[i];
      const y = s.y[i];
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  const heat = validHeat(spec.heat) ? spec.heat : undefined;
  if (heat) {
    for (const x of heat.xs) if (Number.isFinite(x)) { if (x < x0) x0 = x; if (x > x1) x1 = x; }
    for (const y of heat.ys) if (Number.isFinite(y)) { if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (!Number.isFinite(x0) || !Number.isFinite(y0)) return null;
  const [rx0, rx1] = spec.xRange ?? [null, null];
  const [ry0, ry1] = spec.yRange ?? [null, null];
  if (rx0 != null && Number.isFinite(rx0)) x0 = rx0;
  if (rx1 != null && Number.isFinite(rx1)) x1 = rx1;
  let auto0 = !(ry0 != null && Number.isFinite(ry0));
  let auto1 = !(ry1 != null && Number.isFinite(ry1));
  if (!auto0) y0 = ry0 as number;
  if (!auto1) y1 = ry1 as number;
  if (spec.symmetricY) {
    const m = Math.max(Math.abs(y0), Math.abs(y1));
    y0 = -m;
    y1 = m;
    auto0 = auto1 = true;
  }
  if (x1 === x0) { x0 -= 1; x1 += 1; }
  if (y1 === y0) { y0 -= 1; y1 += 1; }
  if (!heat) {
    const py = (y1 - y0) * 0.05;
    if (auto0) y0 -= py;
    if (auto1) y1 += py;
  }
  return { x0, x1, y0, y1 };
}

// ---------------------------------------------------------------- layout

interface LegendEntry {
  text: string;
  color: string;
  kind: "line" | "points" | "band";
  width?: number;
  dash?: number[];
  alpha?: number;
  size?: number;
}

interface LegendItem extends LegendEntry {
  /** Left edge of the sample; text follows it. */
  x: number;
  /** Row centre. */
  y: number;
}

export interface ChartLayout {
  plot: { l: number; t: number; w: number; h: number };
  title: { x: number; y: number; text: string } | null;
  xTitle: { x: number; y: number; text: string } | null;
  yTitle: { x: number; y: number; text: string } | null;
  legend: { items: LegendItem[]; box: { x: number; y: number; w: number; h: number } | null };
  cbar: { x: number; y: number; w: number; h: number; labelX: number; titleX: number } | null;
}

function legendEntries(spec: ChartSpec): LegendEntry[] {
  const out: LegendEntry[] = [];
  const seen = new Set<string>();
  if (spec.mesh) {
    for (const p of spec.mesh.points ?? []) if (!p.noLegend) out.push({ text: p.label, color: p.color, kind: "points", alpha: 0.85, size: 3 });
    return out;
  }
  const add = (e: LegendEntry) => {
    const k = `${e.text}\u0000${e.color}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push(e);
  };
  for (const s of spec.series) {
    if (s.noLegend) continue;
    const text = s.legend ?? s.label;
    if (s.mode === "points") add({ text, color: s.color, kind: "points", alpha: Math.max(s.alpha ?? 0.35, 0.8), size: Math.min(s.size ?? 3, 4) });
    else add({ text, color: s.color, kind: "line", width: s.width ?? 1.6, dash: s.dash });
  }
  for (const b of spec.bands ?? []) {
    if (b.label) add({ text: b.label, color: b.color ?? "", kind: "band", alpha: Math.min(1, (b.alpha ?? 0.12) * 2) });
  }
  return out;
}

export function layoutChart(ctx: CanvasRenderingContext2D, w: number, h: number, spec: ChartSpec, ink: ChartInk, view?: ChartView | null): ChartLayout {
  ctx.save();
  ctx.font = ink.font;
  const b = view ?? chartBounds(spec);
  const title = spec.title?.trim() ? spec.title : "";
  const cs = colorScale(spec);
  const is3d = !!spec.mesh;

  // y tick label width (a 3D chart draws its own axes inside the plot rect)
  let tickW = 12;
  if (b && !is3d) for (const t of niceTicks(b.y0, b.y1, Math.max(3, Math.floor(h / 45)))) tickW = Math.max(tickW, ctx.measureText(tickLabel(t)).width);
  const yT = spec.yLabel && !is3d ? 14 : 0;
  const l = is3d ? 8 : 8 + yT + (yT ? 6 : 0) + tickW + 6;

  // colour bar block
  let r = 14;
  let cbarX = 0, labelX = 0, titleX = 0;
  if (cs) {
    const { lo, hi } = cs;
    const lw = Math.max(...[lo, hi, 0].map((v) => ctx.measureText(tickLabel(v)).width));
    const zt = cs.zLabel ? 14 : 0;
    r = 10 + 12 + 4 + lw + (zt ? 6 + zt : 0) + 8;
    cbarX = w - r + 10;
    labelX = cbarX + 12 + 4;
    titleX = labelX + lw + 6 + 7;
  }
  const pw = Math.max(20, w - l - r);
  const t = title ? 30 : 8;

  // legend
  const entries = spec.legend === "none" ? [] : legendEntries(spec);
  for (const e of entries) (e as LegendEntry & { tw?: number }).tw = ctx.measureText(e.text).width;
  const ew = (e: LegendEntry) => LEG_SAMPLE + 6 + (e as LegendEntry & { tw?: number }).tw!;
  const items: LegendItem[] = [];
  let rows = 0;
  if (entries.length && spec.legend === "below") {
    let x = l;
    let row = 0;
    const maxX = w - 8;
    for (const e of entries) {
      const wd = ew(e);
      if (x > l && x + wd > maxX) { x = l; row++; }
      items.push({ ...e, x, y: row * ROW + ROW / 2 });
      x += wd + 14;
    }
    rows = row + 1;
  }
  const xl = spec.xLabel && !is3d ? 16 : 0;
  const legendBlock = rows ? rows * ROW + 4 : 0;
  const ph = Math.max(20, h - t - ((is3d ? 0 : 16) + xl + legendBlock + 6));
  const pb = t + ph;
  // Below-legend rows sit under the x tick labels and title (a 3D chart has neither).
  for (const it of items) it.y += pb + (is3d ? 0 : 16) + xl + 4;

  let box: ChartLayout["legend"]["box"] = null;
  if (entries.length && spec.legend !== "below") {
    const bw = Math.max(...entries.map(ew)) + 12;
    const bh = entries.length * ROW + 8;
    const right = spec.legend === "top-right" || spec.legend === "bottom-right";
    const bottom = spec.legend === "bottom-left" || spec.legend === "bottom-right";
    const bx = right ? l + pw - 6 - bw : l + 6;
    const by = bottom ? t + ph - 6 - bh : t + 6;
    box = { x: bx, y: by, w: bw, h: bh };
    entries.forEach((e, i) => items.push({ ...e, x: bx + 6, y: by + 4 + i * ROW + ROW / 2 }));
  }
  ctx.restore();
  return {
    plot: { l, t, w: pw, h: ph },
    title: title ? { x: l, y: 19, text: title } : null,
    xTitle: spec.xLabel && !is3d ? { x: l + pw / 2, y: pb + 28, text: spec.xLabel } : null,
    yTitle: spec.yLabel && !is3d ? { x: 8 + 7, y: t + ph / 2, text: spec.yLabel } : null,
    legend: { items, box },
    cbar: cs ? { x: cbarX, y: t, w: 12, h: ph, labelX, titleX } : null,
  };
}

export function toData(layout: ChartLayout, view: ChartView, px: number, py: number): { x: number; y: number } | null {
  const p = layout.plot;
  if (px < p.l || px > p.l + p.w || py < p.t || py > p.t + p.h) return null;
  return {
    x: view.x0 + ((px - p.l) / p.w) * (view.x1 - view.x0),
    y: view.y1 - ((py - p.t) / p.h) * (view.y1 - view.y0),
  };
}

export function toPx(layout: ChartLayout, view: ChartView, x: number, y: number): { X: number; Y: number } {
  const p = layout.plot;
  return {
    X: p.l + ((x - view.x0) / (view.x1 - view.x0)) * p.w,
    Y: p.t + (1 - (y - view.y0) / (view.y1 - view.y0)) * p.h,
  };
}

// ---------------------------------------------------------------- drawing

const heatImages = new WeakMap<HeatSpec, HTMLCanvasElement>();
const heatContours = new WeakMap<HeatSpec, { n: number; lines: { level: number; segs: Seg[] }[] }>();

function heatImage(h: HeatSpec): HTMLCanvasElement {
  const hit = heatImages.get(h);
  if (hit) return hit;
  const nx = h.xs.length;
  const ny = h.ys.length;
  const [lo, hi] = heatRange(h);
  const map = mapOf(h.colormap);
  const off = document.createElement("canvas");
  off.width = nx;
  off.height = ny;
  const c = off.getContext("2d")!;
  const img = c.createImageData(nx, ny);
  for (let iy = 0; iy < ny; iy++) {
    for (let ix = 0; ix < nx; ix++) {
      const v = h.z[iy]?.[ix];
      const [r, g, b] = Number.isFinite(v) ? lerpMap(map, (v - lo) / (hi - lo)) : [60, 60, 60];
      const o = ((ny - 1 - iy) * nx + ix) * 4;
      img.data[o] = r;
      img.data[o + 1] = g;
      img.data[o + 2] = b;
      img.data[o + 3] = 255;
    }
  }
  c.putImageData(img, 0, 0);
  heatImages.set(h, off);
  return off;
}

function contoursOf(h: HeatSpec, n: number) {
  const hit = heatContours.get(h);
  if (hit && hit.n === n) return hit.lines;
  const [lo, hi] = heatRange(h);
  const lines = contourLines(h.z, h.xs, h.ys, contourLevels(lo, hi, n));
  heatContours.set(h, { n, lines });
  return lines;
}

function drawLegend(ctx: CanvasRenderingContext2D, lay: ChartLayout, ink: ChartInk, color: (c: string) => string): void {
  const { items, box } = lay.legend;
  if (!items.length) return;
  ctx.save();
  if (box) {
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = ink.bg;
    ctx.fillRect(box.x, box.y, box.w, box.h);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = ink.line;
    ctx.lineWidth = 1;
    ctx.strokeRect(box.x + 0.5, box.y + 0.5, box.w - 1, box.h - 1);
  }
  ctx.font = ink.font;
  ctx.textBaseline = "middle";
  for (const it of items) {
    const c = color(it.color || ink.ink2);
    ctx.globalAlpha = 1;
    if (it.kind === "line") {
      ctx.strokeStyle = c;
      ctx.lineWidth = it.width ?? 1.6;
      ctx.setLineDash(it.dash ?? []);
      ctx.beginPath();
      ctx.moveTo(it.x, it.y);
      ctx.lineTo(it.x + LEG_SAMPLE, it.y);
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (it.kind === "points") {
      ctx.globalAlpha = it.alpha ?? 0.8;
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.arc(it.x + LEG_SAMPLE / 2, it.y, it.size ?? 3, 0, 2 * Math.PI);
      ctx.fill();
    } else {
      ctx.globalAlpha = it.alpha ?? 0.24;
      ctx.fillStyle = c;
      ctx.fillRect(it.x + LEG_SAMPLE / 2 - 5, it.y - 5, 10, 10);
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = ink.ink2;
    ctx.fillText(it.text, it.x + LEG_SAMPLE + 6, it.y);
  }
  ctx.restore();
}

function drawColorBar(ctx: CanvasRenderingContext2D, lay: ChartLayout, spec: ChartSpec, ink: ChartInk): void {
  const cs = colorScale(spec);
  if (!cs || !lay.cbar) return;
  const cb = lay.cbar;
  const { lo, hi } = cs;
  const map = mapOf(cs.colormap);
  for (let i = 0; i < cb.h; i++) {
    const [r, g, b] = lerpMap(map, 1 - i / cb.h);
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(cb.x, cb.y + i, cb.w, 1);
  }
  ctx.font = ink.font;
  ctx.fillStyle = ink.ink2;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(tickLabel(hi), cb.labelX, cb.y + 8);
  ctx.fillText(tickLabel(lo), cb.labelX, cb.y + cb.h);
  if (lo < 0 && hi > 0) ctx.fillText("0", cb.labelX, cb.y + cb.h / 2 + 3);
  if (cs.zLabel) {
    ctx.save();
    ctx.font = `11px ${family(ink)}`;
    ctx.translate(cb.titleX, cb.y + cb.h / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(cs.zLabel, 0, 0);
    ctx.restore();
  }
}

export function drawChart(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  spec: ChartSpec,
  view: ChartView | null,
  ink: ChartInk,
  color: (c: string) => string,
  opts?: { background?: boolean; camera?: MeshCamera | null },
): ChartLayout {
  const v = spec.mesh ? null : view ?? chartBounds(spec);
  const lay = layoutChart(ctx, w, h, spec, ink, v);
  const { l, t, w: pw, h: ph } = lay.plot;
  ctx.save();
  if (opts?.background) {
    ctx.fillStyle = ink.bg;
    ctx.fillRect(0, 0, w, h);
  }
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  if (lay.title) {
    ctx.font = `600 13px ${family(ink)}`;
    ctx.fillStyle = ink.ink;
    ctx.fillText(lay.title.text, lay.title.x, lay.title.y);
  }
  if (spec.mesh) {
    drawMesh(ctx, lay.plot, spec, opts?.camera ?? spec.mesh.camera ?? DEFAULT_CAMERA, ink, color);
    drawColorBar(ctx, lay, spec, ink);
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    drawLegend(ctx, lay, ink, color);
    ctx.restore();
    return lay;
  }
  if (!v) {
    ctx.font = ink.font;
    ctx.fillStyle = ink.ink2;
    ctx.textAlign = "center";
    ctx.fillText("No data", l + pw / 2, t + ph / 2);
    ctx.restore();
    return lay;
  }
  const dx = v.x1 - v.x0 || 1;
  const dy = v.y1 - v.y0 || 1;
  const sx = (x: number) => l + ((x - v.x0) / dx) * pw;
  const sy = (y: number) => t + (1 - (y - v.y0) / dy) * ph;
  const heat = validHeat(spec.heat) ? spec.heat : undefined;

  // ticks (labels outside the clip; grid inside)
  const xt = niceTicks(v.x0, v.x1, Math.max(3, Math.floor(pw / 80)));
  const yt = niceTicks(v.y0, v.y1, Math.max(3, Math.floor(ph / 45)));
  ctx.font = ink.font;
  ctx.fillStyle = ink.ink2;
  for (const tk of xt) {
    const s = tickLabel(tk);
    const X = sx(tk);
    if (X < l - 1 || X > l + pw + 1) continue;
    ctx.fillText(s, X - ctx.measureText(s).width / 2, t + ph + 13);
  }
  for (const tk of yt) {
    const Y = sy(tk);
    if (Y < t - 1 || Y > t + ph + 1) continue;
    ctx.fillText(tickLabel(tk), l - 6 - ctx.measureText(tickLabel(tk)).width, Y + 3);
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(l, t, pw, ph);
  ctx.clip();

  // bands
  for (const b of spec.bands ?? []) {
    const c = color(b.color ?? ink.ink2);
    const lo = Math.min(b.from, b.to);
    const hi = Math.max(b.from, b.to);
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) continue;
    let rx = l, ry = t, rw = pw, rh = ph;
    if (b.axis === "x") {
      rx = sx(lo);
      rw = sx(hi) - rx;
    } else {
      ry = sy(hi);
      rh = sy(lo) - ry;
    }
    ctx.globalAlpha = b.alpha ?? 0.12;
    ctx.fillStyle = c;
    ctx.fillRect(rx, ry, rw, rh);
    ctx.globalAlpha = 0.6;
    ctx.strokeStyle = c;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    if (b.axis === "x") {
      for (const X of [rx, rx + rw]) { ctx.moveTo(Math.round(X) + 0.5, t); ctx.lineTo(Math.round(X) + 0.5, t + ph); }
    } else {
      for (const Y of [ry, ry + rh]) { ctx.moveTo(l, Math.round(Y) + 0.5); ctx.lineTo(l + pw, Math.round(Y) + 0.5); }
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    if (b.label) {
      ctx.fillStyle = ink.ink2;
      ctx.font = ink.font;
      ctx.fillText(b.label, Math.max(l, b.axis === "x" ? rx : l) + 4, Math.max(t, b.axis === "x" ? t : ry) + 12);
    }
  }

  // heat + contours
  if (heat) {
    const xs = heat.xs, ys = heat.ys;
    const X0 = sx(xs[0]), X1 = sx(xs[xs.length - 1]);
    const Y0 = sy(ys[ys.length - 1]), Y1 = sy(ys[0]);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(heatImage(heat), Math.min(X0, X1), Math.min(Y0, Y1), Math.abs(X1 - X0), Math.abs(Y1 - Y0));
    if (heat.contours && heat.contours > 0) {
      const lines = contoursOf(heat, heat.contours);
      ctx.strokeStyle = ink.ink;
      ctx.lineWidth = 1;
      ctx.globalAlpha = 0.45;
      ctx.beginPath();
      for (const ln of lines) for (const s of ln.segs) { ctx.moveTo(sx(s[0]), sy(s[1])); ctx.lineTo(sx(s[2]), sy(s[3])); }
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.font = "9px " + family(ink);
      for (const ln of lines) {
        let best: Seg | null = null;
        let bl = 0;
        for (const s of ln.segs) {
          const mx = sx((s[0] + s[2]) / 2), my = sy((s[1] + s[3]) / 2);
          if (mx < l + 14 || mx > l + pw - 14 || my < t + 8 || my > t + ph - 8) continue;
          const d = Math.hypot(sx(s[2]) - sx(s[0]), sy(s[3]) - sy(s[1]));
          if (d > bl) { bl = d; best = s; }
        }
        if (!best) continue;
        const txt = tickLabel(ln.level);
        const tw = ctx.measureText(txt).width;
        const mx = sx((best[0] + best[2]) / 2), my = sy((best[1] + best[3]) / 2);
        ctx.fillStyle = ink.bg;
        ctx.globalAlpha = 0.8;
        ctx.fillRect(mx - tw / 2 - 2, my - 6, tw + 4, 12);
        ctx.globalAlpha = 1;
        ctx.fillStyle = ink.ink;
        ctx.fillText(txt, mx - tw / 2, my + 3);
      }
    }
  }

  // grid (skipped over a heat map) + zero lines
  ctx.lineWidth = 1;
  if (!heat) {
    ctx.strokeStyle = ink.line;
    ctx.beginPath();
    for (const tk of xt) { const X = Math.round(sx(tk)) + 0.5; ctx.moveTo(X, t); ctx.lineTo(X, t + ph); }
    for (const tk of yt) { const Y = Math.round(sy(tk)) + 0.5; ctx.moveTo(l, Y); ctx.lineTo(l + pw, Y); }
    ctx.stroke();
  }
  ctx.strokeStyle = ink.line2;
  ctx.beginPath();
  if (v.y0 < 0 && v.y1 > 0) { const Y = Math.round(sy(0)) + 0.5; ctx.moveTo(l, Y); ctx.lineTo(l + pw, Y); }
  if (v.x0 < 0 && v.x1 > 0) { const X = Math.round(sx(0)) + 0.5; ctx.moveTo(X, t); ctx.lineTo(X, t + ph); }
  ctx.stroke();

  // series: points first so curves draw on top
  const ordered = [...spec.series].sort((a, b) => (a.mode === "points" ? 0 : 1) - (b.mode === "points" ? 0 : 1));
  for (const s of ordered) {
    const n = Math.min(s.x.length, s.y.length);
    if (s.mode === "points") {
      ctx.fillStyle = color(s.color);
      ctx.globalAlpha = s.alpha ?? 0.35;
      const rad = s.size ?? 1.6;
      for (let i = 0; i < n; i++) {
        const x = s.x[i];
        const y = s.y[i];
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        const X = sx(x), Y = sy(y);
        if (X < l - 8 || X > l + pw + 8 || Y < t - 8 || Y > t + ph + 8) continue;
        if (s.size) {
          ctx.beginPath();
          ctx.arc(X, Y, rad, 0, 2 * Math.PI);
          ctx.fill();
        } else ctx.fillRect(X - rad, Y - rad, 2 * rad, 2 * rad);
      }
      ctx.globalAlpha = 1;
    } else {
      ctx.strokeStyle = color(s.color);
      ctx.lineWidth = s.width ?? 1.6;
      ctx.setLineDash(s.dash ?? []);
      ctx.lineJoin = "round";
      ctx.beginPath();
      let pen = false;
      for (let i = 0; i < n; i++) {
        const x = s.x[i];
        const y = s.y[i];
        if (!Number.isFinite(x) || !Number.isFinite(y)) { pen = false; continue; }
        if (pen) ctx.lineTo(sx(x), sy(y));
        else ctx.moveTo(sx(x), sy(y));
        pen = true;
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
  ctx.restore();

  // axis titles
  ctx.font = `11px ${family(ink)}`;
  ctx.fillStyle = ink.ink2;
  ctx.textAlign = "center";
  if (lay.xTitle) ctx.fillText(lay.xTitle.text, lay.xTitle.x, lay.xTitle.y);
  if (lay.yTitle) {
    ctx.save();
    ctx.translate(lay.yTitle.x, lay.yTitle.y);
    ctx.rotate(-Math.PI / 2);
    ctx.textBaseline = "middle";
    ctx.fillText(lay.yTitle.text, 0, 0);
    ctx.restore();
  }

  drawColorBar(ctx, lay, spec, ink);

  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  drawLegend(ctx, lay, ink, color);
  ctx.restore();
  return lay;
}

// ---------------------------------------------------------------- export

export async function chartBlob(spec: ChartSpec, el: Element, o: { w?: number; h?: number; scale?: number; view?: ChartView | null; camera?: MeshCamera | null } = {}): Promise<Blob> {
  const w = o.w ?? 1000;
  const h = o.h ?? 600;
  const scale = o.scale ?? 2;
  const cv = document.createElement("canvas");
  cv.width = Math.round(w * scale);
  cv.height = Math.round(h * scale);
  const ctx = cv.getContext("2d")!;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  drawChart(ctx, w, h, spec, o.view ?? null, chartInk(el), (c) => resolveColor(c, el), { background: true, camera: o.camera });
  const blob = await new Promise<Blob | null>((r) => cv.toBlob(r, "image/png"));
  if (!blob) throw new Error("PNG encoding failed");
  return blob;
}

export async function chartPng(spec: ChartSpec, el: Element, o: { w?: number; h?: number; scale?: number; view?: ChartView | null; camera?: MeshCamera | null } = {}): Promise<Uint8Array> {
  return new Uint8Array(await (await chartBlob(spec, el, o)).arrayBuffer());
}

/** Copy the chart as an image to the clipboard; false on any failure. */
export async function copyChart(spec: ChartSpec, el: Element, o: { w?: number; h?: number; scale?: number; view?: ChartView | null; camera?: MeshCamera | null } = {}): Promise<boolean> {
  try {
    const blob = await chartBlob(spec, el, o);
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    return true;
  } catch {
    return false;
  }
}
