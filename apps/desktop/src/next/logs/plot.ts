/* How a pane is drawn. No React, no state: what it needs comes in. */
import type { LoadedSession } from "../../lib/session";
import { sameUnit } from "../../lib/logs/source-units";
import { colOf, inUnit, indexAt, type Col } from "./compute/column";
import { overlayOn, xsFor, type Axis, type Overlay } from "./compute/axis";
import { compareLaps, type Compare } from "./compute/compare";
import { decimate, lowerX } from "./compute/decimate";
import { autoRange, gridFor, gridText, type AutoRange } from "./compute/range";
import { isLowLimit } from "./compute/findings";
import { unitOf } from "./names";
import { metersAt, type Subject } from "./compute/lap";
import type { Pane } from "./layouts";

export interface Ink {
  content: string; ink: string; ink2: string; line: string; line2: string; edge: string; glyph: string; gain: string; loss: string; red: string; well2: string; off: string; insp: string;
  font: (px: number, weight?: number) => string;
  axis: number;
  hue: (channelId: string) => string;
  sun: boolean;
  dark: boolean;
}

export interface Scale { lo: number; hi: number; y: (v: number) => number; clipLo: boolean; clipHi: boolean }

/** One channel of one pane, ready: main, reference and overlays in the main unit. */
export interface Series {
  id: string;
  main: Col | null;
  ref: { col: Col; map: (v: number) => number } | null;
  over: { col: Col; map: (v: number) => number; o: Overlay }[];
  /** The reference run has it, in a unit that cannot be compared. */
  refUnit: string | null;
}

export interface Laid {
  axis: Axis;
  ref: Overlay | null;
  over: Overlay[];
  compare: Compare | null;
}

export function layOver(axis: Axis, ref: Subject | null, over: readonly Subject[]): Laid {
  return {
    axis,
    ref: ref ? overlayOn(axis, ref) : null,
    over: over.map((s) => overlayOn(axis, s)),
    compare: ref && axis.main.lap ? compareLaps(axis.main, ref) : null,
  };
}

export function seriesOf(id: string, laid: Laid): Series {
  const main = colOf(laid.axis.main.session.store, id);
  const other = (s: LoadedSession) => {
    const c = colOf(s.store, id);
    return c ? (main ? inUnit(c, main.unit) : { col: c, map: (v: number) => v }) : null;
  };
  const refCol = laid.ref ? colOf(laid.ref.subject.session.store, id) : null;
  const ref = laid.ref ? other(laid.ref.subject.session) : null;
  return {
    id, main, ref,
    refUnit: refCol && main && !ref ? unitOf(refCol.source) : null,
    over: laid.over.map((o) => ({ o, x: other(o.subject.session) })).filter((z): z is { o: Overlay; x: { col: Col; map: (v: number) => number } } => !!z.x).map((z) => ({ ...z.x, o: z.o })),
  };
}

export function limitsOf(s: Series): { v: number; low: boolean; kind: "alarm" | "warn" }[] {
  const m = s.main?.source;
  if (!m || (m.source !== "math" && m.source_units === undefined)) return [];
  const low = isLowLimit(m);
  const out: { v: number; low: boolean; kind: "alarm" | "warn" }[] = [];
  if (m.warn !== undefined) out.push({ v: m.warn, low, kind: "warn" });
  if (m.alarm !== undefined) out.push({ v: m.alarm, low, kind: "alarm" });
  return out;
}

export function rangeOf(list: readonly Series[], laid: Laid, own?: [number, number]): AutoRange | null {
  if (own) return { lo: own[0], hi: own[1], clipLo: false, clipHi: false };
  const windows = list.flatMap((s) => [
    ...(s.main ? [{ col: s.main, startUs: laid.axis.main.startUs, endUs: laid.axis.main.endUs }] : []),
    ...(s.ref && laid.ref ? [{ col: s.ref.col, map: s.ref.map, startUs: laid.ref.subject.startUs, endUs: laid.ref.subject.endUs }] : []),
    ...s.over.map((o) => ({ col: o.col, map: o.map, startUs: o.o.subject.startUs, endUs: o.o.subject.endUs })),
  ]);
  const first = list.find((s) => s.main)?.main?.source;
  return autoRange({ windows, registry: first ? { min: first.min, max: first.max, units: first.units } : undefined, limits: list.length === 1 ? limitsOf(list[0]!).map((l) => l.v) : [] });
}

export function scaleIn(r: AutoRange, top: number, h: number): Scale {
  const pad = Math.min(8, h * 0.08);
  const span = r.hi - r.lo || 1;
  return { ...r, y: (v) => top + pad + (h - 2 * pad) * (1 - (v - r.lo) / span) };
}

export const snapTo = (v: number, dpr: number): number => (Math.round(v * dpr) + 0.5 * (Math.round(dpr) % 2)) / dpr;

export function alpha(hex: string, a: number): string {
  const h = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!h) return hex;
  const n = parseInt(h[1]!, 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
}

export interface Frame {
  ctx: CanvasRenderingContext2D;
  ink: Ink;
  laid: Laid;
  /** View in axis units. */
  x0: number;
  x1: number;
  pw: number;
  dpr: number;
  /** The moment under every pixel, of the main lap and of the reference. Filled once per drawing. */
  us?: { main: Float64Array; ref: Float64Array | null };
}

function pixelUs(f: Frame): { main: Float64Array; ref: Float64Array | null } {
  if (f.us) return f.us;
  const n = Math.floor(f.pw) + 1;
  const per = pxPer(f);
  const fill = (usOf: (x: number) => number) => {
    const a = new Float64Array(n);
    for (let i = 0; i < n; i++) a[i] = usOf(f.x0 + i / per);
    return a;
  };
  return (f.us = { main: fill(f.laid.axis.usOf), ref: f.laid.ref ? fill(f.laid.ref.usOf) : null });
}

const pxPer = (f: Frame) => f.pw / Math.max(1e-12, f.x1 - f.x0);
export const X = (f: Frame, x: number) => (x - f.x0) * pxPer(f);

function strokeSeries(f: Frame, col: Col, place: { xOf: (us: number) => number; subject: Subject }, key: string, sc: Scale, map: (v: number) => number, color: string, width: number, a = 1): void {
  const { ctx } = f;
  const xs = xsFor({ ...place, cacheOn: place.subject, key }, col);
  const from = Math.max(0, lowerX(xs.xs, f.x0) - 1);
  const to = Math.min(xs.xs.length, lowerX(xs.xs, f.x1) + 1);
  if (to <= from) return;
  ctx.beginPath();
  let travel = 0;
  let py = 0;
  decimate(xs.xs, col.t, col.v, xs.i0, from, to, f.x0, pxPer(f), col.gapUs, col.step,
    (x, y) => { py = sc.y(map(y)); ctx.moveTo(x, py); },
    (x, y) => { const q = sc.y(map(y)); travel += Math.abs(q - py); py = q; ctx.lineTo(x, q); });
  ctx.globalAlpha = a;
  ctx.strokeStyle = color;
  // A noisy channel would fill its pane solid.
  ctx.lineWidth = travel / Math.max(1, f.pw) > 9 ? Math.min(width, 0.75) : width;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.stroke();
  ctx.globalAlpha = 1;
}

/** Every pixel: what the channel reads there. Time only goes forward, so the samples are walked once. NaN: nothing. */
function sample(col: Col, us: Float64Array, map: (v: number) => number): Float64Array {
  const out = new Float64Array(us.length);
  const { t, v, gapUs, step } = col;
  const n = t.length;
  let i = Math.max(0, indexAt(t, us[0] ?? 0));
  for (let k = 0; k < us.length; k++) {
    const u = us[k]!;
    if (!n || u < t[0]! || u > t[n - 1]!) { out[k] = NaN; continue; }
    while (i + 1 < n && t[i + 1]! <= u) i++;
    const x = v[i]!;
    if (step || i === n - 1) { out[k] = map(x); continue; }
    const d = t[i + 1]! - t[i]!;
    const y = v[i + 1]!;
    out[k] = d > gapUs ? (u === t[i]! ? map(x) : NaN) : map(Number.isFinite(y) && d > 0 ? x + ((y - x) * (u - t[i]!)) / d : x);
  }
  return out;
}

const keyOf = (f: Frame, s: Subject) => `${f.laid.axis.mode}:${f.laid.axis.main.key}:${s.key}`;

/** The area between main and reference. More speed is better and says so; more of anything else is only more. */
function band(f: Frame, s: Series, sc: Scale, better: boolean, color: string): void {
  if (!s.main || !s.ref || !f.laid.ref) return;
  const us = pixelUs(f);
  if (!us.ref) return;
  const st = f.pw > 1400 ? 2 : 1;
  const a = sample(s.main, us.main, (v) => v);
  const b = sample(s.ref.col, us.ref, s.ref.map);
  const up = new Path2D();
  const dn = new Path2D();
  for (let i = 0; i + st < a.length; i += st) {
    const a0 = a[i]!, a1 = a[i + st]!, b0 = b[i]!, b1 = b[i + st]!;
    if (Number.isNaN(a0) || Number.isNaN(a1) || Number.isNaN(b0) || Number.isNaN(b1)) continue;
    // Nothing to see where the two lines touch.
    if (Math.abs(sc.y(a0) - sc.y(b0)) < 0.6 && Math.abs(sc.y(a1) - sc.y(b1)) < 0.6) continue;
    const p = a0 + a1 >= b0 + b1 ? up : dn;
    const x = i;
    p.moveTo(x, sc.y(a0));
    p.lineTo(x + st + 0.4, sc.y(a1));
    p.lineTo(x + st + 0.4, sc.y(b1));
    p.lineTo(x, sc.y(b0));
    p.closePath();
  }
  f.ctx.fillStyle = better ? alpha(f.ink.gain, 0.24) : alpha(color, 0.14);
  f.ctx.fill(up);
  f.ctx.fillStyle = better ? alpha(f.ink.loss, 0.28) : alpha(color, 0.14);
  f.ctx.fill(dn);
}

/** Gridlines and their numbers in the right gutter. */
export function grid(f: Frame, sc: Scale, top: number, h: number, opts: { text?: (g: number, step: number) => string; zero?: boolean } = {}): void {
  const { ctx, ink, dpr } = f;
  const gs = gridFor(sc, h < 60 ? 2 : h < 100 ? 3 : h < 200 ? 4 : 6);
  const step = gs.length > 1 ? Math.abs(gs[1]! - gs[0]!) : Math.max(1, sc.hi - sc.lo);
  ctx.font = ink.font(ink.axis, 500);
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  let last = 1e9;
  for (const g of gs) {
    const y = snapTo(sc.y(g), dpr);
    if (y < top + 1 || y > top + h - 1) continue;
    ctx.strokeStyle = opts.zero && g === 0 ? ink.edge : ink.line;
    ctx.lineWidth = 1 / dpr;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(f.pw, y);
    ctx.stroke();
    const ty = Math.max(top + ink.axis * 0.7, Math.min(top + h - ink.axis * 0.7, y));
    if (Math.abs(ty - last) < ink.axis + 3) continue;
    last = ty;
    ctx.fillStyle = ink.ink2;
    ctx.fillText((opts.text ?? gridText)(g, step), f.pw + 7, ty);
  }
}

export function drawTrace(f: Frame, list: readonly Series[], scales: readonly Scale[], top: number, h: number, isSpeed: (id: string) => boolean): void {
  const { ctx, ink, dpr } = f;
  grid(f, scales[0]!, top, h);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, top, f.pw, h);
  ctx.clip();
  const w1 = ink.sun ? 2.5 : f.laid.axis.main.lap ? 1.75 : 1.1;
  const w2 = ink.sun ? 1.5 : 1;
  const one = list.length === 1;
  if (one) {
    const sc = scales[0]!;
    for (const L of limitsOf(list[0]!)) {
      if (L.v < sc.lo || L.v > sc.hi) continue;
      const y = snapTo(sc.y(L.v), dpr);
      const bad = L.kind === "alarm" && crosses(f, list[0]!, L.v, L.low);
      if (bad) {
        ctx.fillStyle = alpha(ink.red, 0.1);
        if (L.low) ctx.fillRect(0, y, f.pw, top + h - y);
        else ctx.fillRect(0, top, f.pw, y - top);
      }
      ctx.strokeStyle = bad ? alpha(ink.red, 0.75) : ink.edge;
      ctx.lineWidth = 1 / dpr;
      if (L.kind === "warn") ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(f.pw, y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
  list.forEach((s, j) => {
    const sc = scales[j]!;
    const color = ink.hue(s.id);
    const aps = /^engine\.aps/.test(s.id);
    const tps = /^engine\.tps/.test(s.id);
    s.over.forEach((o) => strokeSeries(f, o.col, o.o, keyOf(f, o.o.subject), sc, o.map, ink.glyph, 1, 0.55));
    if (s.ref && f.laid.ref) {
      const whole = !f.laid.ref.subject.lap;
      // Between whole runs the same time is not the same place: no area says which is better.
      if (j === 0 && s.main && !s.main.step && !whole) band(f, s, sc, isSpeed(s.id), color);
      strokeSeries(f, s.ref.col, f.laid.ref, keyOf(f, f.laid.ref.subject), sc, s.ref.map, whole && one ? ink.glyph : color, w2, whole ? (one ? 1 : 0.45) : ink.sun ? 0.85 : 0.7);
    }
    if (s.main) strokeSeries(f, s.main, { xOf: f.laid.axis.xOf, subject: f.laid.axis.main }, keyOf(f, f.laid.axis.main), sc, (v) => v, color, w1 + (aps ? 0.25 : tps ? -0.25 : 0));
    if (s.main) for (const L of limitsOf(s)) if (L.kind === "alarm") under(f, s.main, sc, L.v, L.low, w1);
  });
  if (one) {
    const sc = scales[0]!;
    ctx.font = ink.font(ink.axis + 1, 500);
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    const names = limitsOf(list[0]!).filter((L) => L.v >= sc.lo && L.v <= sc.hi).map((L) => ({ L, t: `limit ${gridText(L.v, 1)}`, y: sc.y(L.v) }));
    const put = placeLimits(names.map((n) => ({ y: n.y, w: ctx.measureText(n.t).width + 8 })), f.pw, top, h, ink.axis + 5, (x0, x1) => ysBetween(f, list[0]!, sc, x0, x1));
    names.forEach((n, i) => {
      const at = put[i];
      if (!at) return;
      // On its own line, on the pane's own ground, at the end the trace keeps away from.
      ctx.fillStyle = ink.content;
      ctx.fillRect(at.x, at.y - (ink.axis + 5) / 2, at.w, ink.axis + 5);
      ctx.fillStyle = n.L.kind === "alarm" && crosses(f, list[0]!, n.L.v, n.L.low) ? ink.red : ink.ink2;
      ctx.fillText(n.t, at.x + 4, at.y);
    });
    clipMarks(f, sc, top, h);
  }
  ctx.restore();
}

/** Something is beyond the scale: say so on its edge. */
function clipMarks(f: Frame, sc: Scale, top: number, h: number): void {
  const { ctx, ink } = f;
  const tri = (y: number, up: boolean) => {
    ctx.fillStyle = ink.ink2;
    ctx.beginPath();
    ctx.moveTo(f.pw - 12, y + (up ? 6 : -6));
    ctx.lineTo(f.pw - 4, y + (up ? 6 : -6));
    ctx.lineTo(f.pw - 8, y);
    ctx.fill();
  };
  if (sc.clipHi) tri(top + 2, true);
  if (sc.clipLo) tri(top + h - 2, false);
}

/** Where the names of the limits stand: left or right end of their line, whichever the trace is further from; not over each other. Null: no room. */
export function placeLimits(names: readonly { y: number; w: number }[], pw: number, top: number, h: number, tall: number, ys: (x0: number, x1: number) => readonly number[]): ({ x: number; y: number; w: number } | null)[] {
  const taken: { x: number; y: number; w: number }[] = [];
  const free = (x: number, y: number, w: number) => taken.every((t) => Math.abs(t.y - y) >= tall || x + w <= t.x || x >= t.x + t.w);
  return names.map(({ y: line, w }) => {
    const y = Math.max(top + tall / 2 + 1, Math.min(top + h - tall / 2 - 1, line));
    const away = (x: number) => { const d = ys(x - 4, x + w + 4).map((v) => Math.abs(v - line)); return d.length ? Math.min(...d) : Infinity; };
    const ends = [6, Math.max(6, pw - w - 6)].map((x) => ({ x, d: away(x) }));
    ends.sort((a, b) => b.d - a.d || a.x - b.x);
    const at = ends.find((e) => free(e.x, y, w));
    if (!at) return null;
    const out = { x: at.x, y, w };
    taken.push(out);
    return out;
  });
}

/** Heights of the trace between two pixels, with the one before and after, so a steep edge counts. */
function ysBetween(f: Frame, s: Series, sc: Scale, x0: number, x1: number): number[] {
  const c = s.main;
  if (!c) return [];
  const xs = xsFor({ xOf: f.laid.axis.xOf, subject: f.laid.axis.main, cacheOn: f.laid.axis.main, key: keyOf(f, f.laid.axis.main) }, c);
  const u = (x: number) => f.x0 + x / pxPer(f);
  const from = Math.max(0, lowerX(xs.xs, u(x0)) - 1);
  const to = Math.min(xs.xs.length, lowerX(xs.xs, u(x1)) + 1);
  const out: number[] = [];
  for (let j = from, k = Math.max(1, Math.floor((to - from) / 400)); j < to; j += k) { const v = c.v[xs.i0 + j]!; if (Number.isFinite(v)) out.push(sc.y(v)); }
  return out;
}

function crosses(f: Frame, s: Series, limit: number, low: boolean): boolean {
  const c = s.main;
  if (!c) return false;
  const m = f.laid.axis.main;
  for (let i = 0; i < c.t.length; i++) {
    const u = c.t[i]!;
    if (u < m.startUs) continue;
    if (u > m.endUs) return false;
    const v = c.v[i]!;
    if (Number.isFinite(v) && (low ? v < limit : v > limit)) return true;
  }
  return false;
}

/** The part beyond an alarm, drawn over in red. */
function under(f: Frame, c: Col, sc: Scale, limit: number, low: boolean, w: number): void {
  const { ctx, ink } = f;
  const xs = xsFor({ xOf: f.laid.axis.xOf, subject: f.laid.axis.main, cacheOn: f.laid.axis.main, key: keyOf(f, f.laid.axis.main) }, c);
  const from = Math.max(0, lowerX(xs.xs, f.x0) - 1);
  const to = Math.min(xs.xs.length, lowerX(xs.xs, f.x1) + 1);
  let on = false;
  ctx.beginPath();
  for (let j = from; j < to; j++) {
    const v = c.v[xs.i0 + j]!;
    const bad = Number.isFinite(v) && (low ? v < limit : v > limit);
    if (bad) {
      const x = (xs.xs[j]! - f.x0) * pxPer(f);
      if (on) ctx.lineTo(x, sc.y(v));
      else ctx.moveTo(x, sc.y(v));
    }
    on = bad;
  }
  ctx.strokeStyle = ink.red;
  ctx.lineWidth = w + 0.75;
  ctx.stroke();
}

export function halo(ctx: CanvasRenderingContext2D, t: string, x: number, y: number, bg: string, color: string): void {
  ctx.lineWidth = 3;
  ctx.lineJoin = "round";
  ctx.strokeStyle = bg;
  ctx.strokeText(t, x, y);
  ctx.fillStyle = color;
  ctx.fillText(t, x, y);
}

export function deltaRange(c: Compare): AutoRange {
  let lo = 0, hi = 0;
  for (let i = 0; i <= 240; i++) {
    const d = c.deltaAt((c.main.len * i) / 240);
    if (d < lo) lo = d;
    if (d > hi) hi = d;
  }
  const span = Math.max(0.05, hi - lo);
  return { lo: lo - span * 0.12, hi: hi + span * 0.22, clipLo: false, clipHi: false };
}

const signed = (v: number, d: number) => (Math.abs(v) < 1e-9 ? "0" : `${v < 0 ? "-" : "+"}${Math.abs(v).toFixed(d)}`);

export function drawDelta(f: Frame, sc: Scale, top: number, h: number): void {
  const c = f.laid.compare;
  if (!c) return;
  const { ctx, ink } = f;
  const span = sc.hi - sc.lo;
  grid(f, sc, top, h, { zero: true, text: (g) => signed(g, span > 1.6 ? 1 : 2) });
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, top, f.pw, h);
  ctx.clip();
  const per = pxPer(f);
  const up = new Path2D();
  const dn = new Path2D();
  const y0 = sc.y(0);
  const xs: number[] = [];
  const ds: number[] = [];
  const us = f.laid.axis.mode === "distance" ? pixelUs(f) : null;
  for (let px = 0; px <= f.pw; px++) {
    const m = f.x0 + px / per;
    if (m < 0 || m > f.laid.axis.len) continue;
    xs.push(px);
    // By distance the two moments under this pixel are the same point of the lap.
    ds.push(us?.ref ? (us.main[px]! - c.main.startUs - (us.ref[px]! - c.ref.startUs)) / 1e6 : c.deltaAt(metersAt(c.main, f.laid.axis.usOf(m))));
  }
  if (xs.length && f.x1 >= f.laid.axis.len - 1e-9) ds[ds.length - 1] = c.gap;
  let least = 0, most = 0;
  for (let i = 0; i < xs.length; i++) {
    const y = sc.y(ds[i]!);
    if (ds[i]! < least) least = ds[i]!;
    if (ds[i]! > most) most = ds[i]!;
    if (i + 1 < xs.length) {
      const p = ds[i]! + ds[i + 1]! <= 0 ? dn : up;
      p.moveTo(xs[i]!, y0);
      p.lineTo(xs[i]!, y);
      p.lineTo(xs[i + 1]! + 0.35, sc.y(ds[i + 1]!));
      p.lineTo(xs[i + 1]! + 0.35, y0);
      p.closePath();
    }
  }
  const line = new Path2D();
  xs.forEach((x, i) => (i ? line.lineTo(x, sc.y(ds[i]!)) : line.moveTo(x, sc.y(ds[i]!))));
  ctx.fillStyle = alpha(ink.gain, 0.2);
  ctx.fill(dn);
  ctx.fillStyle = alpha(ink.loss, 0.22);
  ctx.fill(up);
  ctx.strokeStyle = ink.ink;
  ctx.lineWidth = ink.sun ? 2.5 : 1.75;
  ctx.lineJoin = "round";
  ctx.stroke(line);
  ctx.font = ink.font(ink.axis + 1, 500);
  ctx.textBaseline = "middle";
  ctx.textAlign = "right";
  const below = top + h - sc.y(0);
  const above = sc.y(0) - top;
  if (least < -0.02 && below > 16) halo(ctx, "ahead", f.pw - 8, Math.min(top + h - 9, sc.y(0) + 10), "transparent", ink.gain);
  if (most > 0.02 && above > 15) halo(ctx, "behind", f.pw - 8, Math.max(top + 9, sc.y(0) - 9), "transparent", ink.loss);
  ctx.textAlign = "left";
  ctx.restore();
}

/** Corners of the car, one lane each, one scale. */
export function drawLanes(f: Frame, list: readonly Series[], r: AutoRange, top: number, h: number): Scale[] {
  const { ctx, ink, dpr } = f;
  const lh = h / Math.max(1, list.length);
  return list.map((s, i) => {
    const t = top + i * lh;
    const sc = scaleIn(r, t, lh);
    grid(f, sc, t, lh);
    if (i) {
      ctx.strokeStyle = ink.line2;
      ctx.lineWidth = 1 / dpr;
      ctx.beginPath();
      ctx.moveTo(0, snapTo(t, dpr));
      ctx.lineTo(f.pw, snapTo(t, dpr));
      ctx.stroke();
    }
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, t, f.pw, lh);
    ctx.clip();
    const color = ink.hue(s.id);
    s.over.forEach((o) => strokeSeries(f, o.col, o.o, keyOf(f, o.o.subject), sc, o.map, ink.glyph, 1, 0.55));
    if (s.ref && f.laid.ref) strokeSeries(f, s.ref.col, f.laid.ref, keyOf(f, f.laid.ref.subject), sc, s.ref.map, f.laid.ref.subject.lap ? color : ink.glyph, 1, f.laid.ref.subject.lap ? 0.65 : 1);
    if (s.main) strokeSeries(f, s.main, { xOf: f.laid.axis.xOf, subject: f.laid.axis.main }, keyOf(f, f.laid.axis.main), sc, (v) => v, color, ink.sun ? 2.25 : 1.5);
    ctx.restore();
    return sc;
  });
}

export const sharedUnit = (list: readonly Series[]): boolean => list.length > 1 && list.every((s) => s.main && sameUnit(s.main.unit, list[0]!.main!.unit));
export const isPlotted = (p: Pane): p is Extract<Pane, { kind: "trace" | "lanes" | "delta" }> => p.kind !== "widget" && p.kind !== "row";
