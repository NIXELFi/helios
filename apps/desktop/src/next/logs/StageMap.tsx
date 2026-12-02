import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { IconChevronDown } from "@tabler/icons-react";
import { Button, Icon, openMenu, tokens, useSize, useThemeTick, type MenuItem } from "../kit";
import { logs } from "../../lib/logs/logs-store";
import { colOf, valueAt } from "./compute/column";
import { type Corner } from "./compute/corners";
import { gapRate, NEUTRAL, type Compare } from "./compute/compare";
import { cleanTrack, fitTrack, headingAt, nearest, posAt, toLatLon, type Fit, type Track } from "./compute/geo";
import { metersAt, speedIdOf, usAtMeters, type Subject } from "./compute/lap";
import { stats } from "./compute/range";
import { colorFont } from "./fonts";
import { cornersFor } from "./Traces";
import { channelName, lapTime, unitOf } from "./names";
import { lapName } from "./compute/lap";
import { did, moveTo, onRead, readUs, setMain, setUi, ui, useUi, useViewState, type MapColor, type Pair } from "./model";
import { useMoments } from "./moments";
import type { Laid } from "./plot";
import type { LapDetectionConfig } from "@helios/lib";

const T = ["content", "ink", "ink2", "glyph", "gain", "loss", "red", "line2", "well2", "tr-brake", "tr-aps", "stage-flat"] as const;

export function mix(dark: boolean, t: number): string {
  const r = dark ? [[52, 70, 98], [95, 150, 220], [208, 230, 255]] : [[196, 214, 236], [74, 134, 208], [10, 58, 128]];
  const x = Math.max(0, Math.min(1, t)) * 2;
  const i = Math.min(1, Math.floor(x));
  const f = x - i;
  return `rgb(${[0, 1, 2].map((k) => Math.round(r[i]![k]! + (r[i + 1]![k]! - r[i]![k]!) * f)).join()})`;
}

/** The lap whose path is drawn: the main one, else the best, else the whole run. */
function pathOf(main: Subject): Track | null {
  return cleanTrack(main.session, main.startUs, main.endUs);
}

export function startLineAt(run: Subject["session"], track: Track, x: number, y: number): { cfg: LapDetectionConfig } | null {
  const n = nearest(track, x, y);
  if (!n) return null;
  const p = toLatLon(track, track.x[n.i]!, track.y[n.i]!);
  const g = run.lapConfig.gpsLine;
  return {
    cfg: {
      ...run.lapConfig,
      mode: "gps_line",
      gpsLine: { latChannelId: g?.latChannelId ?? "gps.lat", lonChannelId: g?.lonChannelId ?? "gps.lon", centerLat: p.lat, centerLon: p.lon, radiusM: g?.radiusM && g.radiusM <= 60 ? g.radiusM : 20, headingDeg: Math.round(headingAt(track, n.i)) },
      speedChannelId: run.lapConfig.speedChannelId ?? speedIdOf(run),
    },
  };
}

export function StageMap({ pair, laid }: { pair: Pair; laid: Laid | null }) {
  const [box, size] = useSize<HTMLDivElement>();
  const base = useRef<HTMLCanvasElement>(null);
  const over = useRef<HTMLCanvasElement>(null);
  const tick = useThemeTick();
  const color = useUi((s) => s.mapColor);
  const labels = useUi((s) => s.mapLabels);
  const picking = useUi((s) => s.picking);
  const sectors = useUi((s) => s.sectors);
  const view = useViewState();
  const moments = useMoments(pair.run?.id ?? null);
  const main = pair.main;
  const run = pair.run;
  const whole = useMemo(() => (run ? cleanTrack(run) : null), [run, run?.store.revision]);
  const path = useMemo(() => (main ? pathOf(main) : null), [main]);
  const mode: MapColor = color === "gap" && !(laid?.compare && laid.compare.fair) ? "speed" : color;
  const corners = useMemo(() => (main?.lap && main.dist ? cornersFor(main) : []), [main]);
  // The frame of the map is the whole run's, so it does not jump from lap to lap.
  const frame = useMemo(() => (picking ? whole : path && main?.lap ? path : whole), [whole, path, main, picking]);
  const fitRef = useRef<Fit | null>(null);
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const bed = Math.max(8, Math.min(15, size.w / 38));

  const canvas = (c: HTMLCanvasElement | null) => {
    if (!c || !size.w || !size.h) return null;
    const dpr = window.devicePixelRatio || 1;
    const W = Math.round(size.w * dpr), H = Math.round(size.h * dpr);
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; c.style.width = `${size.w}px`; c.style.height = `${size.h}px`; }
    const ctx = c.getContext("2d");
    ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx?.clearRect(0, 0, size.w, size.h);
    return ctx;
  };

  useEffect(() => {
    const ctx = canvas(base.current);
    if (!ctx || !run || !frame) { fitRef.current = null; return; }
    const t = tokens(box.current, T);
    const dark = document.documentElement.dataset.theme === "dark";
    const fit = fitTrack(frame, size.w, size.h, { l: 40, r: 40, t: 24, b: 34 });
    fitRef.current = fit;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    const line = (tr: Track, a = 0, b = tr.us.length) => {
      ctx.beginPath();
      let pen = false;
      for (let i = a; i < b; i++) {
        if (i > a && tr.us[i]! - tr.us[i - 1]! > 5e6) pen = false;
        const x = fit.X(tr.x[i]!), y = fit.Y(tr.y[i]!);
        if (pen) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
        pen = true;
      }
    };
    const showPath = path && !picking;
    if (!showPath || !main?.lap) {
      const tr = whole!;
      line(tr);
      ctx.lineWidth = bed * 0.62;
      ctx.strokeStyle = dark ? "#57504A" : "#FFFFFF";
      ctx.stroke();
      line(tr);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = t.glyph;
      ctx.stroke();
    } else {
      line(path);
      const closes = Math.hypot(path.x[0]! - path.x[path.x.length - 1]!, path.y[0]! - path.y[path.y.length - 1]!) < 25;
      if (closes) ctx.lineTo(fit.X(path.x[0]!), fit.Y(path.y[0]!));
      ctx.lineWidth = bed + 2;
      ctx.strokeStyle = dark ? "rgba(0,0,0,.28)" : "rgba(120,104,90,.28)";
      ctx.stroke();
      ctx.lineWidth = bed;
      ctx.strokeStyle = dark ? "#57504A" : "#FFFFFF";
      ctx.stroke();
      paint(ctx, t, dark, fit, path, main, laid?.compare ?? null, mode, bed, view.zoomRange);
      const at = (f: number) => posAt(whole!, usAtMeters(main, f * main.len));
      const across = (f: number, len: number, w: number, c: string) => {
        const p = at(f);
        const a = at(Math.max(0, f - 0.004)), b = at(Math.min(1, f + 0.004));
        if (!p || !a || !b) return;
        const dx = fit.X(b.x) - fit.X(a.x), dy = fit.Y(b.y) - fit.Y(a.y);
        const l = Math.hypot(dx, dy) || 1;
        ctx.beginPath();
        ctx.moveTo(fit.X(p.x) - (dy / l) * len, fit.Y(p.y) + (dx / l) * len);
        ctx.lineTo(fit.X(p.x) + (dy / l) * len, fit.Y(p.y) - (dx / l) * len);
        ctx.lineCap = "butt";
        ctx.lineWidth = w;
        ctx.strokeStyle = c;
        ctx.stroke();
        ctx.lineCap = "round";
      };
      if (main.dist) {
        for (let i = 1; i < sectors; i++) across(i / sectors, bed * 0.62, 1.5, t.ink2);
        across(0, bed * 0.85, 3, t.ink);
        if (labels) cornerLabels(ctx, t.ink2, colorFont(), fit, path, corners, at, bed, size.h);
      }
      for (const d of view.datums) {
        if (d < main.startUs || d > main.endUs) continue;
        const p = posAt(whole!, d);
        if (!p) continue;
        ctx.beginPath();
        ctx.arc(fit.X(p.x), fit.Y(p.y), 3.5, 0, 7);
        ctx.fillStyle = t.content;
        ctx.strokeStyle = t.ink;
        ctx.lineWidth = 1.5;
        ctx.fill();
        ctx.stroke();
      }
    }
    if (picking) {
      const g = run.lapConfig.gpsLine;
      if (g && Number.isFinite(g.centerLat)) {
        const k = Math.cos((whole!.lat0 * Math.PI) / 180) * 111_320;
        const x = fit.X((g.centerLon - whole!.lon0) * k), y = fit.Y((g.centerLat - whole!.lat0) * 111_320);
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = t.ink2;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(x, y, Math.max(4, Math.min(60, g.radiusM * fit.k)), 0, 7);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (hover) {
        const n = nearest(whole!, fit.ix(hover.x), fit.iy(hover.y));
        if (n) {
          const h = (headingAt(whole!, n.i) * Math.PI) / 180;
          const x = fit.X(whole!.x[n.i]!), y = fit.Y(whole!.y[n.i]!), L = bed;
          ctx.beginPath();
          ctx.moveTo(x - Math.cos(h) * L, y - Math.sin(h) * L);
          ctx.lineTo(x + Math.cos(h) * L, y + Math.sin(h) * L);
          ctx.lineWidth = 3;
          ctx.strokeStyle = t.ink;
          ctx.stroke();
        }
      }
    }
  });

  const drawOver = useCallback(() => {
    const ctx = canvas(over.current);
    const fit = fitRef.current;
    if (!ctx || !fit || !main || picking) return;
    const t = tokens(box.current, ["ink", "content", "glyph"]);
    const us = readUs();
    const dot = (tr: Track | null, u: number, r: number, fill: string, hollow: boolean) => {
      const p = tr && posAt(tr, u);
      if (!p) return;
      ctx.beginPath();
      ctx.arc(fit.X(p.x), fit.Y(p.y), r, 0, 7);
      ctx.fillStyle = hollow ? t.content : fill;
      ctx.strokeStyle = hollow ? fill : t.content;
      ctx.lineWidth = hollow ? 1.5 : 3;
      ctx.stroke();
      ctx.fill();
    };
    // Each run measures its position from its own first fix, and another whole run is nowhere near at the same time.
    if (laid?.ref?.subject.lap && us >= main.startUs && us <= main.endUs) dot(cleanTrack(laid.ref.subject.session), laid.ref.usOf(laid.axis.xOf(us)), 4, t.glyph, true);
    dot(whole, us, 6.5, t.ink, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [main, laid, whole, picking, size.w, size.h, tick, frame]);
  useEffect(() => {
    drawOver();
    let raf = 0;
    const off = onRead(() => {
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; drawOver(); });
    });
    return () => { off(); cancelAnimationFrame(raf); };
  }, [drawOver]);
  useEffect(() => { drawOver(); });

  const at = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const scrub = (e: React.PointerEvent) => {
    const fit = fitRef.current;
    if (!fit || !whole || !main) return;
    const p = at(e);
    const n = nearest(whole, fit.ix(p.x), fit.iy(p.y), main.startUs, main.endUs);
    if (n && n.d * fit.k < 40) moveTo(n.us);
  };

  if (!run || !whole) return <NoPosition pair={pair} box={box} />;
  return (
    <div ref={box} className={`nx-logs-map nx-stage${picking ? " nx-hot" : ""}`} data-no-window-drag
      role="group" aria-label={picking ? "Track. Click to set the start line." : `Track${main?.lap ? `, ${lapName(run.laps?.laps ?? [], pair.mainRef?.lapIndex ?? -1)}` : ""}`}
      onPointerDown={(e) => {
        if (e.button !== 0 || (e.target as Element).closest("button")) return;
        const fit = fitRef.current;
        if (!fit) return;
        if (picking) {
          const p = at(e);
          pickStartLine(run, whole, fit.ix(p.x), fit.iy(p.y));
          return;
        }
        e.currentTarget.setPointerCapture(e.pointerId);
        scrub(e);
      }}
      onPointerMove={(e) => {
        if (picking) setHover(at(e));
        else if (e.buttons & 1 && e.currentTarget.hasPointerCapture(e.pointerId)) scrub(e);
      }}
      onPointerLeave={() => setHover(null)}
      onContextMenu={(e) => {
        e.preventDefault();
        openMenu({ x: e.clientX, y: e.clientY }, colorMenu(pair, laid));
      }}>
      <canvas ref={base} aria-hidden="true" />
      <canvas ref={over} aria-hidden="true" className="nx-logs-ov" />
      {picking ? (
        <div className="nx-logs-pick">
          <span>Click the track where the line is. It counts cars going the way this one went.</span>
          <Button small onClick={() => setUi({ picking: false })}>Cancel</Button>
        </div>
      ) : (
        <div className="nx-logs-key">
          {main?.lap && (mode === "gap" ? (
            <><span className="nx-logs-sw"><i style={{ background: "var(--nx-gain)" }} />faster</span><span className="nx-logs-sw"><i style={{ background: "var(--nx-loss)" }} />slower</span></>
          ) : mode === "pedals" ? (
            <><span className="nx-logs-sw"><i style={{ background: "var(--nx-tr-brake)" }} />brake</span><span className="nx-logs-sw"><i style={{ background: "var(--nx-tr-aps)" }} />accelerator pedal</span></>
          ) : <ScaleKey main={main} mode={mode} />)}
          {!main?.lap && <span>Whole run</span>}
          <button type="button" className="nx-tb nx-logs-tbs" aria-haspopup="menu" aria-label="Color the track by" data-tip="Color the track by" onClick={(e) => openMenu(e.currentTarget, colorMenu(pair, laid))}><Icon as={IconChevronDown} size={14} /></button>
        </div>
      )}
      {moments.length > 0 && <span className="nx-sr">{moments.length === 1 ? "1 moment" : `${moments.length} moments`}</span>}
    </div>
  );
}

export function pickStartLine(run: Subject["session"], track: Track, x: number, y: number): void {
  const got = startLineAt(run, track, x, y);
  if (!got) return;
  const before = run.lapConfig;
  const sel = logs.lapSelection.get();
  logs.setLapConfig(run.id, got.cfg);
  setUi({ picking: false, whole: false });
  did("Start line set.", () => { logs.setLapConfig(run.id, before); logs.setLapsQuietly(sel); });
}

const modeChannel = (main: Subject, mode: MapColor): string | undefined => (typeof mode === "object" ? mode.channel : speedIdOf(main.session));

function ScaleKey({ main, mode }: { main: Subject | null; mode: MapColor }) {
  const id = main ? modeChannel(main, mode) : undefined;
  const c = main && id ? colOf(main.session.store, id) : null;
  if (!main || !c) return <span>One color, no {typeof mode === "object" ? "such channel" : "speed"}</span>;
  const s = stats(c, main.startUs, main.endUs);
  return (
    <>
      <span className="nx-num">{Math.round(s.p1).toLocaleString("en-US")}</span>
      <i className="nx-logs-ramp" />
      <span className="nx-num">{Math.round(s.p99).toLocaleString("en-US")} {unitOf(c.source)}</span>
    </>
  );
}

function colorMenu(pair: Pair, laid: Laid | null): MenuItem[] {
  const c = uiColor();
  const why = !laid?.compare ? "Needs a reference lap" : !laid.compare.fair ? "The two laps are not the same length" : null;
  const has = (id: string) => !!pair.run && !!colOf(pair.run.store, id);
  return [
    { head: "Color the track by" },
    { label: "Gap to the reference", checked: c === "gap", why, run: () => setUi({ mapColor: "gap" }) },
    { label: "Speed", checked: c === "speed", run: () => setUi({ mapColor: "speed" }) },
    { label: "Brake and pedal", checked: c === "pedals", why: has("engine.aps") || has("brake.front_pressure") ? null : "Neither is in this run", run: () => setUi({ mapColor: "pedals" }) },
    { label: "Another channel", items: (pair.run?.store.list() ?? []).slice(0, 60).map((m) => ({ label: channelName(m), checked: typeof c === "object" && c.channel === m.id, run: () => setUi({ mapColor: { channel: m.id } }) })) },
    "-",
    { label: "Corner names", checked: uiLabels(), run: () => setUi({ mapLabels: !uiLabels() }) },
    { label: "Set the start line...", run: () => setUi({ picking: true }) },
  ];
}
const uiColor = () => ui.getState().mapColor;
const uiLabels = () => ui.getState().mapLabels;

function paint(ctx: CanvasRenderingContext2D, t: Record<(typeof T)[number], string>, dark: boolean, fit: Fit, path: Track, main: Subject, compare: Compare | null, mode: MapColor, bed: number, zoom: { startUs: number; endUs: number } | null): void {
  const n = path.us.length;
  const rate = mode === "gap" && compare ? gapRate(compare) : null;
  const chId = modeChannel(main, mode);
  const col = chId ? colOf(main.session.store, chId) : null;
  const st = col ? stats(col, main.startUs, main.endUs) : null;
  const br = colOf(main.session.store, "brake.front_pressure");
  const aps = colOf(main.session.store, "engine.aps");
  const brMax = br ? Math.max(1, stats(br, main.startUs, main.endUs).p99) : 1;
  // Many fixes a second: a few per stroke is all the eye can tell.
  const step = Math.max(1, Math.round(n / 420));
  for (let i = 0; i < n - 1; i += step) {
    const j = Math.min(n - 1, i + step);
    if (path.us[j]! - path.us[i]! > 5e6) continue;
    const us = (path.us[i]! + path.us[j]!) / 2;
    let color = t.glyph;
    let w = bed * 0.22;
    if (rate) {
      const r = rate(metersAt(main, us));
      const g = Math.abs(r);
      color = g < NEUTRAL ? t.glyph : r < 0 ? t.gain : t.loss;
      w = g < NEUTRAL ? Math.max(1.5, bed * 0.16) : Math.min(bed * 0.74, bed * (0.24 + g * 150));
    } else if (mode === "pedals") {
      const b = br ? (valueAt(br, us) ?? 0) / brMax : 0;
      const a = aps ? (valueAt(aps, us) ?? 0) / 100 : 0;
      if (b > 0.03) { color = t["tr-brake"]; w = bed * (0.2 + 0.5 * Math.min(1, b)); }
      else if (a > 0.04) { color = t["tr-aps"]; w = bed * (0.14 + 0.5 * Math.min(1, a)); }
      else w = 1.5;
    } else if (col && st) {
      const v = valueAt(col, us);
      if (v !== null) { color = mix(dark, (v - st.p1) / Math.max(1e-9, st.p99 - st.p1)); w = bed * 0.62; }
    }
    const inside = !zoom || (us >= zoom.startUs && us <= zoom.endUs);
    ctx.globalAlpha = inside ? 1 : 0.22;
    ctx.lineCap = inside ? "round" : "butt";
    ctx.beginPath();
    ctx.moveTo(fit.X(path.x[i]!), fit.Y(path.y[i]!));
    for (let k = i + 1; k <= j; k++) ctx.lineTo(fit.X(path.x[k]!), fit.Y(path.y[k]!));
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.lineCap = "round";
}

/** Outside the track, each on the side that has more room. */
function cornerLabels(ctx: CanvasRenderingContext2D, color: string, font: (px: number, w?: number) => string, fit: Fit, path: Track, corners: readonly Corner[], at: (f: number) => { x: number; y: number } | null, bed: number, h: number): void {
  ctx.font = font(11, 600);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = color;
  const taken: { x: number; y: number }[] = [];
  const stride = Math.max(1, Math.floor(path.x.length / 300));
  for (const c of corners) {
    const p = at(c.at);
    const a = at(Math.max(0, c.at - 0.006)), b = at(Math.min(1, c.at + 0.006));
    if (!p || !a || !b) continue;
    const dx = fit.X(b.x) - fit.X(a.x), dy = fit.Y(b.y) - fit.Y(a.y);
    const l = Math.hypot(dx, dy) || 1;
    let best: { x: number; y: number; d: number } | null = null;
    for (const s of [1, -1]) {
      const x = fit.X(p.x) + (s * -dy / l) * (bed / 2 + 13), y = fit.Y(p.y) + (s * dx / l) * (bed / 2 + 11);
      let d = 1e9;
      for (let i = 0; i < path.x.length; i += stride) d = Math.min(d, Math.hypot(fit.X(path.x[i]!) - x, fit.Y(path.y[i]!) - y));
      for (const q of taken) d = Math.min(d, Math.hypot(q.x - x, q.y - y) * 0.6);
      d += Math.abs(y - h / 2) * 0.02;
      if (!best || d > best.d) best = { x, y, d };
    }
    if (!best || best.d < 5) continue;
    taken.push(best);
    ctx.fillText(c.name, best.x, best.y);
  }
}

/** No GPS: the laps along their time. */
function NoPosition({ pair, box }: { pair: Pair; box: React.RefObject<HTMLDivElement> }) {
  const laps = pair.run?.laps?.laps ?? [];
  const ext = pair.run?.store.extentUs();
  const total = ext ? ext.endUs - ext.startUs : 0;
  return (
    <div ref={box} className="nx-logs-map nx-stage nx-logs-nopos">
      <p className="nx-q">No position in this run</p>
      {laps.length > 1 && total > 0 && (
        <div className="nx-logs-lapbar" role="group" aria-label="Laps along the run">
          {laps.map((l, i) => (
            <button key={i} type="button" style={{ flexGrow: Math.max(0.5, ((l.endUs - l.startUs) / total) * 100) }} className={`${l.trusted ? "" : "nx-dim"}${pair.mainRef?.lapIndex === i ? " nx-on" : ""}`}
              data-tip={`${lapName(laps, i)}, ${lapTime(l.durationS)}`} aria-label={`${lapName(laps, i)}, ${lapTime(l.durationS)}`}
              onClick={() => pair.run && setMain({ sessionId: pair.run.id, lapIndex: i })} />
          ))}
        </div>
      )}
      {laps.length <= 1 && <p className="nx-q nx-s12">No laps either. Set how laps are found in the run's details.</p>}
    </div>
  );
}

/** 96 wide, in the lap line when the stage is folded. */
export function MiniMap({ pair }: { pair: Pair }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const tick = useThemeTick();
  const main = pair.main;
  const track = useMemo(() => (main ? cleanTrack(main.session, main.startUs, main.endUs) : null), [main]);
  useEffect(() => {
    const draw = () => {
      const c = ref.current;
      if (!c || !track) return;
      const dpr = window.devicePixelRatio || 1;
      c.width = Math.round(96 * dpr);
      c.height = Math.round(34 * dpr);
      const ctx = c.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const t = tokens(c, ["ink", "ink2", "content"]);
      const fit = fitTrack(track, 96, 34, { l: 8, r: 8, t: 4, b: 4 });
      ctx.beginPath();
      const st = Math.max(1, Math.floor(track.x.length / 400));
      for (let i = 0; i < track.x.length; i += st) { const x = fit.X(track.x[i]!), y = fit.Y(track.y[i]!); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); }
      ctx.strokeStyle = t.ink2;
      ctx.lineWidth = 2;
      ctx.lineJoin = "round";
      ctx.stroke();
      const p = posAt(track, readUs());
      if (p) {
        ctx.beginPath();
        ctx.arc(fit.X(p.x), fit.Y(p.y), 4, 0, 7);
        ctx.fillStyle = t.ink;
        ctx.strokeStyle = t.content;
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fill();
      }
    };
    draw();
    let raf = 0;
    const off = onRead(() => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); }); });
    return () => { off(); cancelAnimationFrame(raf); };
  }, [track, tick]);
  if (!track) return null;
  return <canvas ref={ref} style={{ width: 96, height: 34 }} aria-hidden="true" />;
}

