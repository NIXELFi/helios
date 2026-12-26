// Canvas histogram over user-defined bins: a bar per bin (height = sample count),
// click / Ctrl-click / Shift-click / drag to select bins, drag a shared bin edge to move it.

import { useEffect, useMemo, useRef, useState } from "react";
import type { BinStat } from "@helios/tire-core";
import { fmt } from "../lib/format";
import { chartInk, resolveColor, useChartTheme } from "./theme";
import { niceTicks, tickLabel, useSize } from "./useSize";

interface Props {
  /** Per-bin stats, in display units, bins sorted and non-overlapping. */
  stats: BinStat[];
  selected: Set<number>;
  onSelect: (next: Set<number>) => void;
  /** Drag of the edge shared by bins `index − 1` and `index` (display units, already clamped between the neighbours). */
  onEdge?: (index: number, value: number) => void;
  logY: boolean;
  unit: string;
  xLabel: string;
  height?: number;
}

const PAD = { l: 48, r: 12, t: 8, b: 30 };
const EDGE_PX = 4;

const same = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

function range(a: number, b: number): number[] {
  const out: number[] = [];
  for (let i = Math.min(a, b); i <= Math.max(a, b); i++) out.push(i);
  return out;
}

export function Histogram({ stats, selected, onSelect, onEdge, logY, unit, xLabel, height = 220 }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const { w } = useSize(wrap);
  const theme = useChartTheme();
  const [hover, setHover] = useState<{ bin: number; x: number; y: number } | null>(null);
  const [edgeHot, setEdgeHot] = useState(false);

  const dom = useMemo(() => {
    if (!stats.length) return null;
    let x0 = Infinity;
    let x1 = -Infinity;
    let cmax = 0;
    for (const s of stats) {
      if (s.lo < x0) x0 = s.lo;
      if (s.hi > x1) x1 = s.hi;
      if (s.count > cmax) cmax = s.count;
    }
    if (!(x1 > x0)) x1 = x0 + 1;
    const ymax = logY ? Math.max(1, Math.ceil(Math.log10(Math.max(1, cmax)) - 1e-9)) : Math.max(1, cmax);
    return { x0, x1, cmax, ymax };
  }, [stats, logY]);

  const pw = Math.max(1, w - PAD.l - PAD.r);
  const ph = height - PAD.t - PAD.b;
  const sx = (v: number) => (dom ? PAD.l + ((v - dom.x0) / (dom.x1 - dom.x0)) * pw : PAD.l);
  const sy = (c: number) => {
    if (!dom) return PAD.t + ph;
    const f = logY ? (c < 1 ? 0 : Math.log10(c) / dom.ymax) : c / dom.ymax;
    return PAD.t + (1 - Math.min(1, f)) * ph;
  };

  useEffect(() => {
    const cv = canvas.current;
    if (!cv || w <= 0) return;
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
    ctx.font = ink.font;
    if (!dom) {
      ctx.fillStyle = ink.ink2;
      ctx.fillText("No bins", w / 2 - 20, height / 2);
      return;
    }
    // y grid
    ctx.lineWidth = 1;
    ctx.strokeStyle = ink.line;
    ctx.fillStyle = ink.ink2;
    const yTicks = logY ? Array.from({ length: dom.ymax + 1 }, (_, k) => Math.pow(10, k)) : niceTicks(0, dom.ymax, Math.max(2, Math.floor(ph / 40)));
    for (const t of yTicks) {
      const Y = Math.round(sy(t)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(PAD.l, Y);
      ctx.lineTo(PAD.l + pw, Y);
      ctx.stroke();
      const s = tickLabel(t);
      ctx.fillText(s, PAD.l - 6 - ctx.measureText(s).width, Y + 3);
    }
    // x ticks
    for (const t of niceTicks(dom.x0, dom.x1, Math.max(3, Math.floor(pw / 80)))) {
      const X = Math.round(sx(t)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(X, PAD.t + ph);
      ctx.lineTo(X, PAD.t + ph + 3);
      ctx.stroke();
      const s = tickLabel(t);
      ctx.fillText(s, X - ctx.measureText(s).width / 2, PAD.t + ph + 15);
    }
    ctx.fillStyle = ink.ink2;
    const lab = unit ? `${xLabel} (${unit})` : xLabel;
    ctx.fillText(lab, PAD.l + pw - ctx.measureText(lab).width, height - 4);
    // bars
    const neutral = resolveColor("--nx-glyph", cv);
    const accent = resolveColor("--nx-accent", cv);
    stats.forEach((s, i) => {
      if (s.count <= 0) return;
      const x0 = sx(s.lo);
      const x1 = sx(s.hi);
      const y = sy(s.count);
      const on = selected.has(i);
      ctx.fillStyle = on ? accent : neutral;
      ctx.globalAlpha = on ? 0.9 : hover?.bin === i ? 0.7 : 0.5;
      ctx.fillRect(x0 + 0.5, y, Math.max(1, x1 - x0 - 1), PAD.t + ph - y);
    });
    ctx.globalAlpha = 1;
    // bin outlines (cells), so empty / selected bins stay visible
    ctx.strokeStyle = ink.line2;
    stats.forEach((s, i) => {
      const x0 = sx(s.lo);
      const x1 = sx(s.hi);
      if (selected.has(i)) {
        ctx.strokeStyle = accent;
        ctx.strokeRect(x0 + 0.5, PAD.t + 0.5, Math.max(1, x1 - x0 - 1), ph - 1);
        ctx.strokeStyle = ink.line2;
      } else if (hover?.bin === i) ctx.strokeRect(x0 + 0.5, PAD.t + 0.5, Math.max(1, x1 - x0 - 1), ph - 1);
    });
    // baseline
    ctx.strokeStyle = ink.line2;
    ctx.beginPath();
    ctx.moveTo(PAD.l, PAD.t + ph + 0.5);
    ctx.lineTo(PAD.l + pw, PAD.t + ph + 0.5);
    ctx.stroke();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stats, selected, hover?.bin, w, height, logY, unit, xLabel, theme, dom]);

  // Latest values for the pointer handlers (they outlive renders during a drag).
  const live = useRef({ stats, selected, onSelect, onEdge, dom, pw });
  live.current = { stats, selected, onSelect, onEdge, dom, pw };
  const drag = useRef<
    | { type: "edge"; k: number }
    | { type: "sel"; anchor: number; mode: "replace" | "add" | "range"; base: Set<number>; from: number }
    | null
  >(null);
  const lastAnchor = useRef<number | null>(null);

  const xToValue = (px: number) => {
    const d = live.current.dom;
    return d ? d.x0 + ((px - PAD.l) / live.current.pw) * (d.x1 - d.x0) : 0;
  };
  const binAt = (px: number): number => {
    const { stats: st } = live.current;
    const v = xToValue(px);
    for (let i = 0; i < st.length; i++) if (v >= st[i].lo && (v < st[i].hi || (i === st.length - 1 && v <= st[i].hi))) return i;
    return -1;
  };
  /** Nearest bin by x, for a drag that leaves the bars. */
  const binNear = (px: number): number => {
    const { stats: st } = live.current;
    const i = binAt(px);
    if (i >= 0) return i;
    const v = xToValue(px);
    let best = 0;
    let bd = Infinity;
    st.forEach((s, k) => {
      const d = v < s.lo ? s.lo - v : v > s.hi ? v - s.hi : 0;
      if (d < bd) {
        bd = d;
        best = k;
      }
    });
    return best;
  };
  /** Index k of the shared edge (between k−1 and k) within EDGE_PX of px, or −1. */
  const edgeAt = (px: number): number => {
    const { stats: st, dom: d, pw: width } = live.current;
    if (!d || !live.current.onEdge) return -1;
    const k2x = (v: number) => PAD.l + ((v - d.x0) / (d.x1 - d.x0)) * width;
    for (let k = 1; k < st.length; k++) if (same(st[k - 1].hi, st[k].lo) && Math.abs(k2x(st[k].lo) - px) <= EDGE_PX) return k;
    return -1;
  };

  const local = (e: React.PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const { x } = local(e);
    const { selected: sel, onSelect: pick } = live.current;
    const k = edgeAt(x);
    if (k >= 0) {
      drag.current = { type: "edge", k };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    const b = binAt(x);
    if (b < 0) {
      if (!(e.ctrlKey || e.metaKey || e.shiftKey)) pick(new Set());
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    if (e.shiftKey && lastAnchor.current !== null) {
      const from = lastAnchor.current;
      drag.current = { type: "sel", anchor: b, mode: "range", base: new Set(), from };
      pick(new Set(range(from, b)));
    } else if (e.ctrlKey || e.metaKey) {
      const next = new Set(sel);
      if (next.has(b)) next.delete(b);
      else next.add(b);
      drag.current = { type: "sel", anchor: b, mode: "add", base: new Set(sel), from: b };
      lastAnchor.current = b;
      pick(next);
    } else {
      drag.current = { type: "sel", anchor: b, mode: "replace", base: new Set(), from: b };
      lastAnchor.current = b;
      pick(new Set([b]));
    }
  };

  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const { x, y } = local(e);
    const d = drag.current;
    if (d?.type === "edge") {
      const { stats: st, onEdge: edge } = live.current;
      const v = xToValue(x);
      const lo = st[d.k - 1].lo;
      const hi = st[d.k].hi;
      const eps = (hi - lo) * 1e-3;
      edge?.(d.k, Math.min(hi - eps, Math.max(lo + eps, v)));
      return;
    }
    if (d?.type === "sel") {
      const c = binNear(x);
      if (d.mode === "range") live.current.onSelect(new Set(range(d.from, c)));
      else if (d.mode === "add") live.current.onSelect(new Set([...d.base, ...range(d.anchor, c)]));
      else live.current.onSelect(new Set(range(d.anchor, c)));
      return;
    }
    setEdgeHot(edgeAt(x) >= 0);
    const b = binAt(x);
    setHover(b >= 0 ? { bin: b, x, y } : null);
  };

  const onUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (drag.current && e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    drag.current = null;
  };

  const hs = hover ? stats[hover.bin] : null;
  return (
    <div className="tl-chart">
      <div
        ref={wrap}
        style={{ position: "relative", width: "100%", height, touchAction: "none", cursor: edgeHot ? "col-resize" : "default", userSelect: "none" }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onPointerLeave={() => {
          if (!drag.current) {
            setHover(null);
            setEdgeHot(false);
          }
        }}
      >
        <canvas ref={canvas} style={{ position: "absolute", inset: 0 }} role="img" aria-label="Histogram" />
        {hs && hover && !drag.current && (
          <div className="tl-readout nx-num tl-histtip" style={{ left: Math.min(hover.x + 12, Math.max(0, w - 190)), top: Math.max(4, hover.y - 8) }}>
            <div>
              {fmt(hs.lo, 4)} … {fmt(hs.hi, 4)} {unit}
            </div>
            <div>
              {hs.count.toLocaleString()} samples · {(hs.frac * 100).toFixed(1)}%
            </div>
            {hs.count > 0 && (
              <div>
                mean {fmt(hs.mean, 4)} · σ {fmt(hs.std, 3)}
              </div>
            )}
            {hs.time !== null && (
              <div>
                {fmt(hs.time, 4)} s · {hs.visits} visit{hs.visits === 1 ? "" : "s"}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
