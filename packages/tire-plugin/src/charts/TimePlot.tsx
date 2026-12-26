// MoTeC i2-style time plot: stacked tiles (or one overlay tile) sharing an x
// axis, a values readout column (cursor / datum / delta), an overview strip,
// and cursor/datum/zoom interaction. Canvas-based; the trace layer and the
// cursor overlay are separate canvases so hovering never redraws the traces.
// Needs ./trace.css.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { IconArrowsHorizontal, IconX, IconZoomOut } from "@tabler/icons-react";
import { Tb, cx } from "../nx/kit";
import { chartInk, resolveColor, useChartTheme } from "./theme";
import { niceTicks, tickLabel, useSize } from "./useSize";

export interface TraceChannel {
  id: string;
  label: string;
  unit: string;
  color: string; // hex or "--nx-*" token
  data: ArrayLike<number>; // display units, same length as x
}
export interface TraceLimit {
  channelId: string;
  min: number | null;
  max: number | null;
  mode: "include" | "exclude";
}
export interface TimePlotProps {
  x: ArrayLike<number>;
  xLabel: string;
  channels: TraceChannel[];
  layout: "stacked" | "overlay";
  mask?: Uint8Array;
  limits?: TraceLimit[];
  selection?: [number, number] | null;
  onSelect?: (range: [number, number] | null) => void;
  height?: number;
  /** Run time (s) per sample, shown at the cursor and datum. */
  time?: ArrayLike<number>;
  /** Sample number per sample (file row), shown at the cursor and datum. */
  sample?: ArrayLike<number>;
}

// ---- geometry -------------------------------------------------------------

const PAD_L = 50;
const PAD_R = 10;
const HEAD = 52; // top band; the legend header sits beside it
const AXIS = 20; // x tick labels
const GAP = 6;
const OVH = 36; // overview strip
const TGAP = 2; // between stacked tiles
const EXCL_ALPHA = 0.35;

interface Geom {
  W: number;
  H: number;
  pw: number;
  tileTop: number[];
  tileH: number;
  tilesBot: number;
  ovTop: number;
}

function makeGeom(W: number, H: number, nTiles: number): Geom {
  const pw = Math.max(10, W - PAD_L - PAD_R);
  const ovTop = H - OVH - 2;
  const tilesBot = ovTop - GAP - AXIS;
  const nt = Math.max(1, nTiles);
  const tileH = Math.max(20, (tilesBot - HEAD - TGAP * (nt - 1)) / nt);
  const tileTop: number[] = [];
  for (let i = 0; i < nt; i++) tileTop.push(HEAD + i * (tileH + TGAP));
  return { W, H, pw, tileTop, tileH, tilesBot, ovTop };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** First index with a[i] >= v. */
function lowerBound(a: ArrayLike<number>, v: number): number {
  let lo = 0;
  let hi = a.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (a[m] < v) lo = m + 1;
    else hi = m;
  }
  return lo;
}

function nearestIndex(a: ArrayLike<number>, v: number): number {
  const i = lowerBound(a, v);
  if (i <= 0) return 0;
  if (i >= a.length) return a.length - 1;
  return v - a[i - 1] <= a[i] - v ? i - 1 : i;
}

const sw = (c: string) => (c.startsWith("--") ? `var(${c})` : c);

function fmt(v: number | undefined | null): string {
  if (v === undefined || v === null || !Number.isFinite(v)) return "—";
  const a = Math.abs(v);
  if (a !== 0 && (a >= 1e6 || a < 1e-3)) return v.toExponential(2);
  return String(Number(v.toPrecision(4)));
}
const fmtTime = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : `${v.toFixed(3)} s`);
const fmtDTime = (v: number | null) => (v === null || !Number.isFinite(v) ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(3)} s`);
const fmtSample = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : `#${Math.round(v)}`);
const fmtDSample = (v: number | null) => (v === null || !Number.isFinite(v) ? "—" : `${v > 0 ? "+" : ""}${Math.round(v)}`);
const fmtDelta = (v: number | null) => (v === null || !Number.isFinite(v) ? "—" : (v > 0 ? "+" : "") + fmt(v));

/** Excluded runs as x pairs [xa0, xb0, xa1, xb1, ...]. */
function maskRuns(x: ArrayLike<number>, mask: Uint8Array | undefined): Float64Array {
  if (!mask) return new Float64Array(0);
  const n = Math.min(x.length, mask.length);
  const out: number[] = [];
  let start = -1;
  for (let i = 0; i < n; i++) {
    if (mask[i] === 0) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      out.push(x[start], x[i]);
      start = -1;
    }
  }
  if (start >= 0) out.push(x[start], x[n - 1]);
  return Float64Array.from(out);
}

// ---- trace layer ----------------------------------------------------------

let bufs: { kmin: Float64Array; kmax: Float64Array; emin: Float64Array; emax: Float64Array } | null = null;
function getBufs(cols: number) {
  if (!bufs || bufs.kmin.length < cols) {
    bufs = { kmin: new Float64Array(cols), kmax: new Float64Array(cols), emin: new Float64Array(cols), emax: new Float64Array(cols) };
  }
  bufs.kmin.fill(Infinity, 0, cols);
  bufs.kmax.fill(-Infinity, 0, cols);
  bufs.emin.fill(Infinity, 0, cols);
  bufs.emax.fill(-Infinity, 0, cols);
  return bufs;
}

/** One series in one tile. Envelope per pixel column when dense, else polyline. */
function drawSeries(
  ctx: CanvasRenderingContext2D,
  x: ArrayLike<number>,
  d: ArrayLike<number>,
  mask: Uint8Array | undefined,
  i0: number,
  i1: number,
  v0: number,
  v1: number,
  pw: number,
  y0: number,
  y1: number,
  ty: number,
  th: number,
  color: string,
): void {
  const ky = th / (y1 - y0);
  const Y = (v: number) => ty + th - (v - y0) * ky;
  const sc = pw / (v1 - v0);
  const m = mask && mask.length >= d.length ? mask : undefined;
  ctx.lineWidth = 1.25;
  ctx.lineJoin = "round";
  ctx.strokeStyle = color;

  if (i1 - i0 + 1 > 2 * pw) {
    const cols = Math.ceil(pw) + 1;
    const b = getBufs(cols);
    for (let i = i0; i <= i1; i++) {
      const v = d[i];
      if (!Number.isFinite(v)) continue;
      let c = Math.floor((x[i] - v0) * sc);
      if (c < 0) c = 0;
      else if (c >= cols) c = cols - 1;
      if (m && m[i] === 0) {
        if (v < b.emin[c]) b.emin[c] = v;
        if (v > b.emax[c]) b.emax[c] = v;
      } else {
        if (v < b.kmin[c]) b.kmin[c] = v;
        if (v > b.kmax[c]) b.kmax[c] = v;
      }
    }
    for (let pass = 0; pass < (m ? 2 : 1); pass++) {
      const lo = pass === 0 ? b.kmin : b.emin;
      const hi = pass === 0 ? b.kmax : b.emax;
      ctx.globalAlpha = pass === 0 ? 1 : EXCL_ALPHA;
      ctx.beginPath();
      for (let c = 0; c < cols; c++) {
        if (hi[c] < lo[c]) continue;
        const X = c + 0.5;
        const ya = Y(hi[c]);
        let yb = Y(lo[c]);
        if (yb - ya < 1) yb = ya + 1;
        ctx.moveTo(X, ya);
        ctx.lineTo(X, yb);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    return;
  }

  const kept = new Path2D();
  const excl = m ? new Path2D() : null;
  let pen = false;
  let px = 0;
  let py = 0;
  for (let i = i0; i <= i1; i++) {
    const v = d[i];
    if (!Number.isFinite(v)) {
      pen = false;
      continue;
    }
    const X = (x[i] - v0) * sc;
    const Yv = Y(v);
    if (pen) {
      const p = m && m[i] === 0 ? excl! : kept;
      p.moveTo(px, py);
      p.lineTo(X, Yv);
    }
    px = X;
    py = Yv;
    pen = true;
  }
  ctx.stroke(kept);
  if (excl) {
    ctx.globalAlpha = EXCL_ALPHA;
    ctx.stroke(excl);
    ctx.globalAlpha = 1;
  }
  // A lone sample (no neighbours) would be invisible; mark it.
  if (i1 === i0 && Number.isFinite(d[i0])) {
    ctx.fillStyle = color;
    ctx.fillRect((x[i0] - v0) * sc - 1, Y(d[i0]) - 1, 2, 2);
  }
}

function fillBands(ctx: CanvasRenderingContext2D, runs: Float64Array, v0: number, v1: number, pw: number, y: number, h: number): void {
  if (runs.length === 0) return;
  const sc = pw / (v1 - v0);
  ctx.beginPath();
  let a = NaN;
  let b = NaN;
  for (let r = 0; r < runs.length; r += 2) {
    if (runs[r + 1] < v0 || runs[r] > v1) continue;
    const pa = (clamp(runs[r], v0, v1) - v0) * sc;
    const pb = (clamp(runs[r + 1], v0, v1) - v0) * sc;
    if (Number.isFinite(b) && pa - b < 1) {
      b = Math.max(b, pb);
    } else {
      if (Number.isFinite(a)) ctx.rect(a, y, Math.max(1, b - a), h);
      a = pa;
      b = pb;
    }
  }
  if (Number.isFinite(a)) ctx.rect(a, y, Math.max(1, b - a), h);
  ctx.fill();
}

interface Scales {
  y0: number[];
  y1: number[];
  tile: number[];
  colors: string[];
  ink: string;
  accent: string;
  datum: string;
  bg: string;
}

interface TraceParams {
  g: Geom;
  x: ArrayLike<number>;
  channels: TraceChannel[];
  layout: "stacked" | "overlay";
  mask: Uint8Array | undefined;
  runs: Float64Array;
  limits: TraceLimit[] | undefined;
  sel: [number, number] | null;
  v0: number;
  v1: number;
  xmin: number;
  xmax: number;
  ovRange: [number, number];
  xLabel: string;
  el: Element;
}

function drawTrace(ctx: CanvasRenderingContext2D, P: TraceParams): Scales {
  const { g, x, channels, layout, mask, runs, limits, sel, v0, v1, xmin, xmax, el } = P;
  const ink = chartInk(el);
  const accent = resolveColor("--nx-accent", el);
  const bad = resolveColor("--nx-red", el);
  const datum = resolveColor("--nx-best", el);
  const n = x.length;
  const colors = channels.map((c) => resolveColor(c.color, el));
  const span = v1 - v0;
  const pw = g.pw;
  const px0 = PAD_L;
  const xpx = (xv: number) => (xv - v0) * (pw / span);
  const nTiles = layout === "stacked" ? channels.length : 1;

  ctx.font = ink.font;
  ctx.textBaseline = "alphabetic";

  // visible sample window
  const i0 = Math.max(0, lowerBound(x, v0) - 1);
  const i1 = Math.min(n - 1, lowerBound(x, v1));

  // y scale per channel
  const y0s: number[] = [];
  const y1s: number[] = [];
  for (const ch of channels) {
    let lo = Infinity;
    let hi = -Infinity;
    const d = ch.data;
    for (let i = i0; i <= i1; i++) {
      const v = d[i];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
      lo = -1;
      hi = 1;
    } else if (hi === lo) {
      lo -= 1;
      hi += 1;
    } else {
      const p = (hi - lo) * 0.08;
      lo -= p;
      hi += p;
    }
    y0s.push(lo);
    y1s.push(hi);
  }
  const tileOf = channels.map((_, i) => (layout === "stacked" ? i : 0));
  const yOf = (ci: number, v: number) => {
    const t = tileOf[ci];
    return g.tileTop[t] + g.tileH - ((v - y0s[ci]) / (y1s[ci] - y0s[ci])) * g.tileH;
  };

  // x ticks (shared)
  const xt = niceTicks(v0, v1, Math.max(3, Math.floor(pw / 90)));

  for (let t = 0; t < nTiles; t++) {
    const ty = g.tileTop[t];
    const th = g.tileH;
    ctx.fillStyle = ink.bg;
    ctx.fillRect(px0, ty, pw, th);

    ctx.save();
    ctx.beginPath();
    ctx.rect(px0, ty, pw, th);
    ctx.clip();
    ctx.translate(px0, 0);

    // excluded bands
    ctx.fillStyle = ink.ink2;
    ctx.globalAlpha = 0.14;
    fillBands(ctx, runs, v0, v1, pw, ty, th);
    ctx.globalAlpha = 1;

    // vertical grid
    ctx.strokeStyle = ink.line;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const tv of xt) {
      const X = Math.round(xpx(tv)) + 0.5;
      ctx.moveTo(X, ty);
      ctx.lineTo(X, ty + th);
    }
    ctx.stroke();

    // horizontal grid + y ticks (first channel only in overlay)
    const gc = layout === "stacked" ? t : 0;
    if (channels[gc]) {
      const yt = niceTicks(y0s[gc], y1s[gc], th >= 90 ? 4 : 3);
      ctx.beginPath();
      for (const tv of yt) {
        const Y = Math.round(yOf(gc, tv)) + 0.5;
        ctx.moveTo(0, Y);
        ctx.lineTo(pw, Y);
      }
      ctx.stroke();
    }

    // selection tint
    if (sel) {
      const a = clamp(xpx(Math.min(sel[0], sel[1])), 0, pw);
      const b = clamp(xpx(Math.max(sel[0], sel[1])), 0, pw);
      if (b > a) {
        ctx.fillStyle = accent;
        ctx.globalAlpha = 0.16;
        ctx.fillRect(a, ty, b - a, th);
        ctx.globalAlpha = 1;
      }
    }

    // limit shading
    if (limits) {
      for (const L of limits) {
        const ci = channels.findIndex((c) => c.id === L.channelId);
        if (ci < 0 || tileOf[ci] !== t) continue;
        const yMax = L.max !== null ? clamp(yOf(ci, L.max), ty, ty + th) : ty;
        const yMin = L.min !== null ? clamp(yOf(ci, L.min), ty, ty + th) : ty + th;
        ctx.fillStyle = layout === "stacked" ? bad : colors[ci];
        ctx.globalAlpha = 0.08;
        if (L.mode === "include") {
          if (L.max !== null) ctx.fillRect(0, ty, pw, yMax - ty);
          if (L.min !== null) ctx.fillRect(0, yMin, pw, ty + th - yMin);
        } else {
          ctx.fillRect(0, yMax, pw, yMin - yMax);
        }
        ctx.globalAlpha = 1;
      }
    }

    // traces
    ctx.save();
    ctx.translate(0, 0);
    for (let ci = 0; ci < channels.length; ci++) {
      if (tileOf[ci] !== t) continue;
      drawSeries(ctx, x, channels[ci].data, mask, i0, i1, v0, v1, pw, y0s[ci], y1s[ci], ty, th, colors[ci]);
    }
    ctx.restore();

    // limit lines
    if (limits) {
      ctx.lineWidth = 1;
      ctx.setLineDash([5, 4]);
      for (const L of limits) {
        const ci = channels.findIndex((c) => c.id === L.channelId);
        if (ci < 0 || tileOf[ci] !== t) continue;
        ctx.strokeStyle = layout === "stacked" ? bad : colors[ci];
        ctx.beginPath();
        for (const lv of [L.min, L.max]) {
          if (lv === null) continue;
          const Y = Math.round(yOf(ci, lv)) + 0.5;
          if (Y < ty || Y > ty + th) continue;
          ctx.moveTo(0, Y);
          ctx.lineTo(pw, Y);
        }
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }
    ctx.restore();

    // border
    ctx.strokeStyle = ink.line2;
    ctx.lineWidth = 1;
    ctx.strokeRect(px0 + 0.5, ty + 0.5, pw - 1, th - 1);

    // y tick labels
    if (channels[gc]) {
      ctx.fillStyle = layout === "overlay" ? colors[gc] : ink.ink2;
      for (const tv of niceTicks(y0s[gc], y1s[gc], th >= 90 ? 4 : 3)) {
        const Y = yOf(gc, tv);
        if (Y < ty + 5 || Y > ty + th - 3) continue;
        const s = tickLabel(tv);
        ctx.fillText(s, px0 - 5 - ctx.measureText(s).width, Y + 3);
      }
    }
  }

  // x axis labels under the last tile
  ctx.fillStyle = ink.ink2;
  const axisY = g.tilesBot + 13;
  for (const tv of xt) {
    const X = px0 + xpx(tv);
    const s = tickLabel(tv);
    const tw = ctx.measureText(s).width;
    ctx.fillText(s, clamp(X - tw / 2, px0 - 8, px0 + pw - tw + 8), axisY);
  }
  ctx.fillText(P.xLabel, px0 - 5 - ctx.measureText(P.xLabel).width, axisY);

  // overview strip
  const ovT = g.ovTop;
  ctx.fillStyle = ink.bg;
  ctx.fillRect(px0, ovT, pw, OVH);
  const fullSpan = xmax - xmin;
  const ovx = (xv: number) => ((xv - xmin) / fullSpan) * pw;
  if (runs.length) {
    ctx.save();
    ctx.translate(px0, 0);
    ctx.fillStyle = ink.ink2;
    ctx.globalAlpha = 0.16;
    fillBands(ctx, runs, xmin, xmax, pw, ovT, OVH);
    ctx.restore();
    ctx.globalAlpha = 1;
  }
  if (channels[0] && n > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(px0, ovT, pw, OVH);
    ctx.clip();
    ctx.translate(px0, 0);
    const [lo, hi] = P.ovRange;
    drawSeries(ctx, x, channels[0].data, undefined, 0, n - 1, xmin, xmax, pw, lo, hi, ovT + 3, OVH - 6, colors[0]);
    if (sel) {
      const a = clamp(ovx(Math.min(sel[0], sel[1])), 0, pw);
      const b = clamp(ovx(Math.max(sel[0], sel[1])), 0, pw);
      ctx.fillStyle = accent;
      ctx.globalAlpha = 0.2;
      ctx.fillRect(a, ovT, Math.max(1, b - a), OVH);
      ctx.globalAlpha = 1;
    }
    // current window
    const wa = ovx(v0);
    const wb = ovx(v1);
    ctx.fillStyle = accent;
    ctx.globalAlpha = 0.14;
    ctx.fillRect(wa, ovT, Math.max(2, wb - wa), OVH);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(wa + 0.5, ovT + 0.75, Math.max(2, wb - wa) - 1, OVH - 1.5);
    ctx.restore();
  }
  ctx.strokeStyle = ink.line2;
  ctx.lineWidth = 1;
  ctx.strokeRect(px0 + 0.5, ovT + 0.5, pw - 1, OVH - 1);

  return { y0: y0s, y1: y1s, tile: tileOf, colors, ink: ink.ink, accent, datum, bg: ink.bg };
}

// ---- component ------------------------------------------------------------

type Drag =
  | { kind: "plot"; px0: number; px: number; shift: boolean; moved: boolean }
  | { kind: "ov"; off: number };

export function TimePlot(props: TimePlotProps) {
  const { x, xLabel, channels, layout, mask, limits, selection, onSelect, time, sample } = props;
  const n = x.length;
  const hasData = n > 1 && channels.length > 0;
  const nTiles = layout === "stacked" ? Math.max(1, channels.length) : 1;
  const H = props.height ?? (layout === "stacked" ? clamp(96 * nTiles + 60, 320, 760) : 440);

  const rootRef = useRef<HTMLDivElement>(null);
  const plotRef = useRef<HTMLDivElement>(null);
  const traceRef = useRef<HTMLCanvasElement>(null);
  const overRef = useRef<HTMLCanvasElement>(null);
  const { w: W } = useSize(plotRef);
  const theme = useChartTheme();

  const [win, setWinState] = useState<[number, number] | null>(null);
  const [cur, setCurState] = useState<number | null>(null);
  const [datum, setDatum] = useState<number | null>(null);

  const xmin = n ? x[0] : 0;
  let xmax = n ? x[n - 1] : 1;
  if (!(xmax > xmin)) xmax = xmin + 1;
  let v0 = xmin;
  let v1 = xmax;
  if (win) {
    const a = Math.max(win[0], xmin);
    const b = Math.min(win[1], xmax);
    if (b > a) {
      v0 = a;
      v1 = b;
    }
  }
  const g = useMemo(() => makeGeom(W, H, nTiles), [W, H, nTiles]);
  const runs = useMemo(() => maskRuns(x, mask), [x, mask]);
  const ovRange = useMemo((): [number, number] => {
    const d = channels[0]?.data;
    let lo = Infinity;
    let hi = -Infinity;
    if (d) {
      for (let i = 0; i < d.length; i++) {
        const v = d[i];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [-1, 1];
    if (hi === lo) return [lo - 1, hi + 1];
    const p = (hi - lo) * 0.05;
    return [lo - p, hi + p];
  }, [channels[0]?.data]); // eslint-disable-line react-hooks/exhaustive-deps

  // Latest values for event handlers (which are not re-created per render).
  const st = useRef({ g, x, n, v0, v1, xmin, xmax, win, hasData });
  st.current = { g, x, n, v0, v1, xmin, xmax, win, hasData };
  const curRef = useRef<number | null>(null);
  const datumRef = useRef<number | null>(null);
  datumRef.current = datum;
  const dragRef = useRef<Drag | null>(null);
  const pendX = useRef<number | null>(null);
  const raf = useRef(0);
  const scales = useRef<Scales | null>(null);
  const drawOv = useRef<() => void>(() => {});

  const queue = () => {
    if (raf.current) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = 0;
      const s = st.current;
      if (pendX.current !== null && s.n > 0) {
        const idx = nearestIndex(s.x, pendX.current);
        pendX.current = null;
        if (idx !== curRef.current) {
          curRef.current = idx;
          setCurState(idx);
        }
      }
      drawOv.current();
    });
  };
  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  const setCur = (i: number | null) => {
    curRef.current = i;
    setCurState(i);
  };

  const setWin = (a: number, b: number) => {
    const s = st.current;
    const full = s.xmax - s.xmin;
    const minSpan = Math.min(full, (full / Math.max(s.n - 1, 1)) * 3);
    if (b - a < minSpan) {
      const c = (a + b) / 2;
      a = c - minSpan / 2;
      b = c + minSpan / 2;
    }
    if (b - a >= full * 0.9999) {
      setWinState(null);
      return;
    }
    if (a < s.xmin) {
      b += s.xmin - a;
      a = s.xmin;
    }
    if (b > s.xmax) {
      a -= b - s.xmax;
      b = s.xmax;
    }
    setWinState([Math.max(a, s.xmin), Math.min(b, s.xmax)]);
  };
  const fit = () => setWinState(null);
  const zoomAround = (xc: number, f: number) => {
    const s = st.current;
    const span = s.v1 - s.v0;
    const frac = (xc - s.v0) / span;
    const ns = span * f;
    setWin(xc - frac * ns, xc - frac * ns + ns);
  };
  const zoomOut = () => zoomAround((st.current.v0 + st.current.v1) / 2, 2);

  // pixel <-> x
  const pxToX = (px: number, ov = false) => {
    const s = st.current;
    const f = clamp((px - PAD_L) / s.g.pw, 0, 1);
    return ov ? s.xmin + f * (s.xmax - s.xmin) : s.v0 + f * (s.v1 - s.v0);
  };
  const xToPx = (xv: number) => PAD_L + ((xv - st.current.v0) / (st.current.v1 - st.current.v0)) * st.current.g.pw;

  // ---- trace layer ----
  useEffect(() => {
    const cv = traceRef.current;
    if (!cv || W <= 0 || !hasData) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
    cv.style.width = `${W}px`;
    cv.style.height = `${H}px`;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    scales.current = drawTrace(ctx, {
      g, x, channels, layout, mask, runs, limits,
      sel: selection ?? null, v0, v1, xmin, xmax, ovRange, xLabel, el: cv,
    });
    queue();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [x, channels, layout, mask, runs, limits, selection?.[0], selection?.[1], W, H, g, v0, v1, xmin, xmax, ovRange, xLabel, theme, hasData]);

  // ---- overlay layer ----
  useLayoutEffect(() => {
    const cv = overRef.current;
    if (!cv || W <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
    cv.style.width = `${W}px`;
    cv.style.height = `${H}px`;
    queue();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [W, H, hasData]);

  useEffect(() => {
    queue();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cur, datum]);

  drawOv.current = () => {
    const cv = overRef.current;
    const sc = scales.current;
    const s = st.current;
    if (!cv || !sc || !s.hasData) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, s.g.W, s.g.H);
    const span = s.v1 - s.v0;
    const full = s.xmax - s.xmin;
    const gg = s.g;
    const line = (xv: number, color: string, dash: number[], alpha: number) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.globalAlpha = alpha;
      ctx.setLineDash(dash);
      ctx.beginPath();
      if (xv >= s.v0 && xv <= s.v1) {
        const X = Math.round(PAD_L + ((xv - s.v0) / span) * gg.pw) + 0.5;
        ctx.moveTo(X, HEAD);
        ctx.lineTo(X, gg.tilesBot);
      }
      const OX = Math.round(PAD_L + ((xv - s.xmin) / full) * gg.pw) + 0.5;
      ctx.moveTo(OX, gg.ovTop);
      ctx.lineTo(OX, gg.ovTop + OVH);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    };
    const di = datumRef.current;
    if (di !== null && di < s.n) line(s.x[di], sc.datum, [5, 4], 1);
    const ci = curRef.current;
    if (ci !== null && ci < s.n) {
      line(s.x[ci], sc.ink, [], 0.8);
      const xv = s.x[ci];
      if (xv >= s.v0 && xv <= s.v1) {
        const X = PAD_L + ((xv - s.v0) / span) * gg.pw;
        // value dots on each trace at the cursor
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = sc.bg;
        for (let k = 0; k < sc.colors.length; k++) {
          const v = channelsRef.current[k]?.data[ci];
          if (v === undefined || !Number.isFinite(v)) continue;
          const t = sc.tile[k];
          const Y = gg.tileTop[t] + gg.tileH - ((v - sc.y0[k]) / (sc.y1[k] - sc.y0[k])) * gg.tileH;
          if (Y < gg.tileTop[t] || Y > gg.tileTop[t] + gg.tileH) continue;
          ctx.fillStyle = sc.colors[k];
          ctx.beginPath();
          ctx.arc(X, Y, 3, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }
    }
    const d = dragRef.current;
    if (d && d.kind === "plot" && d.moved) {
      const a = Math.min(d.px0, d.px);
      const b = Math.max(d.px0, d.px);
      ctx.fillStyle = sc.accent;
      ctx.globalAlpha = d.shift ? 0.22 : 0.14;
      ctx.fillRect(a, HEAD, b - a, gg.tilesBot - HEAD);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = sc.accent;
      ctx.lineWidth = 1;
      ctx.strokeRect(a + 0.5, HEAD + 0.5, b - a, gg.tilesBot - HEAD - 1);
    }
  };
  const channelsRef = useRef(channels);
  channelsRef.current = channels;

  // ---- wheel (native, non-passive) ----
  useEffect(() => {
    const el = plotRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const s = st.current;
      if (!s.hasData) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const px = e.clientX - r.left;
      const span = s.v1 - s.v0;
      const horizontal = e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY);
      if (horizontal) {
        const dpx = e.deltaX !== 0 && Math.abs(e.deltaX) >= Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        const dv = (dpx / s.g.pw) * span;
        setWin(s.v0 + dv, s.v1 + dv);
      } else {
        const f = Math.exp(clamp(e.deltaY, -200, 200) * 0.0015);
        const xc = s.v0 + clamp((px - PAD_L) / s.g.pw, 0, 1) * span;
        zoomAround(xc, f);
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- pointer ----
  const local = (e: { clientX: number; clientY: number }) => {
    const r = plotRef.current!.getBoundingClientRect();
    return { px: e.clientX - r.left, py: e.clientY - r.top };
  };
  const panOverview = (leftPx: number) => {
    const s = st.current;
    const span = s.v1 - s.v0;
    const a = s.xmin + ((leftPx - PAD_L) / s.g.pw) * (s.xmax - s.xmin);
    setWin(a, a + span);
  };

  const onPointerDown = (e: RPointerEvent<HTMLDivElement>) => {
    const s = st.current;
    if (e.button !== 0 || !s.hasData) return;
    rootRef.current?.focus({ preventScroll: true });
    const { px, py } = local(e);
    if (py >= s.g.ovTop - 2) {
      const full = s.xmax - s.xmin;
      const wa = PAD_L + ((s.v0 - s.xmin) / full) * s.g.pw;
      const wb = PAD_L + ((s.v1 - s.xmin) / full) * s.g.pw;
      let off = px - wa;
      if (px < wa || px > wb) {
        off = (wb - wa) / 2;
        panOverview(px - off);
      }
      dragRef.current = { kind: "ov", off };
      e.currentTarget.setPointerCapture(e.pointerId);
    } else if (py >= HEAD && px >= PAD_L - 2) {
      dragRef.current = { kind: "plot", px0: px, px, shift: e.shiftKey, moved: false };
      e.currentTarget.setPointerCapture(e.pointerId);
    }
  };

  const onPointerMove = (e: RPointerEvent<HTMLDivElement>) => {
    const s = st.current;
    if (!s.hasData) return;
    const { px, py } = local(e);
    const d = dragRef.current;
    if (d?.kind === "ov") {
      panOverview(px - d.off);
      pendX.current = pxToX(px, true);
      queue();
      return;
    }
    if (d?.kind === "plot") {
      d.px = px;
      if (Math.abs(px - d.px0) >= 4) d.moved = true;
    }
    if (py >= HEAD) {
      pendX.current = pxToX(px, py >= s.g.ovTop - 2);
    }
    queue();
  };

  const onPointerUp = (e: RPointerEvent<HTMLDivElement>) => {
    const s = st.current;
    const d = dragRef.current;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (!d || d.kind !== "plot") {
      queue();
      return;
    }
    const { px } = local(e);
    if (d.moved) {
      const a = pxToX(Math.min(d.px0, px));
      const b = pxToX(Math.max(d.px0, px));
      if (b > a) {
        if (d.shift || e.shiftKey) onSelect?.([a, b]);
        else setWin(a, b);
      }
    } else {
      const idx = nearestIndex(s.x, pxToX(px));
      const di = datumRef.current;
      if (di !== null && Math.abs(xToPx(s.x[di]) - px) <= 4) setDatum(null);
      else setDatum(idx);
    }
    queue();
  };

  const onPointerCancel = () => {
    dragRef.current = null;
    queue();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const s = st.current;
    if (!s.hasData) return;
    const k = e.key;
    const step = e.shiftKey ? 10 : 1;
    const moveTo = (idx: number) => {
      idx = clamp(idx, 0, s.n - 1);
      setCur(idx);
      const xv = s.x[idx];
      if (xv < s.v0 || xv > s.v1) {
        const span = s.v1 - s.v0;
        setWin(xv - span / 2, xv + span / 2);
      }
    };
    const base = () => curRef.current ?? nearestIndex(s.x, (s.v0 + s.v1) / 2);
    if (k === "ArrowLeft") moveTo(base() - step);
    else if (k === "ArrowRight") moveTo(base() + step);
    else if (k === "Home") moveTo(lowerBound(s.x, s.v0));
    else if (k === "End") moveTo(Math.max(0, lowerBound(s.x, s.v1 + 1e-12) - 1));
    else if (k === "+" || k === "=") zoomAround(curRef.current !== null && s.x[curRef.current] >= s.v0 && s.x[curRef.current] <= s.v1 ? s.x[curRef.current] : (s.v0 + s.v1) / 2, 0.5);
    else if (k === "-" || k === "_") zoomAround(curRef.current !== null && s.x[curRef.current] >= s.v0 && s.x[curRef.current] <= s.v1 ? s.x[curRef.current] : (s.v0 + s.v1) / 2, 2);
    else if (k === "Escape") {
      if (datumRef.current !== null) setDatum(null);
      else if (selection) onSelect?.(null);
    } else return;
    e.preventDefault();
  };

  // ---- readout ----
  const ci = cur !== null && cur < n ? cur : null;
  const di = datum !== null && datum < n ? datum : null;
  const at = (arr: ArrayLike<number> | undefined, i: number | null) => (arr && i !== null ? arr[i] : null);
  const tc = at(time, ci);
  const td = at(time, di);
  const sc = at(sample, ci) ?? ci;
  const sd = at(sample, di) ?? di;

  const block = (ch: TraceChannel, style?: React.CSSProperties) => {
    const vc = ci !== null ? ch.data[ci] : null;
    const vd = di !== null ? ch.data[di] : null;
    const dv = vc !== null && vd !== null ? vc - vd : null;
    return (
      <div key={ch.id} className="tl-tp-lblock" style={style}>
        <i className="tl-tp-lbar" style={{ background: sw(ch.color) }} />
        <div className="tl-tp-lname">
          <span className="nx-cut" title={ch.label}>{ch.label}</span>
          {ch.unit && <span className="tl-tp-unit">{ch.unit}</span>}
        </div>
        <div className="tl-tp-vals nx-num">
          <span className="tl-tp-v">{fmt(vc)}</span>
          <span className="tl-tp-v tl-tp-vd">{di === null ? "—" : fmt(vd)}</span>
          <span className="tl-tp-v tl-tp-vdelta">{di === null ? "—" : fmtDelta(dv)}</span>
        </div>
      </div>
    );
  };

  return (
    <div ref={rootRef} className="tl-tp" tabIndex={0} onKeyDown={onKeyDown} aria-label="Time plot">
      <div className="tl-tp-bar">
        <Tb icon={IconArrowsHorizontal} label="Fit" onClick={fit} />
        <Tb icon={IconZoomOut} label="Zoom out" onClick={zoomOut} />
        {datum !== null && <Tb icon={IconX} label="Clear datum" onClick={() => setDatum(null)} />}
        <span className="tl-tp-hint">Drag to zoom · Shift-drag to select · Click to set datum</span>
      </div>
      <div className="tl-tp-body" style={{ height: H }}>
        {hasData && (
          <div className={cx("tl-tp-legend", layout === "overlay" && "tl-tp-overlay")} title={xLabel}>
            <div className="tl-tp-lhead nx-num" style={{ height: HEAD }}>
              <div className="tl-tp-cap">
                <span>Cursor</span>
                <span>Datum</span>
                <span>Δ</span>
              </div>
              <div className="tl-tp-vals" title="Run time">
                <span className="tl-tp-v">{time ? fmtTime(tc) : "no time"}</span>
                <span className="tl-tp-v tl-tp-vd">{fmtTime(td)}</span>
                <span className="tl-tp-v tl-tp-vdelta">{tc !== null && td !== null ? fmtDTime(tc - td) : "—"}</span>
              </div>
              <div className="tl-tp-vals" title="Sample number (row in the file)">
                <span className="tl-tp-v">{fmtSample(sc)}</span>
                <span className="tl-tp-v tl-tp-vd">{fmtSample(sd)}</span>
                <span className="tl-tp-v tl-tp-vdelta">{sc !== null && sd !== null ? fmtDSample(sc - sd) : "—"}</span>
              </div>
            </div>
            {layout === "stacked" ? (
              channels.map((ch, i) => block(ch, { position: "absolute", left: 0, right: 0, top: g.tileTop[i], height: g.tileH }))
            ) : (
              <div className="tl-tp-llist nx-scroll" style={{ top: HEAD }}>
                {channels.map((ch) => block(ch))}
              </div>
            )}
          </div>
        )}
        <div
          ref={plotRef}
          className="tl-tp-plot"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          onDoubleClick={fit}
          onContextMenu={(e) => {
            e.preventDefault();
            if (!st.current.hasData) return;
            zoomAround(pxToX(local(e).px), 2);
          }}
        >
          {hasData ? (
            <>
              <canvas ref={traceRef} className="tl-tp-cv" role="img" aria-label="Time plot" />
              <canvas ref={overRef} className="tl-tp-cv" />
            </>
          ) : (
            <div className="tl-tp-empty">Select channels to plot</div>
          )}
        </div>
      </div>
    </div>
  );
}
