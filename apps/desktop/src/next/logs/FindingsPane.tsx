import { useEffect, useMemo, useRef } from "react";
import { cx, gapText, tokens, useSize, useThemeTick } from "../kit";
import { useLogs } from "../../lib/logs/logs-store";
import { colOf, valueAt, type Col } from "./compute/column";
import { findingsOf, type Finding, type Findings, type LimitState } from "./compute/findings";
import { cornerTimes, slowestPerCorner } from "./compute/corners";
import { speedIdOf } from "./compute/lap";
import { stats } from "./compute/range";
import { fitTrack, cleanTrack } from "./compute/geo";
import { Triangle, cornersFor, nameOfChannel } from "./Traces";
import { fmtValue, unitOf } from "./names";
import { hueOf, tokenHue, HUES } from "./hues";
import type { Laid } from "./plot";
import { jumpTo, moveTo, onRead, readUs, addPane, currentLayout, setUi, useUi, type Pair, type StageTab } from "./model";
import { paneId } from "./layouts";
import { colorFont } from "./fonts";
import { useMoments } from "./moments";
import { alpha } from "./plot";
import { openMath } from "./MathPanel";

export function useFindings(pair: Pair): Findings | null {
  const errors = useLogs((s) => (pair.run ? s.mathErrors.get(pair.run.id) : undefined));
  const run = pair.run;
  return useMemo(() => (run ? findingsOf(run, errors, { list: cornersFor(pair.main) }) : null), [run, errors, run?.store.revision, pair.main]);
}

export const limitsWords = (f: Findings): string =>
  f.limits.length === 0 && f.unconfirmed.length === 0 ? "No limits for these channels." : `${f.limits.length} ${f.limits.length === 1 ? "limit" : "limits"} checked`;

export function FindingsPane({ pair, laid, tabs = true }: { pair: Pair; laid: Laid | null; tabs?: boolean }) {
  const tab = useUi((s) => s.tab);
  const f = useFindings(pair);
  const moments = useMoments(pair.run?.id ?? null);
  const hasGG = !!pair.run && !!colOf(pair.run.store, "imu.lat_g") && !!colOf(pair.run.store, "imu.long_g");
  const wide = useSizeWide();
  const n = (f?.list.length ?? 0);
  const shown: StageTab = tab === "gg" && (!hasGG || wide) ? "findings" : tab === "corners" && !pair.main?.lap ? "findings" : tab;
  return (
    <aside className="nx-logs-findp" aria-label="Findings">
      {tabs && (
        <div className="nx-logs-tabs" role="tablist" aria-label="Findings">
          <TabBtn id="findings" cur={shown}>{n ? `Findings ${n}` : "Findings"}</TabBtn>
          {pair.main?.lap && <TabBtn id="corners" cur={shown}>Corners</TabBtn>}
          {hasGG && !wide && <TabBtn id="gg" cur={shown}>G-G</TabBtn>}
        </div>
      )}
      {shown === "corners" ? <CornersTable pair={pair} laid={laid} /> : shown === "gg" ? <GG pair={pair} laid={laid} /> : (
        <div className="nx-logs-fl nx-scroll">
          {f?.list.map((x) => <FindingRow key={x.id} x={x} pair={pair} />)}
          {moments.map((m) => (
            <button key={m.us} type="button" className="nx-logs-f" onClick={() => jumpTo(m.us)}>
              <span className="nx-logs-th nx-logs-flag" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 14 14"><path d="M3 13V1.5l8 3-8 3" fill="currentColor" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" /></svg></span>
              <span className="nx-logs-ft"><span className="nx-cut">{m.name}</span><span className="nx-q nx-s12">Named moment</span></span>
            </button>
          ))}
          {f && (f.limits.length > 0 || !f.unconfirmed.length) && <p className="nx-logs-chk">{limitsWords(f)}{f.unconfirmed.length ? `, ${f.unconfirmed.length} not` : ""}</p>}
        </div>
      )}
    </aside>
  );
}

function useSizeWide(): boolean {
  return typeof window !== "undefined" && window.innerWidth >= 1700;
}

const TabBtn = ({ id, cur, children }: { id: StageTab; cur: StageTab; children: React.ReactNode }) => (
  <button type="button" role="tab" aria-selected={cur === id} tabIndex={cur === id ? 0 : -1} onClick={() => setUi({ tab: id })}
    onKeyDown={(e) => {
      const d = e.key === "ArrowRight" ? "nextElementSibling" : e.key === "ArrowLeft" ? "previousElementSibling" : null;
      const n = d && (e.currentTarget[d] as HTMLElement | null);
      if (!n) return;
      e.preventDefault();
      e.stopPropagation();
      n.click();
      n.focus();
    }}>{children}</button>
);

function FindingRow({ x, pair }: { x: Finding; pair: Pair }) {
  const sel = useUi((s) => s.finding === x.id);
  return (
    <button type="button" className={cx("nx-logs-f", sel && "nx-sel")} aria-current={sel ? "true" : undefined}
      onClick={() => {
        setUi({ finding: x.id });
        if (x.kind === "math" && x.channelId) return openMath(x.channelId);
        if (x.us !== undefined) jumpTo(x.us, x.lapIndex);
        if (x.channelId && x.kind !== "math") {
          // Show the channel it is about; take it away again with Undo.
          const has = currentLayout().panes.some((p) => (p.kind === "trace" || p.kind === "lanes") && p.channels.includes(x.channelId!));
          if (!has && pair.run && colOf(pair.run.store, x.channelId)) addPane({ id: paneId(), kind: "trace", channels: [x.channelId], h: 84 }, `Added ${nameOfChannel(pair, x.channelId)}.`);
          else {
            const p = currentLayout().panes.find((q) => q.kind === "trace" && q.channels.includes(x.channelId!));
            if (p) {
              setUi({ pane: p.id });
              document.querySelector(`[data-cell="${CSS.escape(p.id)}"]`)?.scrollIntoView({ block: "nearest" });
            }
          }
        }
      }}>
      <Thumb x={x} pair={pair} />
      <span className="nx-logs-ft">
        <span className={cx(x.red && "nx-danger", "nx-b5")}>{x.kind === "limit" && <Triangle hollow={!x.red} />}<span>{x.title}</span></span>
        <span className="nx-q nx-s12">{x.text}</span>
      </span>
    </button>
  );
}

/** The evidence, drawn from the run. */
function Thumb({ x, pair }: { x: Finding; pair: Pair }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const tick = useThemeTick();
  useEffect(() => {
    const c = ref.current;
    const run = pair.run;
    if (!c || !run) return;
    const w = 72, h = 46, dpr = window.devicePixelRatio || 1;
    c.width = w * dpr;
    c.height = h * dpr;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const t = tokens(c, ["ink2", "red", "line", "glyph", ...HUES.map(tokenHue)]) as Record<string, string>;
    if (x.kind === "gps") {
      const tr = cleanTrack(run, x.to, (x.to ?? 0) + 90e6);
      if (!tr) return;
      const f = fitTrack(tr, w, h, { l: 9, r: 9, t: 7, b: 7 });
      ctx.beginPath();
      for (let i = 0; i < tr.x.length; i++) { const X = f.X(tr.x[i]!), Y = f.Y(tr.y[i]!); if (i) ctx.lineTo(X, Y); else ctx.moveTo(X, Y); }
      ctx.strokeStyle = t["tr-speed"]!;
      ctx.lineWidth = 1.75;
      ctx.lineJoin = "round";
      ctx.stroke();
      ctx.beginPath();
      ctx.setLineDash([2, 3]);
      ctx.moveTo(f.X(tr.x[0]!), f.Y(tr.y[0]!));
      ctx.lineTo(f.X(tr.x[0]!) + 16, f.Y(tr.y[0]!) + 12);
      ctx.strokeStyle = t.ink2!;
      ctx.stroke();
      ctx.setLineDash([]);
      return;
    }
    const col = x.channelId ? colOf(run.store, x.channelId) : null;
    if (!col) return;
    const a = x.from ?? col.t[0]!;
    const b = x.to ?? col.t[col.t.length - 1]!;
    const st = stats(col, a, b);
    let lo = st.min, hi = st.max;
    if (x.limit !== undefined) { lo = Math.min(lo, x.limit); hi = Math.max(hi, x.limit); }
    const pad = (hi - lo || 1) * 0.15;
    lo -= pad;
    hi += pad;
    if (x.kind === "flat") { lo = st.min - 1; hi = st.min + 4; }
    const Y = (v: number) => h - ((v - lo) / (hi - lo)) * h;
    if (x.kind === "flat") {
      ctx.strokeStyle = t.line!;
      ctx.lineWidth = 1;
      for (const k of [1, 2, 3]) { ctx.beginPath(); ctx.moveTo(0, Y(st.min + k)); ctx.lineTo(w, Y(st.min + k)); ctx.stroke(); }
    }
    if (x.limit !== undefined) {
      ctx.fillStyle = alpha(x.red ? t.red! : t.ink2!, x.red ? 0.14 : 0.1);
      if (x.low) ctx.fillRect(0, Y(x.limit), w, h);
      else ctx.fillRect(0, 0, w, Y(x.limit));
    }
    const hue = t[tokenHue(hueOf(col.id))] ?? t.ink2!;
    const pts: [number, number, boolean][] = [];
    for (let px = 0; px <= w; px += 0.5) {
      const v = valueAt(col, a + ((b - a) * px) / w);
      if (v !== null) pts.push([px, Y(v), x.limit !== undefined && x.red && (x.low ? v < x.limit : v > x.limit)]);
    }
    ctx.lineWidth = 1.75;
    ctx.lineJoin = "round";
    const line = (bad: boolean) => {
      ctx.beginPath();
      let on = false;
      pts.forEach(([X, y, b2]) => { if (!bad || b2) { if (on) ctx.lineTo(X, y); else ctx.moveTo(X, y); on = true; } else on = false; });
      ctx.stroke();
    };
    ctx.strokeStyle = hue;
    line(false);
    ctx.strokeStyle = t.red!;
    if (x.red) line(true);
  }, [x, pair.run, tick]);
  if (x.kind === "loader" || x.kind === "math" || x.kind === "unit") {
    return (
      <span className="nx-logs-th nx-logs-flag" aria-hidden="true">
        {x.kind === "math" ? <span className="nx-b6">f(x)</span> : x.kind === "unit" ? <span className="nx-b6">?</span> : <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M2.5 4h13M2.5 9h13M2.5 14h13M7 2.5v13" /></svg>}
      </span>
    );
  }
  return <canvas ref={ref} className="nx-logs-th" style={{ width: 72, height: 46 }} aria-hidden="true" />;
}

function CornersTable({ pair, laid }: { pair: Pair; laid: Laid | null }) {
  const main = pair.main;
  const corners = useMemo(() => cornersFor(main), [main]);
  // In the unit of the speed that is on screen.
  const shownSpeed = currentLayout().panes.flatMap((p) => (p.kind === "trace" ? p.channels : [])).find((c) => /speed/i.test(c) && !/wheel_speed_/.test(c) && !!main && !!colOf(main.session.store, c));
  const id = main ? (shownSpeed ?? speedIdOf(main.session)) : undefined;
  const ref = laid?.compare?.fair ? (laid.ref?.subject ?? null) : null;
  const rows = useMemo(() => (main && id ? slowestPerCorner(main, ref, corners, id) : []), [main, ref, corners, id]);
  const times = useMemo(() => (laid?.compare?.fair ? cornerTimes(laid.compare, corners) : null), [laid, corners]);
  const col = main && id ? colOf(main.session.store, id) : null;
  if (!rows.length || !col || !main) return <p className="nx-logs-p nx-q">No corners found in this lap. They need a speed and either lateral acceleration or a position.</p>;
  const unit = unitOf(col.source);
  return (
    <div className="nx-logs-ctb nx-scroll">
      <div className="nx-logs-cr nx-logs-hd"><span>Corner</span><span>Slowest, {unit}</span><span>{ref ? "Reference" : ""}</span><span>{times ? "Time" : ""}</span></div>
      {rows.map((r, i) => (
        <button key={r.corner.name} type="button" className="nx-logs-cr" onClick={() => moveTo(r.us)}>
          <span className="nx-b5">{r.corner.name}</span>
          <span>{r.main === null ? "" : r.main.toFixed(1)}</span>
          <span className="nx-q">{r.ref === null ? "" : r.ref.toFixed(1)}</span>
          <span style={times ? { color: times[i]! < 0 ? "var(--nx-gain)" : times[i]! > 0 ? "var(--nx-loss)" : undefined } : undefined}>{times ? gapText(times[i]!) : ""}</span>
        </button>
      ))}
      {laid?.compare && !laid.compare.fair && <p className="nx-logs-chk">{`Distances differ by ${Math.round(Math.abs(laid.compare.scale - 1) * 100)} percent, so corner times are not shown.`}</p>}
    </div>
  );
}

export function GG({ pair, laid, head }: { pair: Pair; laid: Laid | null; head?: boolean }) {
  const [box, size] = useSize<HTMLDivElement>();
  const base = useRef<HTMLCanvasElement>(null);
  const over = useRef<HTMLCanvasElement>(null);
  const val = useRef<HTMLSpanElement>(null);
  const tick = useThemeTick();
  const main = pair.main;
  const lat = main ? colOf(main.session.store, "imu.lat_g") : null;
  const lon = main ? colOf(main.session.store, "imu.long_g") : null;
  const g = useMemo(() => {
    const cs = [lat, lon].filter((c): c is Col => !!c);
    const m = main && cs.length ? Math.max(...cs.map((c) => { const s = stats(c, main.startUs, main.endUs); return Math.max(Math.abs(s.p1), Math.abs(s.p99)); })) : 1;
    return Math.max(0.5, Math.ceil(m * 2) / 2);
  }, [main, lat, lon]);
  const k = Math.max(1, Math.min(size.w / 2 - 30, size.h / 2 - 14) / g);
  useEffect(() => {
    const fit = (c: HTMLCanvasElement | null) => {
      if (!c || !size.w || !size.h) return null;
      const dpr = window.devicePixelRatio || 1;
      c.width = Math.round(size.w * dpr);
      c.height = Math.round(size.h * dpr);
      c.style.width = `${size.w}px`;
      c.style.height = `${size.h}px`;
      const x = c.getContext("2d");
      x?.setTransform(dpr, 0, 0, dpr, 0, 0);
      return x;
    };
    const ctx = fit(base.current);
    if (!ctx || !lat || !lon || !main) return;
    const t = tokens(box.current, ["line", "line2", "ink", "ink2", "glyph", "content", "tr-speed"]);
    const cx0 = size.w / 2, cy = size.h / 2 + 2;
    ctx.lineWidth = 1;
    ctx.strokeStyle = t.line2;
    for (let r = 0.5; r <= g + 1e-9; r += g > 1.5 ? 1 : 0.5) { ctx.beginPath(); ctx.arc(cx0, cy, r * k, 0, 7); ctx.stroke(); }
    ctx.strokeStyle = t.line;
    ctx.beginPath();
    ctx.moveTo(cx0 - g * k * 1.06, Math.round(cy) + 0.5);
    ctx.lineTo(cx0 + g * k * 1.06, Math.round(cy) + 0.5);
    ctx.moveTo(Math.round(cx0) + 0.5, cy - g * k * 1.04);
    ctx.lineTo(Math.round(cx0) + 0.5, cy + g * k * 1.04);
    ctx.stroke();
    const dots = (s: NonNullable<typeof main>, color: string, a: number, d: number) => {
      const x = colOf(s.session.store, "imu.lat_g"), y = colOf(s.session.store, "imu.long_g");
      if (!x || !y) return;
      ctx.fillStyle = color;
      ctx.globalAlpha = a;
      const n = Math.min(4000, Math.max(200, Math.round((s.endUs - s.startUs) / 20_000)));
      for (let i = 0; i < n; i++) {
        const us = s.startUs + ((s.endUs - s.startUs) * i) / n;
        const u = valueAt(x, us), v = valueAt(y, us);
        if (u !== null && v !== null) ctx.fillRect(cx0 + u * k - d / 2, cy - v * k - d / 2, d, d);
      }
      ctx.globalAlpha = 1;
    };
    if (laid?.ref) dots(laid.ref.subject, t.glyph, 0.5, 1.5);
    dots(main, t["tr-speed"], 0.62, 2);
    ctx.fillStyle = t.ink2;
    ctx.font = colorFont()(10, 500);
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.fillText(`${g} g`, cx0 + g * k + 5, cy - 8);
    ctx.fillText("drive", cx0 + 5, cy - g * k + 2);
    ctx.fillText("brake", cx0 + 5, cy + g * k - 2);
    const draw = () => {
      const o = fit(over.current);
      if (!o) return;
      const us = readUs();
      const at = (s: NonNullable<typeof main>, u: number, r: number, color: string) => {
        const x = colOf(s.session.store, "imu.lat_g"), y = colOf(s.session.store, "imu.long_g");
        const a = x && valueAt(x, u), b = y && valueAt(y, u);
        if (a === null || b === null || a === undefined || b === undefined) return;
        o.beginPath();
        o.arc(cx0 + (a as number) * k, cy - (b as number) * k, r, 0, 7);
        o.fillStyle = color;
        o.strokeStyle = t.content;
        o.lineWidth = 2;
        o.stroke();
        o.fill();
      };
      if (laid?.ref) at(laid.ref.subject, laid.ref.usOf(laid.axis.xOf(us)), 3.5, t.glyph);
      at(main, us, 5, t.ink);
      const a = valueAt(lat, us), b = valueAt(lon, us);
      if (val.current) val.current.textContent = a !== null && b !== null ? `${Math.hypot(a, b).toFixed(2)} g` : "";
    };
    draw();
    let raf = 0;
    const off = onRead(() => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); }); });
    return () => { off(); cancelAnimationFrame(raf); };
  }, [main, lat, lon, laid, size.w, size.h, k, g, tick, box]);
  return (
    <>
      {head && <div className="nx-logs-h"><h2 className="nx-b6">G-G</h2><span ref={val} className="nx-q nx-s12 nx-num" style={{ marginLeft: "auto" }} /></div>}
      <div ref={box} className="nx-logs-ggc"><canvas ref={base} aria-hidden="true" /><canvas ref={over} aria-hidden="true" className="nx-logs-ov" /></div>
    </>
  );
}

/** Every limit of the run, crossed or not, for the Engine health layout. */
export function LimitsTable({ f, pair }: { f: Findings; pair: Pair }) {
  if (!f.limits.length) return <p className="nx-logs-p nx-q">{limitsWords(f)}</p>;
  const row = (l: LimitState) => {
    const c = pair.run ? colOf(pair.run.store, l.channelId) : null;
    return (
      <button key={l.channelId} type="button" className="nx-logs-li" onClick={() => l.worstUs !== null && jumpTo(l.worstUs)}>
        <span className="nx-cut">{l.name}</span>
        <span className="nx-q nx-s12">{l.low ? "under" : "over"} {[l.warn, l.alarm].filter((v): v is number => v !== undefined).map((v) => fmtValue(v, { decimals: 0 })).join(", ")} {c ? unitOf(c.source) : ""}</span>
        <span className={cx("nx-num", l.crossed === "alarm" && "nx-danger", l.crossed && "nx-b6")}>{l.crossed && <Triangle hollow={l.crossed !== "alarm"} />} {c ? fmtValue(l.worst, c.meta) : ""}</span>
      </button>
    );
  };
  return <div className="nx-logs-lims">{f.limits.map(row)}</div>;
}

