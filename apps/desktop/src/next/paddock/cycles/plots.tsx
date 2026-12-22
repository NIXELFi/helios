/* The stage's four ways to look at one load: rainflow, how often, how fast, and the moment itself. */
import { useEffect, useMemo, useState, type PointerEvent, type ReactNode } from "react";
import { IconChevronLeft, IconChevronRight } from "@tabler/icons-react";
import { RUNNING_LABEL, exceedance, humpOf, matrixOf, meanSpectrum, runningOf, signalOf, tidyStep, type LoadUnit, type Running, type Signal, type Spectrum } from "@helios/paddock";
import { ToolButton, dateText, useSize } from "../../kit";
import { useHub } from "../hub";
import { biggest, contextOf, trackOf, type RunCycles, type Tally } from "./engine";

export const show = (v: number, u: LoadUnit): string => `${v.toLocaleString("en-US", u === "mm" ? { minimumFractionDigits: 1, maximumFractionDigits: 1 } : u === "g" ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 0 })} ${u}`;
export const whole = (n: number): string => (n >= 100 || n === Math.round(n) ? Math.round(n).toLocaleString("en-US") : n >= 1 ? n.toFixed(1) : n.toPrecision(2));
const tick = (v: number): string => (Math.abs(v) >= 1000 ? v.toLocaleString("en-US") : String(+v.toPrecision(3)));
const ticks = (from: number, to: number, parts: number): number[] => { const s = tidyStep(to - from, parts), out: number[] = []; for (let v = Math.ceil(from / s - 1e-9) * s; v <= to + s * 1e-6; v += s) out.push(Math.abs(v) < s * 1e-6 ? 0 : v); return out; };
const decades = (from: number, to: number): number[] => { const out: number[] = []; for (let e = Math.ceil(Math.log10(from) - 1e-9); 10 ** e <= to * 1.0001; e++) out.push(10 ** e); return out; };

const L = 58, R = 26, T = 10, B = 38;
interface Box { w: number; h: number }
function Plot({ label, x, y, children, read, onMove }: { label: string; x: string; y: string; children: (b: Box) => ReactNode; read?: ReactNode; onMove?: (at: { x: number; y: number } | null, b: Box) => void }) {
  const [ref, { w, h }] = useSize<HTMLDivElement>();
  const b = { w, h };
  const move = (e: PointerEvent<HTMLDivElement>) => { const r = e.currentTarget.getBoundingClientRect(); onMove?.({ x: e.clientX - r.left, y: e.clientY - r.top }, b); };
  return (
    <div className="nx-pk-plot">
      <div ref={ref} onPointerMove={onMove && move} onPointerLeave={onMove && (() => onMove(null, b))}>
        {w > 120 && h > 90 && <svg width={w} height={h} role="img" aria-label={label}>
          {children(b)}
          <text x={L + (w - L - R) / 2} y={h - 4} textAnchor="middle" className="nx-bn-ax">{x}</text>
          <text transform={`translate(12 ${T + (h - T - B) / 2}) rotate(-90)`} textAnchor="middle" className="nx-bn-ax">{y}</text>
        </svg>}
      </div>
      <p className="nx-pk-read nx-q nx-s12 nx-num">{read}</p>
    </div>
  );
}

export function Rainflow({ t, unit, by }: { t: Tally; unit: LoadUnit; by: "cycles" | "life" }) {
  const life = by === "life" && t.damage;
  const m = useMemo(() => matrixOf(t.runs.map((r) => r.list), life || undefined, 30), [t, life]);
  const [at, setAt] = useState<[number, number] | null>(null);
  const { top, low, sum } = useMemo(() => { let top = 0, low = Infinity, sum = 0; for (const c of m.cells) { sum += c; if (c > 0) { top = Math.max(top, c); low = Math.min(low, c); } } return { top, low, sum }; }, [m]);
  // A life has cells a billion times apart. Four decades is as much as shades can tell.
  const from = Math.max(low, top / 1e4);
  const shade = (c: number) => (top <= from ? 1 : Math.max(0, Math.log(c / from) / Math.log(top / from)));
  const x1 = m.mean_from + m.cols * m.mean_step, y1 = m.rows * m.range_step;
  const X = (b: Box, v: number) => L + ((v - m.mean_from) / (x1 - m.mean_from)) * (b.w - L - R), Y = (b: Box, v: number) => b.h - B - (v / y1) * (b.h - T - B);
  const cell = at && m.cells[at[0] * m.cols + at[1]]!;
  const worth = (c: number) => (life ? `${((c / sum) * 100).toPrecision(2)} % of the life used` : `${whole(c)} cycles`);
  return (
    <Plot label={`Rainflow plot. ${whole(t.cycles)} cycles, the largest ${show(t.largest, unit)}.`} x={`Middle of the cycle, ${unit}`} y={`Range, ${unit}`}
      onMove={(p, b) => { if (!p) return setAt(null); const c = Math.floor(((p.x - L) / (b.w - L - R)) * m.cols), r = Math.floor(((b.h - B - p.y) / (b.h - T - B)) * m.rows); setAt(c >= 0 && c < m.cols && r >= 0 && r < m.rows ? [r, c] : null); }}
      read={at ? `${tick(at[0] * m.range_step)} to ${tick((at[0] + 1) * m.range_step)} ${unit}, around ${tick(m.mean_from + (at[1] + 0.5) * m.mean_step)}: ${cell ? worth(cell) : "none"}`
        : <span className="nx-pk-scale">{life ? "Least" : from < 1 ? "Under 1" : whole(from)}<i aria-hidden />{life ? "Most of the life used" : `${whole(top)} cycles`}</span>}>
      {(b) => <>
        {ticks(0, y1, 5).map((v) => <g key={v}><line x1={L} x2={b.w - R} y1={Y(b, v)} y2={Y(b, v)} className="nx-bn-grid" /><text x={L - 8} y={Y(b, v) + 4} textAnchor="end" className="nx-bn-ax">{tick(v)}</text></g>)}
        {ticks(m.mean_from, x1, Math.max(3, Math.floor(b.w / 110))).map((v) => <text key={v} x={X(b, v)} y={b.h - B + 16} textAnchor="middle" className="nx-bn-ax">{tick(v)}</text>)}
        {Array.from(m.cells, (c, i) => {
          if (!(c > 0) || (life && c < from)) return null;
          const r = Math.floor(i / m.cols), k = i % m.cols, x = X(b, m.mean_from + k * m.mean_step), y = Y(b, (r + 1) * m.range_step);
          return <rect key={i} x={x} y={y} width={Math.max(1, X(b, m.mean_from + (k + 1) * m.mean_step) - x - 1)} height={Math.max(1, Y(b, r * m.range_step) - y - 1)} className="nx-pk-cell" style={{ "--p": `${Math.round(18 + 82 * shade(c))}%` } as React.CSSProperties} />;
        })}
        {at && <rect x={X(b, m.mean_from + at[1] * m.mean_step)} y={Y(b, (at[0] + 1) * m.range_step)} width={X(b, m.mean_from + (at[1] + 1) * m.mean_step) - X(b, m.mean_from + at[1] * m.mean_step) - 1} height={Y(b, 0) - Y(b, m.range_step) - 1} fill="none" stroke="var(--nx-ink)" strokeWidth={1.5} />}
      </>}
    </Plot>
  );
}

// ── Lines, one for each kind of running ──────────────────────────────────────

// Four hues are what color-blind eyes can tell apart here, so the rarer two are dashed.
const HUE: Record<Running, string> = { endurance: "--nx-tr-speed", autocross: "--nx-tr-tps", mixed: "--nx-ink", straights: "--nx-tr-brake", skidpad: "--nx-tr-speed", acceleration: "--nx-tr-tps" };
const DASHED: ReadonlySet<Running> = new Set(["skidpad", "acceleration"]);
/** Less than this says little about a style of driving. */
const MIN_KM = 1;
function kindsOf(t: Tally): { kind: Running; runs: RunCycles[]; km: number }[] {
  const by = new Map<Running, RunCycles[]>();
  for (const r of t.runs) { const k = runningOf(r.row.session); by.set(k, [...(by.get(k) ?? []), r]); }
  const all = [...by].map(([kind, runs]) => ({ kind, runs, km: runs.reduce((a, r) => a + r.row.km, 0) })).sort((a, b) => b.km - a.km);
  const enough = all.filter((k) => k.km >= MIN_KM);
  return (enough.length ? enough : all).slice(0, 4);
}
interface Curve { kind: Running; pts: [number, number][]; mark?: { x: number; y: number; text: string } }
interface Axis { from: number; to: number; log: boolean; marks: number[] }
function Lines({ curves, x, y, ax, ay, label, where, say, note }: { curves: Curve[]; x: string; y: string; ax: Axis; ay: Axis; label: string; where: (x: number) => string; say: (y: number) => string; note?: ReactNode }) {
  const [at, setAt] = useState<number | null>(null);
  const f = (a: Axis, v: number) => (a.log ? Math.log(v / a.from) / Math.log(a.to / a.from) : (v - a.from) / (a.to - a.from));
  const X = (b: Box, v: number) => L + f(ax, v) * (b.w - L - R), Y = (b: Box, v: number) => b.h - B - f(ay, v) * (b.h - T - B);
  const near = (c: Curve, v: number) => c.pts.reduce((m, p) => (Math.abs(f(ax, p[0]) - f(ax, v)) < Math.abs(f(ax, m[0]) - f(ax, v)) ? p : m), c.pts[0]!);
  const inside = (c: Curve, v: number) => v >= Math.min(c.pts[0]![0], c.pts.at(-1)![0]) && v <= Math.max(c.pts[0]![0], c.pts.at(-1)![0]);
  return (
    <Plot label={label} x={x} y={y} onMove={(p, b) => { const k = p && (p.x - L) / (b.w - L - R); setAt(k != null && k >= 0 && k <= 1 ? (ax.log ? ax.from * (ax.to / ax.from) ** k : ax.from + k * (ax.to - ax.from)) : null); }}
      read={<>
        <span className="nx-pk-legend">{curves.map((c) => <span key={c.kind}><i className={DASHED.has(c.kind) ? "nx-pk-dash" : undefined} style={{ color: `var(${HUE[c.kind]})` }} />{RUNNING_LABEL[c.kind]}{at != null && inside(c, at) ? ` ${say(near(c, at)[1])}` : ""}</span>)}</span>
        {at == null ? note : <span>{where(at)}</span>}
      </>}>
      {(b) => <>
        {ay.marks.map((v) => <g key={v}><line x1={L} x2={b.w - R} y1={Y(b, v)} y2={Y(b, v)} className="nx-bn-grid" /><text x={L - 8} y={Y(b, v) + 4} textAnchor="end" className="nx-bn-ax">{tick(v)}</text></g>)}
        {ax.marks.map((v) => <g key={v}><line x1={X(b, v)} x2={X(b, v)} y1={T} y2={b.h - B} className="nx-bn-grid" /><text x={X(b, v)} y={b.h - B + 16} textAnchor="middle" className="nx-bn-ax">{tick(v)}</text></g>)}
        {curves.map((c) => <path key={c.kind} d={c.pts.map(([p, q], i) => `${i ? "L" : "M"}${X(b, p).toFixed(1)} ${Y(b, q).toFixed(1)}`).join("")} fill="none" stroke={`var(${HUE[c.kind]})`} strokeWidth={2} strokeLinejoin="round" strokeDasharray={DASHED.has(c.kind) ? "6 4" : undefined} />)}
        {at != null && <line x1={X(b, at)} x2={X(b, at)} y1={T} y2={b.h - B} stroke="var(--nx-ink2)" />}
        {at != null && curves.filter((c) => inside(c, at)).map((c) => { const p = near(c, at); return <circle key={c.kind} cx={X(b, p[0])} cy={Y(b, p[1])} r={4.5} fill={`var(${HUE[c.kind]})`} stroke="var(--nx-content)" strokeWidth={2} />; })}
        {at == null && curves.map((c) => c.mark && <g key={c.kind}><circle cx={X(b, c.mark.x)} cy={Y(b, c.mark.y)} r={4} fill={`var(${HUE[c.kind]})`} stroke="var(--nx-content)" strokeWidth={2} /><text x={X(b, c.mark.x)} y={Y(b, c.mark.y) - 10} textAnchor="middle" className="nx-bn-ax nx-pk-marktext">{c.mark.text}</text></g>)}
      </>}
    </Plot>
  );
}

export function HowOften({ t, unit }: { t: Tally; unit: LoadUnit }) {
  const { prefs } = useHub();
  const per = prefs.unit === "mi" ? 1.609344 : 1;
  const curves = useMemo(() => kindsOf(t).map(({ kind, runs, km }): Curve => ({ kind, pts: exceedance(runs.map((r) => r.list)).map(([r, n]) => [(n / km) * 100 * per, r]) })).filter((c) => c.pts.length > 1), [t, per]);
  if (!curves.length) return <None />;
  const xs = curves.flatMap((c) => c.pts.map((p) => p[0])), top = Math.max(...curves.flatMap((c) => c.pts.map((p) => p[1])));
  const from = Math.min(...xs), to = Math.max(...xs);
  return <Lines curves={curves} label={`How often each size of load comes, for ${curves.map((c) => RUNNING_LABEL[c.kind].toLowerCase()).join(", ")}`} x={`Cycles at least this big, per 100 ${prefs.unit}`} y={`Range, ${unit}`}
    ax={{ from, to, log: true, marks: decades(from, to) }} ay={{ from: 0, to: top * 1.04, log: false, marks: ticks(0, top, 5) }} where={(x) => `${whole(x)} times`} say={(y) => show(y, unit)} />;
}

/** Bands of a twelfth of an octave, so the line shows the shape and not the scatter. */
function banded(s: Spectrum): [number, number][] {
  const out: [number, number][] = [];
  for (let f = s.df * 2; f * 2 ** (1 / 12) <= s.power.length * s.df; f *= 2 ** (1 / 12)) {
    const a = Math.max(1, Math.round(f / 2 ** (1 / 12) / s.df)), b = Math.min(s.power.length, Math.max(a, Math.round((f * 2 ** (1 / 12)) / s.df)));
    let sum = 0;
    for (let i = a; i <= b; i++) sum += s.power[i - 1]!;
    if (sum > 0) out.push([f, sum / (b - a + 1)]);
  }
  return out;
}
export function HowFast({ t, unit, fast }: { t: Tally; unit: LoadUnit; fast: boolean }) {
  const curves = useMemo(() => kindsOf(t).flatMap(({ kind, runs }): Curve[] => {
    const s = meanSpectrum(runs.map((r) => r.spectrum));
    if (!s) return [];
    const pts = banded(s), hz = humpOf(s);
    const y = hz && pts.reduce((m, p) => (Math.abs(Math.log(p[0] / hz)) < Math.abs(Math.log(m[0] / hz)) ? p : m), pts[0]!)[1];
    return pts.length > 3 ? [{ kind, pts, mark: hz && y ? { x: hz, y, text: `${hz.toFixed(1)} Hz` } : undefined }] : [];
  }), [t]);
  if (!curves.length) return <p className="nx-pk-noline nx-q">These runs have no stretch of driving longer than ten seconds, which is what a frequency needs.</p>;
  const all = curves.flatMap((c) => c.pts), from = all[0]![0], to = Math.max(...all.map((p) => p[0])), hi = Math.max(...all.map((p) => p[1])) * 1.8, lo = Math.max(Math.min(...all.map((p) => p[1])), hi / 1e8);
  const marks = [0.2, 0.5, 1, 2, 5, 10, 20, 50].filter((v) => v >= from && v <= to * 1.02);
  const ys = decades(lo, hi), every = Math.ceil(ys.length / 5);
  return <Lines curves={curves} label={`How fast the load moves. ${curves.map((c) => `${RUNNING_LABEL[c.kind]}${c.mark ? ` has a hump at ${c.mark.text}` : ""}`).join(". ")}`} x="Frequency, Hz" y={`Power, ${unit}²/Hz`}
    ax={{ from, to, log: true, marks }} ay={{ from: lo, to: hi, log: true, marks: ys.filter((_, i) => i % every === 0) }} where={(x) => `${unit}/√Hz at ${x < 10 ? x.toFixed(1) : Math.round(x)} Hz`} say={(y) => tick(+Math.sqrt(y).toPrecision(2))}
    note={fast ? undefined : <span>It stops where the accelerometer does.</span>} />;
}
const None = () => <p className="nx-pk-noline nx-q">No cycle here is bigger than what is being ignored.</p>;

/** The biggest cycles, one at a time, as they happened: a corner, a curb, or a bad sample. */
export function Moment({ t, unit, signal }: { t: Tally; unit: LoadUnit; signal: string }) {
  const hub = useHub();
  const top = useMemo(() => biggest(t.runs), [t]);
  const [k, setK] = useState(0);
  useEffect(() => setK(0), [t]);
  const one = top[Math.min(k, top.length - 1)];
  const [s, setS] = useState<{ of: RunCycles; s: Signal } | null>(null);
  useEffect(() => {
    let stop = false;
    if (one) void trackOf(one.run.row.run.id).then((tr) => { const x = tr && signalOf(tr, signal, contextOf(one.run.row, signal, hub)); if (!stop && x && typeof x !== "string") setS({ of: one.run, s: x }); });
    return () => { stop = true; };
  }, [one, signal]); // eslint-disable-line react-hooks/exhaustive-deps
  const view = useMemo(() => {
    if (!one || s?.of !== one.run) return null;
    const { list } = one.run, { x, hz, starts } = s.s;
    const [a, b] = [Math.min(list.from[one.i]!, list.to[one.i]!), Math.max(list.from[one.i]!, list.to[one.i]!)];
    // A slow cycle can hold minutes of smaller ones. Then only its two ends are worth a look, and the later one is shown.
    const long = b - a > 20 * hz, mid = long ? b : (a + b) / 2, half = Math.max(4 * hz, long ? 0 : (b - a) * 0.75);
    const i0 = Math.max(0, Math.floor(mid - half)), i1 = Math.min(x.length - 1, Math.ceil(mid + half));
    let lo = Infinity, hi = -Infinity;
    for (let i = i0; i <= i1; i++) { lo = Math.min(lo, x[i]!); hi = Math.max(hi, x[i]!); }
    return { x, hz, i0, i1, lo, hi: hi > lo ? hi : lo + 1, ends: [a, b].filter((i) => i >= i0 && i <= i1), long, cuts: starts.filter((c) => c > i0 && c < i1), apart: (b - a) / hz };
  }, [one, s]);
  if (!one) return <None />;
  const { row } = one.run, range = one.run.list.range[one.i]!;
  return (
    <>
      <Plot label={`The load around cycle ${k + 1} of the ten biggest`} x="Seconds" y={unit}
        read={<span className="nx-pk-steps"><ToolButton icon={IconChevronLeft} label="Bigger cycle" why={k ? null : "This is the biggest"} onClick={() => setK(k - 1)} /><ToolButton icon={IconChevronRight} label="Smaller cycle" why={k + 1 < top.length ? null : "These are the ten biggest"} onClick={() => setK(k + 1)} />
          <span>{k + 1} of {top.length}. {show(range, unit)}, {row.session.name} {dateText(row.session.date)}, run {row.run.name}{view?.long ? `. The other end came ${Math.round(view.apart)} s earlier` : ""}</span></span>}>
        {(b) => {
          if (!view) return null;
          const { x, hz, i0, i1, lo, hi } = view, pad = (hi - lo) * 0.08;
          const X = (i: number) => L + ((i - i0) / (i1 - i0)) * (b.w - L - R), Y = (v: number) => b.h - B - ((v - lo + pad) / (hi - lo + 2 * pad)) * (b.h - T - B);
          let d = "", pen = false;
          for (let i = i0; i <= i1; i++) { if (view.cuts.includes(i)) pen = false; d += `${pen ? "L" : "M"}${X(i).toFixed(1)} ${Y(x[i]!).toFixed(1)}`; pen = true; }
          return <>
            {ticks(lo, hi, 5).map((v) => <g key={v}><line x1={L} x2={b.w - R} y1={Y(v)} y2={Y(v)} className="nx-bn-grid" /><text x={L - 8} y={Y(v) + 4} textAnchor="end" className="nx-bn-ax">{tick(v)}</text></g>)}
            {ticks(0, (i1 - i0) / hz, 8).map((v) => <text key={v} x={X(i0 + v * hz)} y={b.h - B + 16} textAnchor="middle" className="nx-bn-ax">{tick(v)}</text>)}
            <path d={d} fill="none" stroke="var(--nx-tr-speed)" strokeWidth={1.5} strokeLinejoin="round" />
            {view.ends.map((i) => <circle key={i} cx={X(i)} cy={Y(x[i]!)} r={5} fill="var(--nx-tr-speed)" stroke="var(--nx-content)" strokeWidth={2} />)}
          </>;
        }}
      </Plot>
    </>
  );
}
