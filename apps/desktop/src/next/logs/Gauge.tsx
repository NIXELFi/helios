/* Gauges of the shipped workspaces, drawn as the rest of Logs is: the channel's name and unit, its own hue, limits as in the traces. */
import { useEffect, useMemo, useRef, useState } from "react";
import { logs } from "../../lib/logs/logs-store";
import type { LoadedSession } from "../../lib/session";
import { cx } from "../kit";
import { colOf, valueAt } from "./compute/column";
import { cssHue, hueOf } from "./hues";
import type { WidgetPane } from "./layouts";
import { channelName, fmtValue, unitOf } from "./names";
import { isLowLimit } from "./compute/findings";

export const DRAWN: ReadonlySet<string> = new Set(["numeric_readout", "round_gauge", "bar_gauge", "engine_bar"]);

interface Cfg {
  channelId?: string; rpmChannelId?: string; gearChannelId?: string; units?: string; min?: number; max?: number;
  warn?: number; alarm?: number; warnLow?: number; alarmLow?: number; redline?: number; shiftLightStart?: number;
}
interface Limit { v: number; kind: "warn" | "alarm"; low: boolean }
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export const gaugeChannel = (p: WidgetPane): string => {
  const c = p.config as unknown as Cfg;
  return (p.type === "engine_bar" ? c.rpmChannelId : c.channelId) ?? "";
};

/** The value under the cursor, at most once a frame. */
function useAt(run: LoadedSession, id: string): number | null {
  const col = useMemo(() => (id ? colOf(run.store, id) : null), [run, id, run.store.revision]);
  const read = () => (col ? valueAt(col, logs.cursor.get()) : null);
  const [v, set] = useState(read);
  const frame = useRef(0);
  useEffect(() => {
    set(read());
    const off = logs.cursor.subscribe(() => {
      if (!frame.current) frame.current = requestAnimationFrame(() => { frame.current = 0; set(read()); });
    });
    return () => { off(); cancelAnimationFrame(frame.current); frame.current = 0; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [col]);
  return v;
}

export function Gauge({ pane, run }: { pane: WidgetPane; run: LoadedSession }) {
  const c = pane.config as unknown as Cfg;
  const id = gaugeChannel(pane);
  const meta = run.store.get(id);
  const col = colOf(run.store, id);
  const v = useAt(run, id);
  const gear = useAt(run, pane.type === "engine_bar" ? (c.gearChannelId ?? "") : "");
  if (!meta || !col) return <div className="nx-lg nx-lg-none nx-q">{id ? "Not in this run" : "No channel chosen"}</div>;
  const src = col.source;
  const unit = unitOf(src) || c.units || "";
  const hue = cssHue(hueOf(id));
  const low = isLowLimit(src);
  const limits: Limit[] = pane.type === "engine_bar"
    ? [...(isNum(c.shiftLightStart) ? [{ v: c.shiftLightStart, kind: "warn" as const, low: false }] : [])]
    : ([[c.warn, "warn", false], [c.alarm, "alarm", false], [c.warnLow, "warn", true], [c.alarmLow, "alarm", true]] as const).filter(([x]) => isNum(x)).map(([x, kind, l]) => ({ v: x!, kind, low: l }));
  if (!limits.length && pane.type !== "engine_bar") for (const kind of ["warn", "alarm"] as const) if (isNum(src[kind])) limits.push({ v: src[kind]!, kind, low });
  const over = v !== null && limits.some((l) => l.kind === "alarm" && (l.low ? v < l.v : v > l.v));
  const lo = pane.type === "engine_bar" ? 0 : isNum(c.min) ? c.min : isNum(src.min) ? src.min : 0;
  const hi0 = pane.type === "engine_bar" ? c.redline : isNum(c.max) ? c.max : src.max;
  const hi = isNum(hi0) && hi0 > lo ? hi0 : lo + 100;
  const at = (x: number) => Math.max(0, Math.min(1, (x - lo) / (hi - lo)));
  const value = <span className={cx("nx-lg-val", over && "nx-danger")}><b className="nx-num">{fmtValue(v, src)}</b><span className="nx-q">{unit}</span></span>;
  const label = `${channelName(meta)}, ${fmtValue(v, src) || "no value"} ${unit}${over ? ", past its limit" : ""}`;

  if (pane.type === "numeric_readout") return <div className="nx-lg nx-lg-num" role="img" aria-label={label}>{value}</div>;
  if (pane.type === "round_gauge") {
    const R = 46;
    const pt = (f: number, r: number) => { const a = ((-210 + 240 * f) * Math.PI) / 180; return [60 + r * Math.cos(a), 60 + r * Math.sin(a)] as const; };
    const arc = (a: number, b: number) => { const [x0, y0] = pt(a, R), [x1, y1] = pt(b, R); return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${R} ${R} 0 ${(b - a) * 240 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`; };
    return (
      <div className="nx-lg nx-lg-round" role="img" aria-label={label}>
        <svg viewBox="0 0 120 100" aria-hidden>
          <path d={arc(0, 1)} className="nx-lg-track" />
          {v !== null && at(v) > 0.002 && <path d={arc(0, at(v))} style={{ stroke: over ? "var(--nx-red)" : hue }} className="nx-lg-fill" />}
          {limits.map((l) => { const [x0, y0] = pt(at(l.v), R - 7), [x1, y1] = pt(at(l.v), R + 7); return <line key={`${l.kind}${l.low}`} x1={x0} y1={y0} x2={x1} y2={y1} className={l.kind === "alarm" ? "nx-lg-alarm" : "nx-lg-warn"} />; })}
        </svg>
        {value}
      </div>
    );
  }
  return (
    <div className={cx("nx-lg nx-lg-bar", pane.type === "engine_bar" && "nx-lg-eng")} role="img" aria-label={label}>
      {pane.type === "engine_bar" && c.gearChannelId && run.store.get(c.gearChannelId) && <span className="nx-lg-gear"><span className="nx-q nx-s12">Gear</span><b className="nx-num">{gear === null ? "" : gear === 0 ? "N" : Math.round(gear)}</b></span>}
      {value}
      <span className="nx-lg-scale">
        <span className="nx-lg-rail"><i style={{ transform: `scaleX(${v === null ? 0 : at(v)})`, background: over ? "var(--nx-red)" : hue }} /></span>
        {limits.map((l) => <span key={`${l.kind}${l.low}`} className={cx("nx-lg-lim", l.kind === "alarm" && "nx-lg-limbad")} style={{ left: `${at(l.v) * 100}%` }} data-tip={`${pane.type === "engine_bar" ? "Shift at" : l.kind === "alarm" ? "Limit" : "Warning"} ${fmtValue(l.v, src)} ${unit}`} />)}
        <span className="nx-lg-ends nx-num"><span>{fmtValue(lo, { decimals: 0 })}</span>{limits.map((l) => at(l.v) > 0.1 && at(l.v) < 0.86 && l.kind === (limits.some((x) => x.kind === "alarm") ? "alarm" : "warn") ? <span key={`t${l.kind}${l.low}`} className="nx-lg-lt" style={{ left: `${at(l.v) * 100}%` }}>{pane.type === "engine_bar" ? "shift" : "limit"} {fmtValue(l.v, { decimals: 0 })}</span> : null)}<span>{fmtValue(hi, { decimals: 0 })}</span></span>
      </span>
    </div>
  );
}
