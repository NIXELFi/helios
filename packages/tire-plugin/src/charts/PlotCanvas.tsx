// Interactive chart: draws a ChartSpec on a canvas with drag-to-zoom,
// shift/middle-drag pan, Ctrl+wheel zoom, double-click reset and a hover readout.

import { IconZoomReset } from "@tabler/icons-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Tb } from "../nx/kit";
import { chartBounds, drawChart, toData, toPx, type ChartLayout } from "./chartDraw";
import { DEFAULT_CAMERA, type ChartSpec, type ChartView, type MeshCamera } from "./plotSpec";
import { chartInk, resolveColor, useChartTheme } from "./theme";
import { tickLabel, useSize } from "./useSize";

export interface PlotCanvasProps {
  spec: ChartSpec;
  height: number;
  /** Controlled zoom: null/undefined = auto bounds. */
  view?: ChartView | null;
  onViewChange?: (v: ChartView | null) => void;
  /** Extra buttons drawn in the chart's hover toolbar (top-right), e.g. Copy / PNG. */
  tools?: ReactNode;
  /** Mesh plots: controlled camera (null/undefined = the spec's saved camera). */
  camera?: MeshCamera | null;
  /** Called when a rotate drag is released, or on reset / zoom. */
  onCameraChange?: (c: MeshCamera) => void;
  className?: string;
}

interface Hover {
  px: number;
  py: number;
  x: number;
  y: number;
  hit: { label: string; x: number; y: number; X: number; Y: number } | null;
}

type Drag =
  | { kind: "zoom"; x0: number; y0: number; x1: number; y1: number }
  | { kind: "pan"; sx: number; sy: number; start: ChartView };

const MIN_DRAG = 6;
const HIT_PX = 8;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const sameCam = (a: MeshCamera, b: MeshCamera) => a.az === b.az && a.el === b.el && (a.zoom ?? 1) === (b.zoom ?? 1);

export function PlotCanvas({ spec, height, view, onViewChange, tools, camera, onCameraChange, className }: PlotCanvasProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const layoutRef = useRef<ChartLayout | null>(null);
  const { w } = useSize(wrap);
  const theme = useChartTheme();
  const [local, setLocal] = useState<ChartView | null>(null);
  const [hover, setHover] = useState<Hover | null>(null);
  const [band, setBand] = useState<{ l: number; t: number; w: number; h: number } | null>(null);
  const drag = useRef<Drag | null>(null);

  // mesh: the camera being dragged lives here until release
  const mesh = !!spec.mesh;
  const savedCam = camera ?? spec.mesh?.camera ?? DEFAULT_CAMERA;
  const [liveCam, setLiveCam] = useState<MeshCamera | null>(null);
  const camNow = liveCam ?? savedCam;
  const camRef = useRef(camNow);
  camRef.current = camNow;
  const camDrag = useRef<{ x: number; y: number; start: MeshCamera } | null>(null);
  const raf = useRef(0);
  const zoomTimer = useRef(0);
  const onCam = useRef(onCameraChange);
  onCam.current = onCameraChange;
  // a new saved camera (reset elsewhere, another plot) replaces the live one
  useEffect(() => setLiveCam(null), [savedCam.az, savedCam.el, savedCam.zoom]);
  const commitCam = useCallback((c: MeshCamera) => {
    onCam.current?.(c);
  }, []);

  const controlled = onViewChange !== undefined;
  const zoom = controlled ? view ?? null : local ?? view ?? null;
  const auto = useMemo(() => chartBounds(spec), [spec]);
  const cur = zoom ?? auto;

  const setView = useCallback(
    (v: ChartView | null) => {
      if (onViewChange) onViewChange(v);
      else setLocal(v);
    },
    [onViewChange],
  );

  // latest values for the native wheel listener
  const live = useRef({ cur, setView });
  live.current = { cur, setView };
  const meshOn = useRef(mesh);
  meshOn.current = mesh;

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
    layoutRef.current = drawChart(ctx, w, height, spec, zoom, chartInk(cv), (c) => resolveColor(c, cv), { background: false, camera: mesh ? camNow : undefined });
  }, [spec, zoom, w, height, theme, mesh, camNow]);

  // Ctrl/⌘ + wheel zooms about the cursor; a plain wheel scrolls the page.
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (meshOn.current) {
        e.preventDefault();
        const c = camRef.current;
        const next = { ...c, zoom: clamp((c.zoom ?? 1) * Math.pow(1.15, -clamp(e.deltaY / 100, -3, 3)), 0.4, 4) };
        camRef.current = next;
        setLiveCam(next);
        window.clearTimeout(zoomTimer.current);
        zoomTimer.current = window.setTimeout(() => {
          commitCam(camRef.current);
          setLiveCam(null);
        }, 250);
        return;
      }
      const lay = layoutRef.current;
      const { cur: v, setView: set } = live.current;
      if (!lay || !v) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const p = lay.plot;
      const px = clamp(e.clientX - r.left, p.l, p.l + p.w);
      const py = clamp(e.clientY - r.top, p.t, p.t + p.h);
      const c = toData(lay, v, px, py);
      if (!c) return;
      const f = Math.pow(1.15, clamp(e.deltaY / 100, -3, 3));
      set({ x0: c.x - (c.x - v.x0) * f, x1: c.x + (v.x1 - c.x) * f, y0: c.y - (c.y - v.y0) * f, y1: c.y + (v.y1 - c.y) * f });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [commitCam]);

  const rel = (e: { clientX: number; clientY: number }) => {
    const r = wrap.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const inPlot = (x: number, y: number) => {
    const p = layoutRef.current?.plot;
    return !!p && x >= p.l && x <= p.l + p.w && y >= p.t && y <= p.t + p.h;
  };

  const findHit = (lay: ChartLayout, v: ChartView, px: number, py: number): Hover["hit"] => {
    let total = 0;
    for (const s of spec.series) total += Math.min(s.x.length, s.y.length);
    const k = Math.max(1, Math.ceil(total / 20000));
    let best: Hover["hit"] = null;
    let bd = HIT_PX * HIT_PX;
    for (const s of spec.series) {
      const n = Math.min(s.x.length, s.y.length);
      for (let i = 0; i < n; i += k) {
        const x = s.x[i];
        const y = s.y[i];
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        const { X, Y } = toPx(lay, v, x, y);
        const d = (X - px) ** 2 + (Y - py) ** 2;
        if (d < bd) {
          bd = d;
          best = { label: s.legend ?? s.label, x, y, X, Y };
        }
      }
    }
    return best;
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (mesh) {
      const { x, y } = rel(e);
      camDrag.current = { x, y, start: camRef.current };
      wrap.current!.style.cursor = "grabbing";
      wrap.current!.setPointerCapture(e.pointerId);
      return;
    }
    const lay = layoutRef.current;
    if (!lay || !cur) return;
    const { x, y } = rel(e);
    if (!inPlot(x, y)) return;
    if (e.button === 1 || (e.button === 0 && e.shiftKey)) {
      e.preventDefault();
      drag.current = { kind: "pan", sx: x, sy: y, start: cur };
      wrap.current!.style.cursor = "grabbing";
    } else if (e.button === 0) {
      drag.current = { kind: "zoom", x0: x, y0: y, x1: x, y1: y };
    } else return;
    wrap.current!.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (mesh) {
      const d = camDrag.current;
      if (!d) return;
      const { x, y } = rel(e);
      camRef.current = { ...d.start, az: d.start.az + (x - d.x) * 0.5, el: clamp(d.start.el + (y - d.y) * 0.4, 5, 89) };
      cancelAnimationFrame(raf.current);
      raf.current = requestAnimationFrame(() => setLiveCam(camRef.current));
      return;
    }
    const lay = layoutRef.current;
    if (!lay || !cur) return;
    const { x, y } = rel(e);
    const p = lay.plot;
    const d = drag.current;
    if (d?.kind === "zoom") {
      d.x1 = clamp(x, p.l, p.l + p.w);
      d.y1 = clamp(y, p.t, p.t + p.h);
      setBand({ l: Math.min(d.x0, d.x1), t: Math.min(d.y0, d.y1), w: Math.abs(d.x1 - d.x0), h: Math.abs(d.y1 - d.y0) });
      setHover(null);
      return;
    }
    if (d?.kind === "pan") {
      const rx = ((x - d.sx) / p.w) * (d.start.x1 - d.start.x0);
      const ry = ((y - d.sy) / p.h) * (d.start.y1 - d.start.y0);
      setView({ x0: d.start.x0 - rx, x1: d.start.x1 - rx, y0: d.start.y0 + ry, y1: d.start.y1 + ry });
      return;
    }
    wrap.current!.style.cursor = inPlot(x, y) ? "crosshair" : "default";
    const c = toData(lay, cur, x, y);
    if (!c) {
      setHover(null);
      return;
    }
    setHover({ px: x, py: y, x: c.x, y: c.y, hit: findHit(lay, cur, x, y) });
  };

  const endDrag = (e: React.PointerEvent<HTMLDivElement>, apply: boolean) => {
    if (mesh) {
      const d = camDrag.current;
      camDrag.current = null;
      if (wrap.current?.hasPointerCapture(e.pointerId)) wrap.current.releasePointerCapture(e.pointerId);
      wrap.current!.style.cursor = "grab";
      cancelAnimationFrame(raf.current);
      if (!d) return;
      const c = camRef.current;
      if (apply && (c.az !== d.start.az || c.el !== d.start.el)) {
        setLiveCam(c);
        commitCam(c);
      } else {
        camRef.current = d.start;
        setLiveCam(null);
      }
      return;
    }
    const d = drag.current;
    drag.current = null;
    setBand(null);
    if (wrap.current?.hasPointerCapture(e.pointerId)) wrap.current.releasePointerCapture(e.pointerId);
    const lay = layoutRef.current;
    if (!d || !lay) return;
    if (d.kind === "pan") {
      wrap.current!.style.cursor = "crosshair";
      return;
    }
    if (!apply || !cur) return;
    const bw = Math.abs(d.x1 - d.x0);
    const bh = Math.abs(d.y1 - d.y0);
    const zx = bw >= MIN_DRAG;
    const zy = bh >= MIN_DRAG;
    if (!zx && !zy) return;
    const a = toData(lay, cur, Math.min(d.x0, d.x1), Math.max(d.y0, d.y1));
    const b = toData(lay, cur, Math.max(d.x0, d.x1), Math.min(d.y0, d.y1));
    if (!a || !b) return;
    setView({ x0: zx ? a.x : cur.x0, x1: zx ? b.x : cur.x1, y0: zy ? a.y : cur.y0, y1: zy ? b.y : cur.y1 });
  };

  const resetCam = () => {
    window.clearTimeout(zoomTimer.current);
    camRef.current = DEFAULT_CAMERA;
    setLiveCam({ ...DEFAULT_CAMERA });
    commitCam({ ...DEFAULT_CAMERA });
  };
  const lay = layoutRef.current;
  return (
    <div className={["tl-chart", "tl-pc", className].filter(Boolean).join(" ")}>
      <div
        ref={wrap}
        style={{ position: "relative", width: "100%", height, touchAction: "none", cursor: mesh ? "grab" : undefined }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => endDrag(e, true)}
        onPointerCancel={(e) => endDrag(e, false)}
        onPointerLeave={() => !drag.current && setHover(null)}
        onMouseDown={(e) => e.button === 1 && e.preventDefault()}
        onDoubleClick={(e) => {
          if (mesh) {
            resetCam();
            return;
          }
          const { x, y } = rel(e);
          if (inPlot(x, y)) setView(null);
        }}
      >
        <canvas ref={canvas} style={{ position: "absolute", inset: 0 }} role="img" aria-label={spec.title?.trim() || "chart"} />
        {band && <div className="tl-pc-band" style={{ left: band.l, top: band.t, width: band.w, height: band.h }} />}
        {!mesh && hover && lay && (
          <>
            <div className="tl-readout nx-num" style={{ left: lay.plot.l + 6, top: lay.plot.t + 6 }}>
              {hover.hit ? `${hover.hit.label}: ${tickLabel(hover.hit.x)}, ${tickLabel(hover.hit.y)}` : `${tickLabel(hover.x)}, ${tickLabel(hover.y)}`}
            </div>
            {hover.hit && <div className="tl-pc-ring" style={{ left: hover.hit.X, top: hover.hit.Y }} />}
          </>
        )}
        <div className="tl-pc-tools" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
          <Tb
            icon={IconZoomReset}
            label={mesh ? "Reset view (drag to rotate · Ctrl+scroll to zoom · double-click to reset)" : "Reset zoom (drag to zoom · Shift+drag to pan · Ctrl+scroll · double-click to reset)"}
            disabled={mesh ? sameCam(camNow, DEFAULT_CAMERA) : !zoom}
            onClick={() => (mesh ? resetCam() : setView(null))}
          />
          {tools}
        </div>
      </div>
    </div>
  );
}
