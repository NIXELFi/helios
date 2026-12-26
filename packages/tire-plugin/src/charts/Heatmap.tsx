// Carpet / heatmap: z on a regular (x, y) grid, drawn as an image with a
// colour bar. Diverging colormap (RdBu) for signed quantities like Fy.

import { useEffect, useRef } from "react";
import { chartInk, useChartTheme } from "./theme";
import { niceTicks, tickLabel, useSize } from "./useSize";

// RdBu_r anchors (blue → white → red) and viridis anchors.
const RDBU: [number, number, number][] = [
  [5, 48, 97], [33, 102, 172], [67, 147, 195], [146, 197, 222], [209, 229, 240],
  [247, 247, 247], [253, 219, 199], [244, 165, 130], [214, 96, 77], [178, 24, 43], [103, 0, 31],
];
const VIRIDIS: [number, number, number][] = [
  [68, 1, 84], [72, 40, 120], [62, 74, 137], [49, 104, 142], [38, 130, 142],
  [31, 158, 137], [53, 183, 121], [109, 205, 89], [180, 222, 44], [253, 231, 37],
];

function lerpMap(map: [number, number, number][], t: number): [number, number, number] {
  const u = Math.min(1, Math.max(0, t)) * (map.length - 1);
  const i = Math.min(map.length - 2, Math.floor(u));
  const f = u - i;
  const a = map[i];
  const b = map[i + 1];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

interface Props {
  title?: string;
  /** z[iy][ix] */
  z: number[][];
  xs: number[];
  ys: number[];
  xLabel: string;
  yLabel: string;
  zLabel: string;
  diverging?: boolean;
  height?: number;
}

const PAD = { l: 52, r: 64, t: 8, b: 32 };

export function Heatmap({ title, z, xs, ys, xLabel, yLabel, zLabel, diverging = true, height = 320 }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const { w } = useSize(wrap);
  const theme = useChartTheme();

  useEffect(() => {
    const cv = canvas.current;
    if (!cv || w <= 0 || !z.length || !xs.length || !ys.length) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(height * dpr);
    cv.style.width = `${w}px`;
    cv.style.height = `${height}px`;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, height);
    const ink = chartInk(cv);

    let lo = Infinity;
    let hi = -Infinity;
    for (const row of z) for (const v of row) if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    if (diverging) { const m = Math.max(Math.abs(lo), Math.abs(hi)) || 1; lo = -m; hi = m; }
    if (hi === lo) hi = lo + 1;
    const map = diverging ? RDBU : VIRIDIS;

    const pw = w - PAD.l - PAD.r;
    const ph = height - PAD.t - PAD.b;
    const nx = xs.length;
    const ny = ys.length;
    const img = ctx.createImageData(nx, ny);
    for (let iy = 0; iy < ny; iy++) {
      for (let ix = 0; ix < nx; ix++) {
        const v = z[iy][ix];
        const [r, g, b] = Number.isFinite(v) ? lerpMap(map, (v - lo) / (hi - lo)) : [40, 40, 40];
        const o = ((ny - 1 - iy) * nx + ix) * 4;
        img.data[o] = r;
        img.data[o + 1] = g;
        img.data[o + 2] = b;
        img.data[o + 3] = 255;
      }
    }
    const off = document.createElement("canvas");
    off.width = nx;
    off.height = ny;
    off.getContext("2d")!.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(off, PAD.l, PAD.t, pw, ph);

    const x0 = xs[0], x1 = xs[nx - 1], y0 = ys[0], y1 = ys[ny - 1];
    ctx.font = ink.font;
    ctx.fillStyle = ink.ink2;
    for (const t of niceTicks(x0, x1, 6)) {
      const X = PAD.l + ((t - x0) / (x1 - x0)) * pw;
      const s = tickLabel(t);
      ctx.fillText(s, X - ctx.measureText(s).width / 2, PAD.t + ph + 13);
    }
    for (const t of niceTicks(y0, y1, 5)) {
      const Y = PAD.t + (1 - (t - y0) / (y1 - y0)) * ph;
      const s = tickLabel(t);
      ctx.fillText(s, PAD.l - 6 - ctx.measureText(s).width, Y + 3);
    }
    ctx.fillText(xLabel, PAD.l + pw - ctx.measureText(xLabel).width, height - 4);
    ctx.save();
    ctx.translate(11, PAD.t + ctx.measureText(yLabel).width);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(yLabel, 0, 0);
    ctx.restore();

    // colour bar
    const bx = PAD.l + pw + 14;
    for (let i = 0; i < ph; i++) {
      const [r, g, b] = lerpMap(map, 1 - i / ph);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(bx, PAD.t + i, 10, 1);
    }
    ctx.fillStyle = ink.ink2;
    ctx.fillText(tickLabel(hi), bx + 13, PAD.t + 8);
    ctx.fillText(tickLabel(lo), bx + 13, PAD.t + ph);
    ctx.fillText(zLabel, bx - 2, PAD.t + ph / 2);
  }, [z, xs, ys, w, height, xLabel, yLabel, zLabel, diverging, theme]);

  return (
    <div className="tl-chart">
      {title && <div className="nx-s12 nx-b6" style={{ paddingBottom: 6 }}>{title}</div>}
      <div ref={wrap} style={{ position: "relative", width: "100%", height }}>
        <canvas ref={canvas} style={{ position: "absolute", inset: 0 }} role="img" aria-label={title ?? "heatmap"} />
      </div>
    </div>
  );
}
