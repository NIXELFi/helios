import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { IconPlus, IconSettings, IconZoomIn, IconZoomOut } from "@tabler/icons-react";
import { Button, Icon, OS, ToolButton, cx, gapText, openContextMenu, openMenu, tokens, useSize, useThemeTick, type MenuItem } from "../kit";
import { logs, useLogs } from "../../lib/logs/logs-store";
import { colOf, indexAt, valueAt } from "./compute/column";
import { cornerNear, cornerTimes, cornersOf, type Corner } from "./compute/corners";
import { converter } from "../../lib/logs/source-units";
import { beyondLimit } from "./compute/findings";
import { clockText, channelName, fmtValue, pairName, shortRunName, unitOf } from "./names";
import { assignHues, cornerOf, cssHue, tokenHue, HUES } from "./hues";
import { HostedPane, hostedLabel, widgetWord } from "./HostedPane";
import type { Layout, Pane } from "./layouts";
import {
  X, deltaRange, drawDelta, drawLanes, drawTrace, halo, rangeOf, scaleIn, seriesOf, sharedUnit, snapTo,
  isPlotted, type Frame, type Ink, type Laid, type Scale, type Series,
} from "./plot";
import { openChannelSearch } from "./ChannelSearch";
import { useMoments } from "./moments";
import { did, movePane, moveTo, onRead, patchPane, readUs, removePane, setPanes, setSkim, setUi, skimming, ui, useUi, useViewState, zoomBy, zoomTo, panBy, type Pair } from "./model";
import { subjectOf, usAtMeters, speedIdOf, type Subject } from "./compute/lap";
import { colorFont } from "./fonts";

const TOKENS = ["content", "ink", "ink2", "line", "line2", "edge", "glyph", "gain", "loss", "red", "well2", "off", "insp", ...HUES.map(tokenHue)] as const;

/** The best counted lap of a run names its corners. */
export function cornersFor(main: Subject | null): Corner[] {
  if (!main?.session.laps) return [];
  const { laps, bestLapIndex } = main.session.laps;
  const s = bestLapIndex >= 0 && laps[bestLapIndex] ? subjectOf(main.session, bestLapIndex) : null;
  return s ? cornersOf(s) : [];
}

const isSpeedId = (id: string, pair: Pair): boolean => (pair.run ? speedIdOf(pair.run) === id : false) || /speed/i.test(id) && !/wheel_speed_(fl|fr|rl|rr)/.test(id);

interface Row { pane: Pane; y: number; h: number; list: Series[]; scales: Scale[] }

export function Traces({ pair, laid, layout, compact }: { pair: Pair; laid: Laid; layout: Layout; compact: boolean }) {
  const view = useViewState();
  const sun = useUi((s) => s.sun);
  const selected = useUi((s) => s.pane);
  const picking = useUi((s) => s.picking);
  const sessions = useLogs((s) => s.sessions);
  const moments = useMoments(pair.run?.id ?? null);
  const tick = useThemeTick();
  const root = useRef<HTMLDivElement>(null);
  const [bodyRef, size] = useSize<HTMLDivElement>();
  const base = useRef<HTMLCanvasElement>(null);
  const over = useRef<HTMLCanvasElement>(null);
  const rBase = useRef<HTMLCanvasElement>(null);
  const rOver = useRef<HTMLCanvasElement>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  const [lift, setLift] = useState<string | null>(null);

  const win = OS === "win";
  const cw = sun ? (win ? 236 : 216) : size.w < 900 ? 164 : win ? 224 : size.w >= 1440 ? 212 : 188;
  const gw = win ? 54 : 48;
  const pw = Math.max(40, size.w - cw - gw);
  const rulerH = compact ? (win ? 40 : 36) : win ? 50 : 47;
  const panes = layout.panes;
  const main = laid.axis.main;

  /* ---- what each pane shows ---- */
  const hues = useMemo(() => {
    const ids: string[] = [];
    const beside = new Set<string>();
    panes.forEach((p, i) => {
      if (p.kind === "trace" || p.kind === "lanes") {
        ids.push(...p.channels);
        if (panes[i - 1]?.kind === "delta" || panes[i + 1]?.kind === "delta") p.channels.forEach((c) => beside.add(c));
      }
    });
    return assignHues(ids, beside);
  }, [panes]);

  const revision = sessions.reduce((a, s) => a + s.store.revision, 0);
  const prepared = useMemo(() => panes.map((p) => ({
    pane: p,
    list: p.kind === "trace" || p.kind === "lanes" ? p.channels.map((id) => seriesOf(id, laid)) : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
  })), [panes, laid, revision]);

  const total = useMemo(() => {
    const shown = prepared.filter((p) => p.pane.kind !== "delta" || laid.compare);
    // A pane with nothing in this run keeps its place, small.
    const gone = (p: (typeof shown)[number]) => (p.pane.kind === "trace" || p.pane.kind === "lanes") && !p.list.some((s) => s.main || s.ref);
    const fixed = shown.filter(gone).length * 40;
    const min = shown.reduce((a, p) => a + (gone(p) ? 0 : Math.max(sun ? 72 : 44, p.pane.h)), 0);
    // Fill the window, and squeeze a little rather than cut the last pane off.
    const room = size.h - fixed;
    const k = min > 0 && (min < room || min * 0.74 <= room) ? room / min : 1;
    let y = 0;
    const rows: Row[] = shown.map((p) => {
      const { pane, list } = p;
      const h = gone(p) ? 40 : Math.max(sun ? 72 : 44, pane.h) * k;
      const r: Row = { pane, y, h, list, scales: [] };
      y += h;
      if (pane.kind === "delta") {
        if (laid.compare) r.scales = [scaleIn(deltaRange(laid.compare), r.y, h)];
      } else if (pane.kind === "trace") {
        const live = list.filter((s) => s.main || s.ref);
        if (live.length) {
          if (pane.range || ((sharedUnit(list) || list.length === 1) && !pane.ranges)) {
            const g = rangeOf(live, laid, pane.range);
            if (g) r.scales = list.map(() => scaleIn(g, r.y, h));
          } else r.scales = list.map((s, k) => { const g = rangeOf([s], laid, pane.ranges?.[pane.channels[k]!]); return g ? scaleIn(g, r.y, h) : scaleIn({ lo: 0, hi: 1, clipLo: false, clipHi: false }, r.y, h); });
        }
      }
      return r;
    });
    return { rows, height: y };
  }, [prepared, laid, size.h, sun]);

  /* ---- colors, read where they live ---- */
  const readInk = useCallback((): Ink => {
    const t = tokens(root.current, TOKENS) as Record<string, string> & Record<"content" | "ink" | "ink2" | "line" | "line2" | "edge" | "glyph" | "gain" | "loss" | "red" | "well2" | "off" | "insp", string>;
    const font = colorFont();
    return {
      content: t.content, ink: t.ink, ink2: t.ink2, line: t.line, line2: t.line2, edge: t.edge, glyph: t.glyph, gain: t.gain, loss: t.loss, red: t.red, well2: t.well2, off: t.off, insp: t.insp, font, axis: sun ? 12 : win ? 11 : 10, sun, dark: document.documentElement.dataset.theme === "dark",
      hue: (id) => t[tokenHue(hues.get(id) ?? "steer")] || t.ink,
    };
  }, [sun, hues, win]);
  // Read after the frame is in the page: the sun look changes the tokens themselves.
  const [ink, setInk] = useState<Ink | null>(null);
  useLayoutEffect(() => setInk(readInk()), [readInk, tick]);

  const ax = laid.axis;
  const zoom = useMemo(() => {
    const z = view.zoomRange;
    if (!z || z.endUs <= main.startUs || z.startUs >= main.endUs) return null;
    const a = Math.max(0, ax.xOf(z.startUs));
    const b = Math.min(ax.len, ax.xOf(z.endUs));
    return b - a > ax.len * 1e-5 ? [a, b] as const : null;
  }, [view.zoomRange, ax, main]);
  const x0 = zoom?.[0] ?? 0;
  const x1 = zoom?.[1] ?? ax.len;

  const corners = useMemo(() => (main.lap && main.dist ? cornersFor(main) : []), [main]);
  const times = useMemo(() => (laid.compare?.fair ? cornerTimes(laid.compare, corners) : null), [laid.compare, corners]);
  const cornerX = useMemo(() => corners.map((c) => ax.xOf(usAtMeters(main, c.at * main.len))), [corners, ax, main]);

  const live = useRef({ rows: total.rows, x0, x1, ink: ink!, laid, pw, cw, gw, size, corners, cornerX, times, moments, view, rulerH, compact, pair, zoomed: !!zoom });
  live.current = { rows: total.rows, x0, x1, ink: ink!, laid, pw, cw, gw, size, corners, cornerX, times, moments, view, rulerH, compact, pair, zoomed: !!zoom };

  const fit = (c: HTMLCanvasElement | null, w: number, h: number): { ctx: CanvasRenderingContext2D; dpr: number } | null => {
    if (!c || w < 1 || h < 1) return null;
    const dpr = window.devicePixelRatio || 1;
    const W = Math.round(w * dpr), H = Math.round(h * dpr);
    if (c.width !== W || c.height !== H) {
      c.width = W;
      c.height = H;
      c.style.width = `${w}px`;
      c.style.height = `${h}px`;
    }
    const ctx = c.getContext("2d");
    if (!ctx) return null;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if ("letterSpacing" in ctx) ctx.letterSpacing = OS === "win" && document.querySelector(".nx[data-standin]") ? ".02em" : "0px";
    return { ctx, dpr };
  };

  const drawBase = useCallback(() => {
    const L = live.current;
    const got = fit(base.current, L.size.w, L.size.h);
    if (!got || !L.ink) return;
    const { ctx, dpr } = got;
    const top = bodyRef.current?.scrollTop ?? 0;
    ctx.save();
    ctx.translate(L.cw, -top);
    const f: Frame = { ctx, ink: L.ink, laid: L.laid, x0: L.x0, x1: L.x1, pw: L.pw, dpr };
    const bottom = top + L.size.h;
    for (const r of L.rows) {
      if (r.y + r.h < top || r.y > bottom) continue;
      const last = r === L.rows[L.rows.length - 1];
      if (isPlotted(r.pane) && (r.pane.kind === "delta" || r.list.some((s) => s.main || s.ref))) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, r.y, L.pw + L.gw, r.h);
        ctx.clip();
        marks(f, L.cornerX, L.view.datums, r.y, r.h, L.pair);
        if (r.pane.kind === "delta") drawDelta(f, r.scales[0]!, r.y, r.h);
        else if (r.pane.kind === "lanes") {
          const g = rangeOf(r.list.filter((s) => s.main || s.ref), L.laid);
          if (g) r.scales = drawLanes(f, r.list, g, r.y, r.h);
        } else if (r.scales.length) drawTrace(f, r.list, r.scales, r.y, r.h, (id) => isSpeedId(id, L.pair));
        ctx.restore();
      }
      if (!last) {
        ctx.strokeStyle = L.ink.line;
        ctx.lineWidth = 1 / dpr;
        ctx.beginPath();
        const yb = snapTo(r.y + r.h, dpr);
        ctx.moveTo(-L.cw, yb);
        ctx.lineTo(L.pw + L.gw, yb);
        ctx.stroke();
      }
    }
    // A moment's name stands by its line, at the top.
    const first = L.rows.find((r) => r.y + r.h > top && isPlotted(r.pane));
    const m0 = L.laid.axis.main;
    if (first) {
      ctx.font = L.ink.font(11, 500);
      ctx.textBaseline = "middle";
      let lastR = -1;
      for (const m of L.moments) {
        if (m.us < m0.startUs || m.us > m0.endUs) continue;
        const x = X(f, L.laid.axis.xOf(m.us));
        if (x < 0 || x > L.pw) continue;
        const t = m.name.length > 34 ? `${m.name.slice(0, 32)}...` : m.name;
        const w = ctx.measureText(t).width;
        const left = x + w + 12 > L.pw;
        const x0 = left ? x - 6 - w : x + 6;
        if (x0 < lastR + 8) continue;
        lastR = x0 + w;
        ctx.textAlign = "left";
        halo(ctx, t, x0, Math.max(first.y, top) + first.h - 10, L.ink.content, L.ink.ink);
      }
    }
    ctx.lineWidth = 1 / dpr;
    ctx.strokeStyle = L.ink.line;
    ctx.beginPath();
    ctx.moveTo(snapTo(0, dpr), top);
    ctx.lineTo(snapTo(0, dpr), bottom);
    ctx.stroke();
    ctx.strokeStyle = L.ink.line2;
    ctx.beginPath();
    ctx.moveTo(snapTo(L.pw, dpr), top);
    ctx.lineTo(snapTo(L.pw, dpr), bottom);
    ctx.stroke();
    ctx.restore();
  }, [bodyRef]);

  const hits = useRef<{ x: number; w: number; run: () => void; tip: string }[]>([]);
  const drawRuler = useCallback(() => {
    const L = live.current;
    const got = fit(rBase.current, L.pw + L.gw, L.rulerH);
    if (!got || !L.ink) return;
    const { ctx, dpr } = got;
    const ink = L.ink;
    const h = L.rulerH;
    const f: Frame = { ctx, ink, laid: L.laid, x0: L.x0, x1: L.x1, pw: L.pw, dpr };
    const span = L.x1 - L.x0;
    const dist = L.laid.axis.mode === "distance";
    const st = (dist ? [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000, 2000] : [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1200]).find((s) => L.pw / (span / s) >= 74) ?? span;
    ctx.font = ink.font(ink.axis, 400);
    ctx.textBaseline = "alphabetic";
    ctx.strokeStyle = ink.line2;
    ctx.lineWidth = 1 / dpr;
    ctx.fillStyle = ink.ink2;
    const ticks: number[] = [];
    for (let g = Math.ceil(L.x0 / st - 1e-9) * st; g <= L.x1 + 1e-9; g += st) ticks.push(g);
    const text = (g: number) => {
      if (dist) return st < 1 ? g.toFixed(st < 0.1 ? 2 : 1) : String(Math.round(g));
      if (L.laid.axis.main.lap || span < 90) return st < 1 ? g.toFixed(st < 0.1 ? 2 : 1) : String(Math.round(g));
      return `${Math.floor(g / 60)}:${String(Math.round(g % 60)).padStart(2, "0")}`;
    };
    ctx.textAlign = "center";
    for (const g of ticks) {
      const x = snapTo(X(f, g), dpr);
      ctx.beginPath();
      ctx.moveTo(x, h - 5);
      ctx.lineTo(x, h);
      ctx.stroke();
      if (X(f, g) > 12 && X(f, g) < L.pw - 18) ctx.fillText(text(g), x, h - 8);
    }
    ctx.textAlign = "left";
    ctx.fillText(dist ? "m" : !L.laid.axis.main.lap && span >= 90 ? "min" : "s", L.pw + 7, h - 8);
    hits.current = [];
    // Corner names and what each one gained.
    let lastR = -99;
    L.corners.forEach((c, i) => {
      const x = X(f, L.cornerX[i]!);
      if (x < -4 || x > L.pw + 4) return;
      const t = L.times?.[i];
      const sub = t === undefined ? "" : t === 0 ? "0.000" : gapText(t);
      ctx.font = ink.font(11, 600);
      const w1 = ctx.measureText(c.name).width;
      ctx.font = ink.font(ink.axis + 1, 500);
      const w = Math.max(w1, sub ? ctx.measureText(sub).width : 0);
      let l = Math.max(2, Math.min(L.pw - w - 2, x - w / 2));
      if (l < lastR + 6) l = lastR + 6;
      if (l + w > L.pw + L.gw - 4) return;
      lastR = l + w;
      const mid = l + w / 2;
      ctx.textAlign = "center";
      ctx.font = ink.font(11, 600);
      ctx.fillStyle = ink.ink;
      ctx.fillText(c.name, mid, 12);
      if (sub && !L.compact) {
        ctx.font = ink.font(ink.axis + 1, 500);
        ctx.fillStyle = t! < 0 ? ink.gain : t! > 0 ? ink.loss : ink.ink2;
        ctx.fillText(sub, mid, 26);
      }
      hits.current.push({ x: l - 3, w: w + 6, tip: c.name, run: () => moveTo(L.laid.axis.usOf(L.cornerX[i]!)) });
    });
    // Moments stand on the ruler.
    const m0 = L.laid.axis.main;
    const named = new Map(L.moments.map((m) => [m.us, m.name] as const));
    for (const d of L.view.datums) {
      if (d < m0.startUs || d > m0.endUs) continue;
      const x = X(f, L.laid.axis.xOf(d));
      if (x < -1 || x > L.pw + 1) continue;
      ctx.fillStyle = ink.ink;
      ctx.beginPath();
      ctx.moveTo(x, h);
      ctx.lineTo(x, h - 13);
      ctx.lineTo(x + 8, h - 10);
      ctx.lineTo(x, h - 7);
      ctx.fill();
      const name = [...named].find(([u]) => Math.abs(u - d) < 1)?.[1];
      hits.current.push({ x: x - 4, w: 16, tip: name ?? "Marker", run: () => moveTo(d) });
    }
    if (L.zoomed) {
      const len = L.laid.axis.len;
      ctx.fillStyle = ink.well2;
      ctx.fillRect(0, 0, L.pw, 3);
      ctx.fillStyle = ink.ink2;
      ctx.fillRect((L.x0 / len) * L.pw, 0, Math.max(6, ((L.x1 - L.x0) / len) * L.pw), 3);
    }
  }, []);

  /* ---- everything that follows the cursor, in one frame ---- */
  const nodes = useRef<{ v: HTMLElement[]; r: HTMLElement[]; d: HTMLElement[]; pos: HTMLElement | null; corner: HTMLElement | null }>({ v: [], r: [], d: [], pos: null, corner: null });
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    nodes.current = {
      v: [...el.querySelectorAll<HTMLElement>("[data-v]")], r: [...el.querySelectorAll<HTMLElement>("[data-r]")], d: [...el.querySelectorAll<HTMLElement>("[data-d]")],
      pos: el.querySelector("[data-pos]"), corner: el.querySelector("[data-corner]"),
    };
  });

  const frame = useCallback(() => {
    const L = live.current;
    const { axis, ref, compare } = L.laid;
    const us = readUs();
    const inside = us >= axis.main.startUs - 1 && us <= axis.main.endUs + 1;
    const x = axis.xOf(us);
    const refUs = ref ? ref.usOf(x) : 0;
    const refIn = ref && refUs >= ref.subject.startUs - 1 && refUs <= ref.subject.endUs + 1;
    const put = (n: HTMLElement, t: string) => { if (n.textContent !== t) n.textContent = t; };
    for (const n of nodes.current.v) {
      const id = n.dataset.v!;
      if (id === "delta") {
        const d = compare && inside && axis.main.dist ? compare.deltaAt(axis.mode === "distance" ? x : 0) : null;
        const dd = compare && inside ? (axis.mode === "distance" ? d : compare.deltaAt(metersOf(axis.main, us))) : null;
        put(n, dd === null ? "" : Math.abs(dd) < 0.0005 ? "0.000" : gapText(dd));
        n.style.color = dd === null || Math.abs(dd) < 0.0005 ? "" : dd < 0 ? "var(--nx-gain)" : "var(--nx-loss)";
        continue;
      }
      const c = colOf(axis.main.session.store, id);
      const v = c && inside ? valueAt(c, us) : null;
      put(n, c ? fmtValue(v, c.meta) : "");
      const bad = c && v !== null ? beyondLimit(c.source, v) : null;
      const cell = n.closest<HTMLElement>("[data-cell]");
      if (cell && (cell.dataset.bad ?? "") !== (bad ?? "") && n.dataset.first) cell.dataset.bad = bad ?? "";
    }
    for (const n of nodes.current.r) {
      const s = ref ? colOf(ref.subject.session.store, n.dataset.r!) : null;
      const mainCol = colOf(axis.main.session.store, n.dataset.r!);
      let t = "";
      if (s && refIn) {
        const raw = valueAt(s, refUs);
        const conv = mainCol ? seriesMap(s.unit, mainCol.unit) : (v: number) => v;
        if (raw !== null && conv) t = fmtValue(conv(raw), (mainCol ?? s).meta);
      }
      put(n, t);
    }
    for (const n of nodes.current.d) {
      const c = colOf(axis.main.session.store, n.dataset.d!);
      const s = ref ? colOf(ref.subject.session.store, n.dataset.d!) : null;
      const a = c && inside ? valueAt(c, us) : null;
      const b = s && refIn ? valueAt(s, refUs) : null;
      const conv = c && s ? seriesMap(s.unit, c.unit) : null;
      put(n, c && a !== null && b !== null && conv ? signedValue(a - conv(b), c.meta) : "");
    }
    if (nodes.current.pos) put(nodes.current.pos, inside ? (axis.mode === "distance" ? `${Math.round(x).toLocaleString("en-US")} m` : clockText(us - axis.main.startUs)) : "");
    if (nodes.current.corner) {
      const c = inside && axis.main.dist && L.corners.length ? cornerNear(L.corners, metersOf(axis.main, us) / axis.main.len, axis.main.len) : null;
      put(nodes.current.corner, c?.name ?? "");
    }
    const top = bodyRef.current?.scrollTop ?? 0;
    const got = fit(over.current, L.size.w, L.size.h);
    const rg = fit(rOver.current, L.pw + L.gw, L.rulerH);
    if (!got || !rg || !L.ink) return;
    const f: Frame = { ctx: got.ctx, ink: L.ink, laid: L.laid, x0: L.x0, x1: L.x1, pw: L.pw, dpr: got.dpr };
    const play = logs.cursor.get();
    const line = (u: number, thin: boolean) => {
      const px = X(f, axis.xOf(u));
      if (u < axis.main.startUs - 1 || u > axis.main.endUs + 1 || px < -0.5 || px > L.pw + 0.5) return null;
      got.ctx.strokeStyle = thin ? L.ink.ink2 : L.ink.ink;
      got.ctx.globalAlpha = thin ? 0.7 : 1;
      got.ctx.lineWidth = L.ink.sun ? 2 : 1;
      got.ctx.beginPath();
      const sx = L.cw + snapTo(px, got.dpr);
      got.ctx.moveTo(sx, 0);
      got.ctx.lineTo(sx, L.size.h);
      got.ctx.stroke();
      got.ctx.globalAlpha = 1;
      return px;
    };
    if (skimming() && Math.abs(play - us) > 1) line(play, true);
    const px = line(us, false);
    if (px !== null) {
      got.ctx.save();
      got.ctx.beginPath();
      got.ctx.rect(L.cw, 0, L.pw + 6, L.size.h);
      got.ctx.clip();
      const dot = (y: number, color: string, hollow: boolean) => {
        got.ctx.beginPath();
        got.ctx.arc(L.cw + px, y - top, hollow ? 3 : 3.5, 0, 7);
        got.ctx.lineWidth = hollow ? 1.25 : 2;
        got.ctx.strokeStyle = hollow ? color : L.ink.content;
        got.ctx.fillStyle = hollow ? L.ink.content : color;
        if (hollow) { got.ctx.fill(); got.ctx.stroke(); } else { got.ctx.stroke(); got.ctx.fill(); }
      };
      for (const r of L.rows) {
        if (r.y + r.h < top || r.y > top + L.size.h) continue;
        if (r.pane.kind === "delta") {
          if (compare && r.scales[0]) dot(r.scales[0].y(compare.deltaAt(metersOf(axis.main, us))), L.ink.ink, false);
          continue;
        }
        r.list.forEach((s, i) => {
          const sc = r.scales[i];
          if (!sc) return;
          if (s.ref && refIn) {
            const v = valueAt(s.ref.col, refUs);
            const m = s.main ? valueAt(s.main, us) : null;
            if (v !== null && (m === null || Math.abs(sc.y(s.ref.map(v)) - sc.y(m)) > 7)) dot(sc.y(s.ref.map(v)), ref!.subject.lap || r.list.length > 1 && r.pane.kind === "trace" ? L.ink.hue(s.id) : L.ink.glyph, true);
          }
          if (s.main) {
            const v = valueAt(s.main, us);
            if (v !== null) dot(sc.y(v), beyondLimit(s.main.source, v) === "alarm" ? L.ink.red : L.ink.hue(s.id), false);
          }
        });
      }
      got.ctx.restore();
      // The tab under the needle.
      const c = rg.ctx;
      const label = axis.mode === "distance" ? `${Math.round(x).toLocaleString("en-US")} m` : clockText(us - axis.main.startUs);
      c.font = L.ink.font(11, 600);
      const w = c.measureText(label).width + 12;
      const lx = Math.max(0, Math.min(L.pw + L.gw - w, px - w / 2));
      const y = L.rulerH - 19;
      c.fillStyle = L.ink.ink;
      c.beginPath();
      c.roundRect?.(lx, y, w, 15, 3);
      c.fill();
      c.beginPath();
      c.moveTo(px - 4, L.rulerH - 4.5);
      c.lineTo(px + 4, L.rulerH - 4.5);
      c.lineTo(px, L.rulerH);
      c.fill();
      c.fillStyle = L.ink.content;
      c.textBaseline = "middle";
      c.textAlign = "center";
      c.fillText(label, lx + w / 2, y + 8);
    }
  }, [bodyRef]);

  const raf = useRef(0);
  const ask = useCallback(() => {
    if (raf.current) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = 0;
      frame();
    });
  }, [frame]);
  useEffect(() => {
    const off = onRead(ask);
    return () => {
      off();
      cancelAnimationFrame(raf.current);
      raf.current = 0;
    };
  }, [ask]);
  useLayoutEffect(() => {
    drawBase();
    drawRuler();
    frame();
  });
  useEffect(() => {
    // The face may arrive after the first paint; text was measured without it.
    let on = true;
    void document.fonts?.ready.then(() => { if (on) { drawBase(); drawRuler(); frame(); } });
    return () => { on = false; };
  }, [drawBase, drawRuler, frame]);
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const onScroll = () => {
      drawBase();
      frame();
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [bodyRef, drawBase, frame]);
  useEffect(() => () => setSkim(null), []);

  /* ---- the pointer ---- */
  const usAtX = (clientX: number, el: Element): number => {
    const L = live.current;
    const r = el.getBoundingClientRect();
    const f = Math.max(0, Math.min(1, (clientX - r.left) / L.pw));
    return Math.round(L.laid.axis.usOf(L.x0 + f * (L.x1 - L.x0)));
  };
  const [sweep, setSweep] = useState<{ a: number; b: number } | null>(null);
  const drag = useRef<{ mode: "scrub" | "zoom"; at: number; x: number } | null>(null);

  const down = (e: RPointerEvent<HTMLElement>, ruler: boolean) => {
    if (e.button !== 0) return;
    const el = e.currentTarget;
    const us = usAtX(e.clientX, el);
    if (ruler) {
      const rx = e.clientX - el.getBoundingClientRect().left;
      const hit = hits.current.find((h) => rx >= h.x && rx <= h.x + h.w);
      if (hit && !e.shiftKey) return hit.run();
    }
    if (e.altKey && !e.shiftKey) return removeNearestMarker(us);
    el.setPointerCapture(e.pointerId);
    drag.current = { mode: ruler || e.shiftKey ? "zoom" : "scrub", at: us, x: e.clientX };
    setSkim(null);
    if (drag.current.mode === "scrub") {
      logs.cursor.emit(us);
      (document.activeElement as HTMLElement | null)?.blur?.();
    }
  };
  const move = (e: RPointerEvent<HTMLElement>, ruler: boolean) => {
    const us = usAtX(e.clientX, e.currentTarget);
    const d = drag.current;
    if (!d) {
      if (!ruler && ui.getState().skim && !logs.playback.playing && e.pointerType === "mouse" && e.buttons === 0) setSkim(us);
      return;
    }
    if (d.mode === "scrub") logs.cursor.emit(us);
    else if (Math.abs(e.clientX - d.x) > 4) {
      const r = e.currentTarget.getBoundingClientRect();
      setSweep({ a: Math.max(0, Math.min(d.x, e.clientX) - r.left), b: Math.min(live.current.pw, Math.max(d.x, e.clientX) - r.left) });
    }
  };
  const up = (e: RPointerEvent<HTMLElement>, ruler: boolean) => {
    const d = drag.current;
    drag.current = null;
    setSweep(null);
    if (!d || d.mode !== "zoom") return;
    const us = usAtX(e.clientX, e.currentTarget);
    if (Math.abs(e.clientX - d.x) > 4) zoomTo(d.at, us);
    else if (ruler) moveTo(us);
    else addMarker(us);
  };
  const wheel = useCallback((e: WheelEvent) => {
    const el = e.currentTarget as HTMLElement;
    const ruler = el.classList.contains("nx-logs-rc");
    if (e.ctrlKey || e.metaKey || (ruler && Math.abs(e.deltaY) > Math.abs(e.deltaX) && !e.shiftKey)) {
      e.preventDefault();
      const L = live.current;
      const r = el.getBoundingClientRect();
      const f = Math.max(0, Math.min(1, (e.clientX - r.left - (ruler ? 0 : L.cw)) / L.pw));
      zoomBy(Math.exp(Math.max(-60, Math.min(60, e.deltaY)) * 0.008), L.laid.axis.usOf(L.x0 + f * (L.x1 - L.x0)), true);
    } else if (logs.view.get().zoomRange && (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY))) {
      e.preventDefault();
      panBy((e.deltaX || e.deltaY) / Math.max(200, live.current.pw));
    }
  }, []);
  const rc = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const list = [bodyRef.current, rc.current];
    for (const el of list) el?.addEventListener("wheel", wheel, { passive: false });
    return () => { for (const el of list) el?.removeEventListener("wheel", wheel); };
  }, [wheel, bodyRef]);

  const plotMenu = (e: React.MouseEvent<HTMLElement>, p: Pane | null) => {
    const us = usAtX(e.clientX, e.currentTarget);
    const near = nearestMarker(us);
    openContextMenu(e, [
      { label: "Name this moment...", run: () => { moveTo(us); setUi({ naming: us }); } },
      { label: "Put a marker here", run: () => addMarker(us) },
      near !== null && { label: "Remove the marker", run: () => removeNearestMarker(us) },
      "-",
      { label: "Zoom out one step", keys: "u", why: logs.view.zoomStackDepth() ? null : "Nothing to go back to", run: () => logs.view.popZoom() },
      { label: "Show the whole lap", why: zoom ? null : "Nothing is zoomed", run: () => logs.view.resetZoom() },
      ...(p ? ["-" as const, ...paneMenu(p, layout, pair)] : []),
    ]);
  };

  /* ---- panes ---- */
  const beginMove = (e: RPointerEvent<HTMLElement>, r: Row) => {
    if (e.button !== 0 || (e.target as Element).closest("button")) return;
    setUi({ pane: r.pane.id, ...(ui.getState().panelTab !== "math" ? { panelTab: "channel" as const } : {}) });
    const el = e.currentTarget;
    const y0 = e.clientY;
    let on = false;
    let at = -1;
    const box = bodyRef.current!;
    const mv = (ev: PointerEvent) => {
      if (!on && Math.abs(ev.clientY - y0) < 5) return;
      if (!on) { on = true; el.setPointerCapture(ev.pointerId); setLift(r.pane.id); }
      const y = ev.clientY - box.getBoundingClientRect().top + box.scrollTop;
      const rows = live.current.rows;
      at = rows.findIndex((q) => y < q.y + q.h / 2);
      if (at < 0) at = rows.length;
      setDropAt(at);
    };
    const done = () => {
      el.removeEventListener("pointermove", mv);
      el.removeEventListener("pointerup", done);
      el.removeEventListener("pointercancel", done);
      setLift(null);
      setDropAt(null);
      if (!on || at < 0) return;
      const rows = live.current.rows;
      const before = layout.panes;
      const target = rows[at]?.pane.id;
      const from = before.findIndex((p) => p.id === r.pane.id);
      let to = target ? before.findIndex((p) => p.id === target) : before.length;
      if (to > from) to--;
      if (to !== from) {
        movePane(r.pane.id, to);
        did(`Moved ${paneName(r.pane, pair)}.`, () => movePane(r.pane.id, from));
      }
    };
    el.addEventListener("pointermove", mv);
    el.addEventListener("pointerup", done);
    el.addEventListener("pointercancel", done);
  };
  const beginSize = (e: RPointerEvent<HTMLElement>, r: Row) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const y0 = e.clientY;
    const k = r.h / Math.max(1, r.pane.h);
    const h0 = r.pane.h;
    const mv = (ev: PointerEvent) => patchPane(r.pane.id, (p) => ({ ...p, h: Math.round(Math.max(44, Math.min(900, h0 + (ev.clientY - y0) / k))) }));
    const done = () => {
      el.removeEventListener("pointermove", mv);
      el.removeEventListener("pointerup", done);
      el.removeEventListener("pointercancel", done);
    };
    el.addEventListener("pointermove", mv);
    el.addEventListener("pointerup", done);
    el.addEventListener("pointercancel", done);
  };
  const cellKeys = (e: React.KeyboardEvent<HTMLElement>, r: Row) => {
    if (e.target !== e.currentTarget) return;
    const ids = live.current.rows.map((q) => q.pane.id);
    const i = ids.indexOf(r.pane.id);
    const focus = (id: string | undefined) => {
      if (!id) return;
      setUi({ pane: id });
      root.current?.querySelector<HTMLElement>(`[data-cell="${CSS.escape(id)}"]`)?.focus({ preventScroll: false });
    };
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const d = e.key === "ArrowDown" ? 1 : -1;
      if (e.altKey) movePane(r.pane.id, layout.panes.findIndex((p) => p.id === r.pane.id) + d);
      else if (e.shiftKey) patchPane(r.pane.id, (p) => ({ ...p, h: Math.max(44, Math.min(900, p.h + d * 16)) }));
      else focus(ids[i + d]);
    } else if (e.key === "Delete" || e.key === "Backspace") removePane(r.pane.id, paneName(r.pane, pair));
    else if (e.key === "Enter") setUi({ pane: r.pane.id, panel: true, panelTab: "channel" });
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const refTag = laid.ref ? shortRunName(laid.ref.subject.session, sessions) : "";
  const refWord = laid.ref ? (laid.ref.subject.session.id === pair.run?.id ? "ref" : refTag) : "";
  const list = cx("nx-logs-strip", sun && "nx-logs-sunlight");

  return (
    <section ref={root} className={list} data-pane tabIndex={0} aria-label="Traces. Left and right move the cursor."
      style={{ ["--lg-cw" as string]: `${cw}px`, ["--lg-gw" as string]: `${gw}px`, ["--lg-rh" as string]: `${rulerH}px` }}>
      <div className="nx-logs-ruler">
        <div className="nx-logs-rl">
          <button type="button" className="nx-logs-pos" data-tip={main.lap ? `Distance from ${main.dist ? nameOfChannel(pair, main.dist.from) : "time only"}. Change` : "Time since the run began"} onClick={(e) => openMenu(e.currentTarget, axisMenu(pair))} aria-haspopup="menu">
            <span data-pos />
            <span data-corner className="nx-q nx-logs-cn" />
          </button>
          <span className="nx-logs-sp" />
          <ToolButton icon={IconZoomIn} label="Zoom in" tip="Zoom in at the cursor" onClick={() => zoomBy(0.5)} />
          <ToolButton icon={IconZoomOut} label="Zoom out" tip="Zoom out" keys="u" why={zoom ? null : "Nothing is zoomed"} onClick={() => zoomBy(2)} />
          <ToolButton icon={IconPlus} label="Add channel" tip="Add a channel" keys="a" onClick={(e) => openChannelSearch(e.currentTarget)} />
        </div>
        <div ref={rc} className="nx-logs-rc" data-no-window-drag
          onPointerDown={(e) => down(e, true)} onPointerMove={(e) => move(e, true)} onPointerUp={(e) => up(e, true)} onPointerCancel={(e) => up(e, true)}
          onDoubleClick={() => logs.view.resetZoom()} onContextMenu={(e) => plotMenu(e, null)}>
          <canvas ref={rBase} aria-hidden="true" />
          <canvas ref={rOver} aria-hidden="true" className="nx-logs-ov" />
          {sweep && <div className="nx-logs-sweep" style={{ left: sweep.a, width: sweep.b - sweep.a }} />}
          {zoom && !sweep && <span className="nx-logs-all" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}><Button small tip="All of it again" onClick={() => logs.view.resetZoom()}>{main.lap ? "Whole lap" : "Whole run"}</Button></span>}
        </div>
      </div>
      <div ref={bodyRef} className="nx-logs-body nx-scroll">
        <div className="nx-logs-in" style={{ height: Math.max(total.height, size.h) }}>
          <div className="nx-logs-canvases" style={{ height: size.h }}>
            <canvas ref={base} aria-hidden="true" />
            <canvas ref={over} aria-hidden="true" className="nx-logs-ov" />
          </div>
          {total.rows.map((r, i) => (
            <PaneRow key={r.pane.id} r={r} pair={pair} laid={laid} selected={selected === r.pane.id} lift={lift === r.pane.id}
              drop={dropAt === i ? "above" : dropAt === total.rows.length && i === total.rows.length - 1 ? "below" : null}
              refWord={refWord} hues={hues} layout={layout} mainName={pair.mainRef && pair.run ? pairName(pair.run, pair.mainRef.lapIndex, sessions) : ""}
              refName={pair.refRef && laid.ref ? pairName(laid.ref.subject.session, pair.refRef.lapIndex, sessions) : ""}
              onCellDown={(e) => beginMove(e, r)} onCellKeys={(e) => cellKeys(e, r)} onSize={(e) => beginSize(e, r)}
              plot={{
                onPointerDown: (e) => down(e, false), onPointerMove: (e) => move(e, false), onPointerUp: (e) => up(e, false), onPointerCancel: (e) => up(e, false),
                onPointerLeave: () => setSkim(null), onDoubleClick: () => logs.view.resetZoom(), onContextMenu: (e) => plotMenu(e, r.pane),
              }} />
          ))}
          {sweep && <div className="nx-logs-sweep" style={{ left: cw + sweep.a, width: sweep.b - sweep.a }} />}
        </div>
        {total.rows.length === 0 && <EmptyPanes />}
      </div>
      {picking && <span className="nx-sr" role="status">Click the track to set the start line. Escape cancels.</span>}
    </section>
  );
}

function EmptyPanes() {
  return (
    <div className="nx-logs-nopanes">
      <p>No channels in this layout.</p>
      <Button onClick={(e) => openChannelSearch(e.currentTarget)}>Add a channel...</Button>
    </div>
  );
}

type PlotHandlers = Pick<React.HTMLAttributes<HTMLDivElement>, "onPointerDown" | "onPointerMove" | "onPointerUp" | "onPointerCancel" | "onPointerLeave" | "onDoubleClick" | "onContextMenu">;

function PaneRow({ r, pair, laid, selected, lift, drop, refWord, hues, layout, refName, mainName, onCellDown, onCellKeys, onSize, plot }: {
  r: Row; pair: Pair; laid: Laid; selected: boolean; lift: boolean; drop: "above" | "below" | null; refWord: string; hues: ReturnType<typeof assignHues>; layout: Layout; refName: string; mainName: string;
  onCellDown: (e: RPointerEvent<HTMLElement>) => void; onCellKeys: (e: React.KeyboardEvent<HTMLElement>) => void; onSize: (e: RPointerEvent<HTMLElement>) => void; plot: PlotHandlers;
}) {
  const p = r.pane;
  const low = r.h < 72;
  const name = paneName(p, pair);
  const menu = (e: React.MouseEvent) => openContextMenu(e, paneMenu(p, layout, pair));
  // Two whole runs: the reference reads beside the value, with how far apart they are.
  const wholeRef = laid.ref && !laid.ref.subject.lap ? laid.ref.subject.session.label : null;
  const missing = p.kind === "trace" && !r.list.some((s) => s.main || s.ref);
  return (
    <div className={cx("nx-logs-pane", selected && "nx-on", lift && "nx-lift", drop && `nx-drop-${drop}`)} style={{ top: r.y, height: r.h }} data-t="chart">
      <div className={cx("nx-logs-cell", low && "nx-low", r.list.length > 1 && "nx-many")} data-cell={p.id} tabIndex={0} role="group" aria-label={`${name}${selected ? ", selected" : ""}`}
        onPointerDown={onCellDown} onKeyDown={onCellKeys} onContextMenu={menu} onFocus={(e) => e.target === e.currentTarget && e.currentTarget.matches(":focus-visible") && setUi({ pane: p.id })}>
        {p.kind === "delta" ? (
          <>
            <div className="nx-logs-nm"><i style={{ background: "var(--nx-ink)" }} /><span className="nx-cut">{refName ? `Delta to ${refName}` : "Delta"}</span></div>
            <div className="nx-logs-vl" data-t="cursor-readout"><b data-v="delta" className="nx-num" /><span className="nx-q">s</span>
              {laid.compare && !laid.compare.fair && <span className="nx-logs-rf" data-tip="The two laps are not the same length, so corner times are not shown.">{`${Math.round(Math.abs(laid.compare.scale - 1) * 100)} % apart`}</span>}
            </div>
          </>
        ) : p.kind === "widget" ? (
          <div className="nx-logs-nm"><span className="nx-cut" data-tip={name}>{name}</span><span className="nx-logs-sp" /><ToolButton icon={IconSettings} label={`Settings of ${name}`} tip="Settings" onClick={() => setUi({ pane: p.id, panel: true, panelTab: "channel" })} /></div>
        ) : p.kind === "row" ? (
          <div className="nx-logs-nm"><span className="nx-cut">Gauges</span><span className="nx-logs-sp" /><ToolButton icon={IconSettings} label="Settings of the gauges" tip="Settings" onClick={() => setUi({ pane: p.id, panel: true, panelTab: "channel" })} /></div>
        ) : p.kind === "lanes" ? (
          <>
            <div className="nx-logs-nm"><span className="nx-cut">{p.name}</span></div>
            {r.list.some((s) => s.main || s.ref) && <div className="nx-logs-lanes">
              {r.list.map((s) => (
                <div key={s.id} className="nx-logs-lane">
                  <i style={{ background: cssHue(hues.get(s.id) ?? "steer") }} />
                  <span>{cornerOf(s.id) ?? nameOfChannel(pair, s.id)}</span>
                  {s.main ? <><b data-v={s.id} className="nx-num" /><span className="nx-q nx-s12">{unitOf(s.main.source)}</span>{wholeRef && s.ref && <span className="nx-logs-rf nx-num" data-tip={`${wholeRef}, and main minus it`}><span data-r={s.id} /> <span data-d={s.id} className="nx-logs-rfp" /></span>}</> : <span className="nx-q nx-s12">Not in this run</span>}
                </div>
              ))}
            </div>}
          </>
        ) : (
          r.list.map((s, i) => (
            <div key={s.id} className="nx-logs-ch">
              <div className="nx-logs-nm"><i style={{ background: cssHue(hues.get(s.id) ?? "steer") }} /><span className="nx-cut" data-tip={nameOfChannel(pair, s.id)}>{nameOfChannel(pair, s.id)}</span></div>
              <div className="nx-logs-vl" data-t="cursor-readout">
                {s.main && <><b data-v={s.id} data-first={i === 0 ? "1" : undefined} className="nx-num" /><span className="nx-q">{unitOf(s.main.source)}</span></>}
                {wholeRef && s.ref && (low || r.list.length > 1) && <span className="nx-logs-rf nx-num" data-tip={`${wholeRef}, and main minus it`}><span data-r={s.id} /> <span data-d={s.id} className="nx-logs-rfp" /></span>}
                {laid.ref && !wholeRef && s.ref && <span className="nx-logs-rf">{refWord} <span data-r={s.id} className="nx-num" /></span>}
                {laid.ref && !s.ref && s.refUnit !== null && <span className="nx-logs-rf" data-tip={`The reference has it in ${s.refUnit || "another unit"}`}>{refWord} in {s.refUnit || "another unit"}</span>}
                {i === 0 && <span className="nx-logs-warn" aria-hidden="true"><Triangle /></span>}
              </div>
              {wholeRef && !low && r.list.length === 1 && s.refUnit === null && (
                <div className="nx-logs-rfl" data-t="ref-readout" data-tip={s.ref ? `${wholeRef}, and main minus it` : undefined}>
                  <i className="nx-logs-mr" aria-hidden="true" /><span className="nx-cut">{refWord}</span>
                  {s.ref ? <><span className="nx-num" data-r={s.id} /><span className="nx-num nx-logs-rfd" data-d={s.id} /></> : <span>does not have it</span>}
                </div>
              )}
            </div>
          ))
        )}
      </div>
      {p.kind === "widget" ? (
        <div className="nx-logs-hostbox" onContextMenu={menu}><HostedPane pane={p} pair={pair} /></div>
      ) : p.kind === "row" ? (
        <div className="nx-logs-hostbox nx-logs-rowbox" onContextMenu={menu}>
          {p.items.map((x) => (
            <div key={x.id} className="nx-logs-rowitem">
              <div className="nx-logs-rowcap nx-cut nx-q nx-s12" data-tip={x.title ?? hostedLabel(x, pair)}>{x.title ?? (hostedLabel(x, pair).split(", ").slice(1).join(", ") || widgetWord(x.type))}</div>
              <div className="nx-logs-rowhost"><HostedPane pane={x} pair={pair} /></div>
            </div>
          ))}
        </div>
      ) : (
        <div className="nx-logs-plot" data-no-window-drag {...plot}>
          {missing && (
            <div className="nx-logs-miss" onPointerDown={(e) => e.stopPropagation()}>
              <span className="nx-q">Not in this run</span>
              <Button small onClick={(e) => openChannelSearch(e.currentTarget, { replace: p.id, query: similarWords(p.channels[0]!) })}>Find similar</Button>
              <Button small onClick={() => removePane(p.id, name)}>Remove</Button>
            </div>
          )}
          {p.kind === "lanes" && !r.list.some((s) => s.main || s.ref) && (
            <div className="nx-logs-miss" onPointerDown={(e) => e.stopPropagation()}>
              <span className="nx-q">None of these are in this run</span>
              <Button small onClick={() => removePane(p.id, name)}>Remove</Button>
            </div>
          )}
        </div>
      )}
      <div className="nx-logs-rs" onPointerDown={onSize} aria-hidden="true" />
      <span className="nx-sr">{mainName}</span>
    </div>
  );
}

export const Triangle = ({ hollow }: { hollow?: boolean }) => (
  <svg width="13" height="13" viewBox="0 0 14 14" aria-hidden="true">
    <path d="M7 1.6 13.2 12.4H.8Z" fill={hollow ? "none" : "currentColor"} stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
    <path d="M7 5.4v3.4M7 10.3v.9" stroke={hollow ? "currentColor" : "var(--nx-content)"} strokeWidth="1.4" strokeLinecap="round" />
  </svg>
);

function marks(f: Frame, cornerX: readonly number[], datums: readonly number[], top: number, h: number, pair: Pair): void {
  const { ctx, ink, dpr, laid } = f;
  ctx.lineWidth = 1 / dpr;
  const v = (x: number, color: string, dash?: number[]) => {
    const px = X(f, x);
    if (px < 0 || px > f.pw) return;
    ctx.strokeStyle = color;
    if (dash) ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(snapTo(px, dpr), top);
    ctx.lineTo(snapTo(px, dpr), top + h);
    ctx.stroke();
    if (dash) ctx.setLineDash([]);
  };
  for (const x of cornerX) v(x, ink.line);
  const m = laid.axis.main;
  if (m.lap && m.dist) {
    const n = ui.getState().sectors;
    for (let i = 1; i < n; i++) v(laid.axis.xOf(usAtMeters(m, (m.len * i) / n)), ink.line2);
  } else if (!m.lap && pair.run?.laps) {
    for (const l of pair.run.laps.laps) if (l.startUs > m.startUs) v(laid.axis.xOf(l.startUs), ink.line2);
  }
  for (const d of datums) if (d >= m.startUs && d <= m.endUs) v(laid.axis.xOf(d), ink.ink2, [3, 3]);
}

const metersOf = (s: Subject, us: number): number => {
  if (!s.dist) return 0;
  const { us: t, m } = s.dist;
  if (us <= t[0]!) return m[0]!;
  if (us >= t[t.length - 1]!) return m[m.length - 1]!;
  const i = indexAt(t, us);
  const d = t[i + 1]! - t[i]!;
  return d > 0 ? m[i]! + ((m[i + 1]! - m[i]!) * (us - t[i]!)) / d : m[i]!;
};

/** `+120`, `-0.4`, `0`. */
export const signedValue = (d: number, m: Parameters<typeof fmtValue>[1]): string => { const t = fmtValue(d, m); return /[1-9]/.test(t) && d > 0 ? `+${t}` : t; };
const seriesMap = (from: string, to: string) => converter(from, to);

export function nameOfChannel(pair: Pair, id: string): string {
  const m = pair.run?.store.get(id) ?? logs.get().sessions.map((s) => s.store.get(id)).find((x) => x);
  return m ? channelName(m) : prettyId(id);
}
/** A channel nobody has: its id, readable. */
export const prettyId = (id: string): string => {
  const t = id.split(".").slice(-1)[0]!.replace(/_/g, " ").trim();
  return /^(aps|tps|rpm|map)$/i.test(t) ? t.toUpperCase() : t.replace(/\b(fl|fr|rl|rr)\b/gi, (x) => x.toUpperCase()).replace(/^./, (c) => c.toUpperCase());
};
const similarWords = (id: string): string => prettyId(id).split(" ")[0]!.toLowerCase();

export function paneName(p: Pane, pair: Pair): string {
  if (p.kind === "delta") return "Delta";
  if (p.kind === "lanes") return p.name;
  if (p.kind === "widget") return p.title ?? hostedLabel(p, pair);
  if (p.kind === "row") return p.items.map((x) => x.title ?? hostedLabel(x, pair)).join(", ");
  return p.channels.map((c) => nameOfChannel(pair, c)).join(", ");
}

export function paneMenu(p: Pane, layout: Layout, pair: Pair): MenuItem[] {
  const i = layout.panes.findIndex((x) => x.id === p.id);
  const at = () => document.querySelector(`[data-cell="${CSS.escape(p.id)}"]`) ?? document.body;
  return [
    (p.kind === "trace" || p.kind === "lanes") && { label: "Details", keys: "Enter", run: () => setUi({ pane: p.id, panel: true, panelTab: "channel" }) },
    (p.kind === "widget" || p.kind === "row") && { label: "Settings", keys: "Enter", run: () => setUi({ pane: p.id, panel: true, panelTab: "channel" }) },
    { label: "Add a channel below...", keys: "a", run: () => { setUi({ pane: p.id }); openChannelSearch(at()); } },
    p.kind === "trace" && p.channels.length < 4 && { label: "Lay a channel over it...", run: () => openChannelSearch(at(), { overlay: p.id }) },
    p.kind === "trace" && p.channels.length > 1 && { label: "One pane each", run: () => splitPane(p, layout) },
    p.kind === "trace" && (p.range || p.ranges) && { label: "Automatic scale", run: () => patchPane(p.id, (x) => { const { range: _r, ranges: _rs, ...rest } = x as Extract<Pane, { kind: "trace" }>; return rest; }, "Automatic scale.") },
    "-",
    { label: "Move up", keys: "Alt+ArrowUp", why: i > 0 ? null : "It is the first", run: () => movePane(p.id, i - 1) },
    { label: "Move down", keys: "Alt+ArrowDown", why: i < layout.panes.length - 1 ? null : "It is the last", run: () => movePane(p.id, i + 1) },
    { label: "Taller", keys: "Shift+ArrowDown", run: () => patchPane(p.id, (x) => ({ ...x, h: Math.min(900, x.h + 32) })) },
    { label: "Shorter", keys: "Shift+ArrowUp", run: () => patchPane(p.id, (x) => ({ ...x, h: Math.max(44, x.h - 32) })) },
    "-",
    { label: "Remove", keys: "Delete", run: () => removePane(p.id, paneName(p, pair)) },
  ];
}

function splitPane(p: Extract<Pane, { kind: "trace" }>, layout: Layout): void {
  const i = layout.panes.findIndex((x) => x.id === p.id);
  const parts: Pane[] = p.channels.map((c, k) => ({ id: k ? `${p.id}-${k}-${Date.now().toString(36)}` : p.id, kind: "trace", channels: [c], h: Math.max(64, Math.round(p.h / p.channels.length)), ...(p.ranges?.[c] ? { range: p.ranges[c] } : {}) }));
  setPanes([...layout.panes.slice(0, i), ...parts, ...layout.panes.slice(i + 1)], "One pane each.");
}

function axisMenu(pair: Pair): MenuItem[] {
  const a = ui.getState().axis;
  const noDist = !pair.main?.lap ? "The whole run is on screen" : !pair.main.dist ? "No channel here gives a speed" : null;
  return [
    { head: "Across" },
    { label: "Distance along the lap", checked: a === "distance" && !noDist, why: noDist, run: () => setUi({ axis: "distance" }) },
    { label: "Time", checked: a === "time" || !!noDist, run: () => setUi({ axis: "time" }) },
    "-",
    { label: "Skim with the pointer", checked: ui.getState().skim, run: () => setUi({ skim: !ui.getState().skim }) },
  ];
}

/* ---- markers ---- */

export function addMarker(us: number): void {
  const t = Math.round(us);
  logs.view.addDatum(t);
  did("Marker added.", () => logs.view.removeDatum(t));
}
function nearestMarker(us: number): number | null {
  const w = logs.view.get();
  const z = w.zoomRange ?? logs.current()?.store.extentUs();
  if (!z) return null;
  let best: number | null = null;
  for (const d of w.datums) if (best === null || Math.abs(d - us) < Math.abs(best - us)) best = d;
  const p = z.endUs - z.startUs;
  return best !== null && Math.abs(best - us) < p * 0.02 ? best : null;
}
function removeNearestMarker(us: number): void {
  const d = nearestMarker(us);
  if (d === null) return;
  logs.view.removeDatum(d);
  did("Marker removed.", () => logs.view.addDatum(d));
}
