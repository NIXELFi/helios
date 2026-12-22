/* What the drivers said, version by version: lap time, grip, control, stability or balance. */
import { useMemo, useState } from "react";
import type { SetupComment } from "@helios/setup";
import { Popup, useSize } from "../kit";
import { nameOf, useHub } from "./hub";

const mean = (v: (number | null)[]) => { const n = v.filter((x): x is number => x != null); return n.length ? n.reduce((a, b) => a + b, 0) / n.length : null; };
const WHAT: { id: string; label: string; unit: string; get: (c: SetupComment) => number | null; range?: [number, number] }[] = [
  { id: "lap", label: "Best lap", unit: "s, lower is quicker", get: (c) => c.lap_time_s },
  { id: "grip", label: "Grip", unit: "out of 10", get: (c) => c.kpis.grip_overall, range: [0, 10] },
  { id: "control", label: "Control", unit: "out of 10", get: (c) => mean([c.kpis.control_entry, c.kpis.control_mid, c.kpis.control_exit]), range: [0, 10] },
  { id: "stability", label: "Stability", unit: "out of 10", get: (c) => mean([c.kpis.stability_entry, c.kpis.stability_mid, c.kpis.stability_exit]), range: [0, 10] },
  { id: "balance", label: "Balance", unit: "−5 understeer to 5 oversteer", get: (c) => c.balance, range: [-5, 5] },
];
const HUES = ["var(--nx-tr-speed)", "var(--nx-tr-brake)", "var(--nx-tr-aps)", "var(--nx-tr-tps)", "var(--nx-tr-oil)", "var(--nx-tr-damper)"];
const H = 118;
export function LapStrip({ value, onPick }: { value: string | null; onPick: (id: string) => void }) {
  const { mine, comments } = useHub();
  const [what, setWhat] = useState("lap");
  const [box, { w }] = useSize<HTMLDivElement>();
  const k = WHAT.find((x) => x.id === what)!;
  const said = useMemo(() => comments.filter((c) => mine.some((s) => s.id === c.setup_id)), [comments, mine]);
  if (!said.some((c) => WHAT.some((x) => x.get(c) != null))) return null;
  const drivers = [...new Set(said.map((c) => c.driver || "No name"))].sort();
  const pts = said.flatMap((c) => { const v = k.get(c); return v == null ? [] : [{ c, v, i: mine.findIndex((s) => s.id === c.setup_id), d: drivers.indexOf(c.driver || "No name") }]; });
  const lo = k.range?.[0] ?? Math.min(...pts.map((p) => p.v)) - 0.1, hi = k.range?.[1] ?? Math.max(...pts.map((p) => p.v)) + 0.1;
  const x = (i: number) => 60 + (mine.length < 2 ? 0.5 : i / (mine.length - 1)) * Math.max(1, w - 60 - 60);
  const y = (v: number) => 8 + (1 - (v - lo) / (hi - lo || 1)) * (H - 36);
  const avg = mine.map((_, i) => mean(pts.filter((p) => p.i === i).map((p) => p.v)));
  const d = avg.map((v, i) => (v == null ? null : `${x(i).toFixed(1)} ${y(v).toFixed(1)}`)).filter(Boolean);
  return (
    <div className="nx-bn-stripwrap">
      <div className="nx-striphead"><Popup small label="What to show" value={what} options={WHAT.map((o) => ({ id: o.id, label: o.label }))} onChange={setWhat} /><span className="nx-q">{pts.length ? `${k.unit}. The line is the average` : "No driver gave this yet"}</span>
        <span className="nx-su-who">{drivers.map((n, i) => <span key={n}><i style={{ background: HUES[i % HUES.length] }} />{n}</span>)}</span></div>
      <div ref={box} className="nx-bn-plot" style={{ height: H }}>
        {w > 0 && pts.length > 0 && <svg width={w} height={H} role="img" aria-label={`${k.label} by version`}>
          {[lo, (lo + hi) / 2, hi].map((v) => <g key={v}><line x1={46} x2={w - 24} y1={y(v)} y2={y(v)} className="nx-bn-grid" /><text x={40} y={y(v) + 4} textAnchor="end" className="nx-bn-ax">{k.range ? v : v.toFixed(1)}</text></g>)}
          {d.length > 1 && <path d={`M${d.join("L")}`} fill="none" stroke="var(--nx-ink2)" strokeWidth={2} />}
          {mine.map((s, i) => (w / mine.length > 40 || i % 2 === 0) && <text key={s.id} x={x(i)} y={H - 6} textAnchor="middle" className="nx-bn-ax" fontWeight={value === s.id ? 700 : 400}>v{s.version}</text>)}
        </svg>}
        {w > 0 && pts.map((p) => <button key={p.c.id} type="button" className="nx-su-dot" aria-pressed={value === p.c.setup_id} style={{ left: x(p.i) + (p.d - (drivers.length - 1) / 2) * 9, top: y(p.v), color: HUES[p.d % HUES.length] }} data-tip={`${p.c.driver || "No name"}, ${p.v.toFixed(k.id === "lap" ? 3 : 1)}, ${nameOf(mine[p.i]!)}`} aria-label={`${p.c.driver || "No name"}, ${k.label} ${p.v.toFixed(2)}, ${nameOf(mine[p.i]!)}`} onClick={() => onPick(p.c.setup_id)} />)}
      </div>
    </div>
  );
}
