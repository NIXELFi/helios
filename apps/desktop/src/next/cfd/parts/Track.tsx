/* A course as a ribbon, colored by what happened at each metre. Used by CFD laps and by Sim. */
import { useMemo, useRef, type PointerEvent } from "react";
import { tokens, useCanvas } from "../../kit";

export type XY = readonly [number, number];
export interface Colored { frac: number; color: string; width?: number }

export function cumulative(line: readonly XY[], closed: boolean): number[] {
  const out = [0];
  for (let i = 1; i < line.length; i++) out.push(out[i - 1]! + Math.hypot(line[i]![0] - line[i - 1]![0], line[i]![1] - line[i - 1]![1]));
  if (closed && line.length) out.push(out[out.length - 1]! + Math.hypot(line[0]![0] - line[line.length - 1]![0], line[0]![1] - line[line.length - 1]![1]));
  const total = out[out.length - 1] || 1;
  return out.map((v) => v / total);
}
export function pointAt(line: readonly XY[], cum: readonly number[], f: number): XY {
  const n = line.length;
  if (!n) return [0, 0];
  const t = Math.max(0, Math.min(1, f));
  let lo = 0;
  let hi = cum.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m]! <= t) lo = m; else hi = m; }
  const a = line[lo % n]!;
  const b = line[hi % n]!;
  const u = (t - cum[lo]!) / (cum[hi]! - cum[lo]! || 1);
  return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
}
/** Longest side lies along the window. North up is not a thing for a course map. */
export function fit(line: readonly XY[], W: number, H: number, pad: { l: number; r: number; t: number; b: number }): (p: XY) => [number, number] {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of line) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const w = W - pad.l - pad.r;
  const h = H - pad.t - pad.b;
  const turn = (y1 - y0 > x1 - x0) === w > h;
  const X = turn ? y1 - y0 : x1 - x0;
  const Y = turn ? x1 - x0 : y1 - y0;
  const k = Math.min(w / (X || 1), h / (Y || 1));
  const ox = pad.l + (w - X * k) / 2;
  const oy = pad.t + (h - Y * k) / 2;
  return ([x, y]) => (turn ? [ox + (y - y0) * k, oy + (x - x0) * k] : [ox + (x - x0) * k, oy + (y1 - y) * k]);
}

export function TrackRibbon({ line, closed, colors, at, others, onAt, pad, label, start = true, marks, width = 5 }: {
  line: readonly XY[];
  closed: boolean;
  /** Ascending. Empty draws a plain ribbon. */
  colors: readonly Colored[];
  /** Where the cursor is, 0 to 1. */
  at?: number | null;
  others?: readonly { frac: number; color: string }[];
  onAt?: (f: number) => void;
  pad?: { l: number; r: number; t: number; b: number };
  label: string;
  start?: boolean;
  /** Sector lines, 0 to 1. */
  marks?: readonly number[];
  width?: number;
}) {
  const cum = useMemo(() => cumulative(line, closed), [line, closed]);
  const P = pad ?? { l: 40, r: 40, t: 28, b: 28 };
  const place = useRef<((p: XY) => [number, number]) | null>(null);
  const { ref } = useCanvas((g, W, H) => {
    if (line.length < 2) return;
    const t = tokens(g.canvas, ["content", "ink", "ink2", "glyph", "line2"]);
    const to = fit(line, W, H, P);
    place.current = to;
    const pts = line.map(to);
    const path = (dy = 0) => { g.beginPath(); pts.forEach((p, i) => g[i ? "lineTo" : "moveTo"](p[0], p[1] + dy)); if (closed) g.closePath(); };
    g.lineJoin = "round";
    g.lineCap = "round";
    path(3);
    g.strokeStyle = "rgba(30,20,12,.16)";
    g.lineWidth = width + 9;
    g.stroke();
    path();
    g.strokeStyle = t.line2;
    g.lineWidth = width + 9;
    g.stroke();
    g.strokeStyle = t.content;
    g.lineWidth = width + 7;
    g.stroke();
    if (!colors.length) {
      path();
      g.strokeStyle = t.glyph;
      g.lineWidth = width;
      g.stroke();
    } else {
      // Runs of one color are one stroke, with the points of the line between them.
      const n = closed ? line.length + 1 : line.length;
      for (let i = 0; i < colors.length; ) {
        let j = i;
        while (j + 1 < colors.length && colors[j + 1]!.color === colors[i]!.color && (colors[j + 1]!.width ?? width) === (colors[i]!.width ?? width)) j++;
        const f0 = colors[i]!.frac;
        const f1 = j + 1 < colors.length ? colors[j + 1]!.frac : 1;
        g.beginPath();
        const a = to(pointAt(line, cum, f0));
        g.moveTo(a[0], a[1]);
        for (let k = 0; k < n; k++) if (cum[k]! > f0 && cum[k]! < f1) { const q = pts[k % pts.length]!; g.lineTo(q[0], q[1]); }
        const b = to(pointAt(line, cum, f1));
        g.lineTo(b[0], b[1]);
        g.strokeStyle = colors[i]!.color;
        g.lineWidth = colors[i]!.width ?? width;
        g.lineCap = "butt";
        g.stroke();
        i = j + 1;
      }
    }
    const tick = (f: number, len: number, w: number, color: string) => {
      const p = to(pointAt(line, cum, f));
      const q = to(pointAt(line, cum, f + 0.002 > 1 ? f - 0.002 : f + 0.002));
      const dx = q[0] - p[0];
      const dy = q[1] - p[1];
      const m = Math.hypot(dx, dy) || 1;
      g.beginPath();
      g.moveTo(p[0] - (dy / m) * len, p[1] + (dx / m) * len);
      g.lineTo(p[0] + (dy / m) * len, p[1] - (dx / m) * len);
      g.strokeStyle = color;
      g.lineWidth = w;
      g.lineCap = "butt";
      g.stroke();
    };
    for (const m of marks ?? []) tick(m, 10, 1.4, t.ink2);
    if (start) tick(0.0005, 13, 2.5, t.ink);
    const dot = (f: number, color: string, r: number) => { const p = to(pointAt(line, cum, f)); g.beginPath(); g.arc(p[0], p[1], r, 0, 7); g.fillStyle = color; g.fill(); g.strokeStyle = t.content; g.lineWidth = 2; g.stroke(); };
    for (const o of others ?? []) dot(o.frac, o.color, 6);
    if (at !== null && at !== undefined) dot(at, t.ink, 7.5);
  }, [line, closed, colors, at, others, P.l, P.r, P.t, P.b, marks, width]);
  const pick = (e: PointerEvent<HTMLElement>) => {
    if (!onAt || !place.current) return;
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left;
    const py = e.clientY - r.top;
    let best = 0;
    let bd = Infinity;
    for (let i = 0; i <= 400; i++) { const q = place.current(pointAt(line, cum, i / 400)); const d = (q[0] - px) ** 2 + (q[1] - py) ** 2; if (d < bd) { bd = d; best = i / 400; } }
    if (bd < 40 * 40) onAt(best);
  };
  return (
    <div className="nx-cf-track" onPointerDown={(e) => { if (e.button === 0) { e.currentTarget.setPointerCapture(e.pointerId); pick(e); } }} onPointerMove={(e) => e.buttons === 1 && pick(e)}>
      <canvas ref={ref} className="nx-cf-fill" role="img" aria-label={label} />
    </div>
  );
}
