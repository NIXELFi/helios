/* Traces stacked on one axis: value, plot, scale. One cursor through all of them. */
import { memo, useCallback, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { cx, useSize } from "../../kit";
import { peak, valueAt, type Pt } from "../model/runs";
import { niceTicks } from "./draw";

export interface Extra { id: string; label: string; hue: string; pts: readonly Pt[]; dots?: boolean; dash?: boolean }
export interface Trace {
  id: string;
  label: string;
  unit: string;
  digits: number;
  /** A token without `nx-`, such as `tr-rpm`. */
  hue: string;
  pts: readonly Pt[];
  ref?: readonly Pt[] | null;
  extra?: readonly Extra[];
  /** Smaller is better; null when neither is. */
  less?: boolean | null;
  weight?: number;
  /** Draw the area to zero, for a gap. */
  zero?: boolean;
  /** A line alone: steps filled to zero read as a fault in the drawing. */
  bare?: boolean;
  /** Shown when nothing is under the cursor. */
  rest?: "peak" | "last" | "none";
  step?: boolean;
  /** Replaces the number. */
  say?: (x: number | null) => ReactNode;
  under?: (x: number | null) => ReactNode;
  dots?: boolean;
  /** Where pts are so few they are points, not a line. */
  ends?: readonly [string, string];
}

const RAIL = 148;
const AXIS = 46;
const RULE = 30;

export function num(v: number, d: number): string {
  const [whole, part] = (Object.is(v, -0) ? 0 : v).toFixed(d).split(".");
  const w = whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return (Number(v.toFixed(d)) === 0 ? w.replace("-", "") : w) + (part ? `.${part}` : "");
}
export function signed(v: number, d: number): string {
  const s = num(Math.abs(v), d);
  return Number(Math.abs(v).toFixed(d)) === 0 ? s : (v > 0 ? "+" : "-") + s;
}
export function tone(v: number, d: number, less: boolean | null | undefined): string {
  if (less === null || less === undefined || Number(Math.abs(v).toFixed(d)) === 0) return "nx-q";
  return (less ? v < 0 : v > 0) ? "nx-cf-up" : "nx-cf-dn";
}
export const Delta = ({ v, d, less, unit }: { v: number | null | undefined; d: number; less?: boolean | null; unit?: string }) =>
  v === null || v === undefined || !Number.isFinite(v) ? null : <span className={tone(v, d, less)}>{signed(v, d)}{unit ? ` ${unit}` : ""}</span>;

export function linePath(pts: readonly Pt[], x: (n: number) => number, y: (n: number) => number, step?: boolean): string {
  let s = "";
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    if (!Number.isFinite(p.y)) continue;
    const X = x(p.x).toFixed(1);
    const Y = y(p.y).toFixed(1);
    s += s ? (step ? `H${X}V${Y}` : `L${X} ${Y}`) : `M${X} ${Y}`;
  }
  return s;
}

/** Between two curves: ahead and behind, split where they cross. */
export function bandPaths(a: readonly Pt[], b: readonly Pt[], x: (n: number) => number, y: (n: number) => number): { up: string; dn: string } {
  const xs = [...new Set([...a, ...b].map((p) => p.x))].sort((p, q) => p - q);
  const rows: { x: number; a: number; b: number }[] = [];
  for (const v of xs) {
    const p = valueAt(a, v);
    const q = valueAt(b, v);
    if (p !== null && q !== null) rows.push({ x: v, a: p, b: q });
  }
  let up = "";
  let dn = "";
  const quad = (xa: number, ya: number, yb: number, xb: number, yc: number, yd: number) => `M${xa.toFixed(1)} ${ya.toFixed(1)}L${xb.toFixed(1)} ${yc.toFixed(1)}L${xb.toFixed(1)} ${yd.toFixed(1)}L${xa.toFixed(1)} ${yb.toFixed(1)}z`;
  for (let i = 0; i + 1 < rows.length; i++) {
    const p = rows[i]!;
    const q = rows[i + 1]!;
    const d0 = p.a - p.b;
    const d1 = q.a - q.b;
    if (d0 * d1 >= 0) {
      const s = quad(x(p.x), y(p.a), y(p.b), x(q.x), y(q.a), y(q.b));
      if (d0 + d1 > 0) up += s;
      else dn += s;
    } else {
      const t = d0 / (d0 - d1);
      const xm = p.x + (q.x - p.x) * t;
      const ym = p.a + (q.a - p.a) * t;
      const s0 = quad(x(p.x), y(p.a), y(p.b), x(xm), y(ym), y(ym));
      const s1 = quad(x(xm), y(ym), y(ym), x(q.x), y(q.a), y(q.b));
      if (d0 > 0) { up += s0; dn += s1; } else { dn += s0; up += s1; }
    }
  }
  return { up, dn };
}

export function range(list: readonly (readonly Pt[])[], zero?: boolean): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (const s of list) for (const p of s) {
    if (!Number.isFinite(p.y)) continue;
    if (p.y < lo) lo = p.y;
    if (p.y > hi) hi = p.y;
  }
  if (!(hi >= lo)) return [0, 1];
  if (zero) { lo = Math.min(0, lo); hi = Math.max(0, hi); }
  if (hi - lo < 1e-9) { const g = Math.abs(hi) * 0.05 || 1; return [lo - g, hi + g]; }
  const g = (hi - lo) * 0.08;
  return [lo - g, hi + g];
}

interface PaneProps { t: Trace; w: number; h: number; sx: (n: number) => number; ticksX: readonly number[]; cursor: number | null; refLabel?: string; clip: string }

const Pane = memo(function Pane({ t, w, h, sx, ticksX, cursor, refLabel, clip }: PaneProps) {
  const all = [t.pts, ...(t.ref ? [t.ref] : []), ...(t.extra ?? []).map((e) => e.pts)];
  const [lo, hi] = range(all, t.zero);
  const sy = (v: number) => h - 8 - ((v - lo) / (hi - lo)) * (h - (t.zero ? 16 : 30));
  const ticks = niceTicks(lo, hi, Math.max(1, Math.floor(h / 40)));
  const dig = ticks.length > 1 ? Math.max(0, Math.min(3, -Math.floor(Math.log10(ticks[1]! - ticks[0]!) + 1e-9))) : ticks.every(Number.isInteger) ? 0 : t.digits;
  const band = t.ref && t.less !== null && t.less !== undefined ? bandPaths(t.pts, t.ref, sx, sy) : null;
  const top = peak(t.pts);
  const show = cursor === null && t.rest !== "none" && top && t.pts.length > 2 && t.rest !== "last" ? top : null;
  const under = cursor !== null ? valueAt(t.pts, cursor) : null;
  const refUnder = cursor !== null && t.ref ? valueAt(t.ref, cursor) : null;
  const x = cursor !== null ? sx(cursor) : 0;
  return (
    <>
      <div className="nx-cf-plot" style={{ height: h }}>
        {w > 0 && (
          <svg width={w} height={h} aria-hidden>
            {ticksX.map((v) => <line key={v} x1={sx(v)} x2={sx(v)} y1={0} y2={h} className="nx-cf-grid" />)}
            {ticks.map((v) => <line key={v} x1={0} x2={w} y1={sy(v)} y2={sy(v)} className="nx-cf-grid" />)}
            <g clipPath={`url(#${clip})`}>
              {t.zero && <line x1={0} x2={w} y1={sy(0)} y2={sy(0)} className="nx-cf-zero" />}
              {t.zero && !t.bare && t.pts.length > 1 && (
                <>
                  <path d={bandPaths(t.pts, t.pts.map((p) => ({ x: p.x, y: 0 })), sx, sy)[t.less ? "dn" : "up"]} className="nx-cf-fillup" />
                  <path d={bandPaths(t.pts, t.pts.map((p) => ({ x: p.x, y: 0 })), sx, sy)[t.less ? "up" : "dn"]} className="nx-cf-filldn" />
                </>
              )}
              {band && <path d={t.less ? band.dn : band.up} className="nx-cf-fillup" />}
              {band && <path d={t.less ? band.up : band.dn} className="nx-cf-filldn" />}
              {t.ref && <path d={linePath(t.ref, sx, sy, t.step)} className="nx-cf-ref" style={{ stroke: `var(--nx-${t.hue})` }} />}
              {(t.extra ?? []).map((e) => (
                <g key={e.id}>
                  {(!e.dots || e.pts.length > 6) && <path d={linePath(e.pts, sx, sy)} fill="none" style={{ stroke: `var(--nx-${e.hue})` }} strokeWidth={1.5} strokeDasharray={e.dash ? "5 4" : undefined} strokeLinejoin="round" />}
                  {e.dots && e.pts.map((p) => <circle key={p.x} cx={sx(p.x)} cy={sy(p.y)} r={2.6} style={{ fill: "var(--nx-content)", stroke: `var(--nx-${e.hue})` }} strokeWidth={1.4} />)}
                </g>
              ))}
              {t.pts.length > 1 && <path d={linePath(t.pts, sx, sy, t.step)} fill="none" style={{ stroke: `var(--nx-${t.hue})` }} strokeWidth={2} strokeLinejoin="round" />}
              {(t.dots || t.pts.length < 2) && t.pts.map((p) => <circle key={p.x} cx={sx(p.x)} cy={sy(p.y)} r={2.4} style={{ fill: `var(--nx-${t.hue})` }} />)}
              {show && <circle cx={sx(show.x)} cy={sy(show.y)} r={4} style={{ fill: "var(--nx-content)", stroke: `var(--nx-${t.hue})` }} strokeWidth={2} />}
              {refUnder !== null && <circle cx={x} cy={sy(refUnder)} r={3} style={{ fill: "var(--nx-content)", stroke: "var(--nx-glyph)" }} strokeWidth={1.4} />}
              {under !== null && <circle cx={x} cy={sy(under)} r={4} style={{ fill: "var(--nx-content)", stroke: `var(--nx-${t.hue})` }} strokeWidth={2} />}
            </g>
          </svg>
        )}
        {show && w > 0 && (
          <div className="nx-cf-lab" style={{ left: Math.max(44, Math.min(w - 44, sx(show.x))), top: Math.max(17, sy(show.y) - 7) }}><b>{num(show.y, t.digits)}</b> at {num(show.x, 0)}</div>
        )}
      </div>
      <div className="nx-cf-ax" style={{ height: h }} aria-hidden>
        {t.ends ? (
          <>
            <span style={{ top: 12 }}>{t.ends[0]}</span>
            <span style={{ top: sy(0) }}>0</span>
            <span style={{ top: h - 12 }}>{t.ends[1]}</span>
          </>
        ) : ticks.map((v) => (sy(v) > 7 && sy(v) < h - 5 ? <span key={v} style={{ top: sy(v) }}>{num(v, dig)}</span> : null))}
      </div>
    </>
  );
});

function Rail({ t, h, cursor, refLabel }: { t: Trace; h: number; cursor: number | null; refLabel?: string }) {
  const at = cursor !== null ? cursor : t.rest === "last" ? (t.pts[t.pts.length - 1]?.x ?? null) : (peak(t.pts)?.x ?? null);
  const v = at === null ? null : valueAt(t.pts, at);
  // Until it has run as far as the other, it is measured at the same place, not peak to peak.
  const end = t.pts[t.pts.length - 1]?.x ?? 0;
  const part = !!t.ref?.length && t.pts.length > 0 && end - t.pts[0]!.x < 0.75 * (t.ref[t.ref.length - 1]!.x - t.ref[0]!.x);
  const rp = t.ref ? (cursor !== null || part ? (at === null ? null : valueAt(t.ref, at)) : (peak(t.ref)?.y ?? null)) : null;
  const tight = h < 84;
  return (
    <div className={cx("nx-cf-val", tight && "nx-cf-tight")} style={{ height: h }}>
      <div className="nx-cf-nm"><i style={{ background: `var(--nx-${t.hue})` }} /><span className="nx-cut">{t.label}</span>{tight && !t.say && v !== null && <b className={cx("nx-num", t.zero && tone(v, t.digits, t.less))}>{t.zero ? signed(v, t.digits) : num(v, t.digits)}</b>}</div>
      {!tight && <div className="nx-cf-v nx-num">{t.say ? t.say(cursor) : v === null ? <span className="nx-q nx-s12">not run here</span> : <>{t.zero ? signed(v, t.digits) : num(v, t.digits)}{t.unit && <i>{t.unit}</i>}</>}</div>}
      {h >= 96 && (
        <div className="nx-cf-d">
          {t.under ? t.under(cursor) : v !== null && rp !== null ? <><Delta v={v - rp} d={t.digits} less={t.less} /> <span className="nx-q">{refLabel} {num(rp, t.digits)}</span></> : null}
        </div>
      )}
    </div>
  );
}

export function Panes({ xTicks, traces, lo, hi, xLabel, tag, cursor, onCursor, onPick, refLabel, marks, label, steps, minPane = 64, foot }: {
  xTicks?: readonly number[];
  traces: readonly Trace[];
  lo: number;
  hi: number;
  xLabel: string;
  /** The cursor's tag. */
  tag: (x: number) => string;
  cursor: number | null;
  onCursor: (x: number | null) => void;
  /** A press. The x is the nearest step when there are steps. */
  onPick?: (x: number) => void;
  refLabel?: string;
  /** Dark bar on the axis, such as the powerband. */
  marks?: readonly { from: number; to: number; tip: string }[];
  label: string;
  /** Places the keyboard stops at. */
  steps?: readonly number[];
  minPane?: number;
  foot?: ReactNode;
}) {
  const [ref, size] = useSize<HTMLDivElement>();
  const clip = useId().replace(/[:]/g, "");
  const w = Math.max(0, size.w - RAIL - AXIS);
  const weight = traces.reduce((n, t) => n + (t.weight ?? 1), 0) || 1;
  const room = Math.max(minPane * traces.length, size.h - RULE);
  const hs = traces.map((t) => Math.max(minPane, Math.floor((room * (t.weight ?? 1)) / weight)));
  const padL = 8;
  const padR = 12;
  const sx = useCallback((v: number) => padL + ((v - lo) / (hi - lo || 1)) * Math.max(1, w - padL - padR), [lo, hi, w]);
  const ticksX = useMemo(() => xTicks ?? niceTicks(lo, hi, Math.max(2, Math.floor(w / 90))), [lo, hi, w, xTicks]);
  const down = useRef(false);
  const keys = useRef<HTMLDivElement>(null);
  const at = (e: PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    const raw = lo + ((e.clientX - r.left - RAIL - padL) / Math.max(1, w - padL - padR)) * (hi - lo);
    return Math.max(lo, Math.min(hi, raw));
  };
  const snap = (x: number) => (steps?.length ? steps.reduce((a, b) => (Math.abs(b - x) < Math.abs(a - x) ? b : a)) : x);
  const inside = (e: PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return e.clientX - r.left >= RAIL - 4 && e.clientX - r.left <= RAIL + w + 4;
  };
  const key = (e: KeyboardEvent) => {
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    const list = steps?.length ? steps : null;
    if (d) {
      let n: number;
      if (list) {
        const i = cursor === null ? (d > 0 ? -1 : list.length) : list.findIndex((s) => s === snap(cursor));
        n = list[Math.max(0, Math.min(list.length - 1, i + d * (e.shiftKey ? 5 : 1)))]!;
      } else n = Math.max(lo, Math.min(hi, (cursor ?? lo) + (d * (hi - lo)) / (e.shiftKey ? 20 : 200)));
      onCursor(n);
    } else if (e.key === "Home") onCursor(list ? list[0]! : lo);
    else if (e.key === "End") onCursor(list ? list[list.length - 1]! : hi);
    else if (e.key === "Enter" && cursor !== null && onPick) onPick(snap(cursor));
    else if (e.key === "Escape" && cursor !== null) onCursor(null);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <div
      ref={ref}
      className="nx-cf-panes nx-scroll"
      role="group"
      aria-label={label}
      onPointerMove={(e) => (inside(e) ? onCursor(at(e)) : down.current ? undefined : onCursor(null))}
      onPointerLeave={() => !down.current && onCursor(null)}
      onPointerDown={(e) => {
        if (e.button !== 0 || !inside(e)) return;
        down.current = true;
        keys.current?.focus({ preventScroll: true });
        e.currentTarget.setPointerCapture(e.pointerId);
        onCursor(at(e));
      }}
      onMouseDown={(e) => { if (down.current) e.preventDefault(); /* the slider keeps the keyboard */ }}
      onPointerUp={(e) => {
        if (!down.current) return;
        down.current = false;
        onPick?.(snap(at(e)));
      }}
      onPointerCancel={() => { down.current = false; }}
    >
      <svg width={0} height={0} className="nx-cf-defs" aria-hidden><defs><clipPath id={clip}><rect x={0} y={0} width={w} height={2000} /></clipPath></defs></svg>
      {/* The cursor by keyboard. A slider may hold nothing that can be pressed, so it stands beside the plots. */}
      <div
        ref={keys}
        className="nx-cf-keys"
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={lo}
        aria-valuemax={hi}
        aria-valuenow={cursor ?? lo}
        aria-valuetext={cursor === null ? "No cursor" : `${tag(cursor)}. ${traces.map((t) => { const v = valueAt(t.pts, cursor); return v === null ? "" : `${t.label} ${num(v, t.digits)} ${t.unit}`; }).filter(Boolean).join(", ")}`}
        onKeyDown={key}
      />
      <div className="nx-cf-rows" style={{ gridTemplateColumns: `${RAIL}px minmax(0,1fr) ${AXIS}px` }}>
        {traces.map((t, i) => (
          <div key={t.id} className="nx-cf-row">
            <Rail t={t} h={hs[i]!} cursor={cursor} refLabel={refLabel} />
            <Pane t={t} w={w} h={hs[i]!} sx={sx} ticksX={ticksX} cursor={cursor} refLabel={refLabel} clip={clip} />
          </div>
        ))}
        <div className="nx-cf-row nx-cf-rulerow">
          <div className="nx-cf-rulenm nx-cut">{foot ?? xLabel}</div>
          <div className="nx-cf-rule">
            {w > 0 && marks?.map((m) => <i key={m.tip} className="nx-cf-bandmk" data-tip={m.tip} style={{ left: sx(Math.max(lo, m.from)), width: Math.max(2, sx(Math.min(hi, m.to)) - sx(Math.max(lo, m.from))) }} />)}
            {w > 0 && ticksX.map((v) => (cursor !== null && Math.abs(sx(v) - sx(cursor)) < 44 ? null : <span key={v} style={{ left: sx(v) }}>{num(v, hi - lo < 8 ? 1 : 0)}</span>))}
            {cursor !== null && w > 0 && <b className="nx-cf-tag" style={{ left: Math.max(26, Math.min(w - 26, sx(cursor))) }}>{tag(cursor)}</b>}
          </div>
          <div />
        </div>
      </div>
      {cursor !== null && w > 0 && <div className="nx-cf-cur" style={{ left: RAIL + sx(cursor), height: hs.reduce((a, b) => a + b, 0) }} aria-hidden />}
    </div>
  );
}

/** Torque as a small picture, the same scale for every run of a design. */
export function MiniCurve({ pts, refPts, lo, hi, x0, x1, w = 136, h = 80, hue = "tr-rpm", cut }: { pts: readonly Pt[]; refPts?: readonly Pt[] | null; lo: number; hi: number; x0: number; x1: number; w?: number; h?: number; hue?: string; cut?: boolean }) {
  const x = (v: number) => 10 + ((v - x0) / (x1 - x0 || 1)) * (w - 20);
  const y = (v: number) => h - 10 - ((v - lo) / (hi - lo || 1)) * (h - 22);
  const band = refPts && pts.length > 1 ? bandPaths(pts, refPts, x, y) : null;
  const end = pts[pts.length - 1];
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden className="nx-cf-mini">
      {band && <path d={band.up} className="nx-cf-fillup" />}
      {band && <path d={band.dn} className="nx-cf-filldn" />}
      {refPts && <path d={linePath(refPts, x, y)} fill="none" stroke="var(--nx-glyph)" strokeWidth={1} vectorEffect="non-scaling-stroke" />}
      {pts.length > 1 && <path d={linePath(pts, x, y)} fill="none" style={{ stroke: `var(--nx-${hue})` }} strokeWidth={1.75} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />}
      {pts.length === 1 && end && <circle cx={x(end.x)} cy={y(end.y)} r={3} style={{ fill: `var(--nx-${hue})` }} />}
      {cut && end && <path d={`M${x(end.x) - 4} ${y(end.y) - 4}l8 8m0 -8l-8 8`} stroke="var(--nx-ink)" strokeWidth={1.6} vectorEffect="non-scaling-stroke" />}
    </svg>
  );
}

/** What a run gained or lost, around nothing: above is more. The middle fifth of the tile is the number's. */
export function DiffCurve({ pts, most, x0, x1, w = 136, h = 80 }: { pts: readonly Pt[]; most: number; x0: number; x1: number; w?: number; h?: number }) {
  const mid = h * 0.42;
  const x = (v: number) => 8 + ((v - x0) / (x1 - x0 || 1)) * (w - 16);
  const y = (v: number) => mid - (v / (most || 1)) * (mid - 9);
  if (pts.length < 2) return <svg viewBox={`0 0 ${w} ${h}`} aria-hidden className="nx-cf-mini" />;
  const area = (sign: 1 | -1) => {
    const ys = pts.map((p) => y(sign > 0 ? Math.max(0, p.y) : Math.min(0, p.y)));
    return `M${x(pts[0]!.x)} ${mid}${pts.map((p, i) => `L${x(p.x)} ${ys[i]}`).join("")}L${x(pts[pts.length - 1]!.x)} ${mid}Z`;
  };
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden className="nx-cf-mini">
      <path d={area(1)} style={{ fill: "var(--nx-gain)" }} opacity={0.85} />
      <path d={area(-1)} style={{ fill: "var(--nx-loss)" }} opacity={0.85} />
      <line x1={8} x2={w - 8} y1={mid} y2={mid} stroke="var(--nx-edge)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
