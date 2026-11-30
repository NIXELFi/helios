import { useMemo, type ReactNode } from "react";
import { useSize, moneyText, cx } from "../../kit";
import { roundMoney, shortMoney } from "../model/words";

const DAY = 86_400_000;
const ms = (d: string) => Date.parse(`${d.slice(0, 10)}T00:00:00`);
const MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export type Point = readonly [date: string, cents: number];

export function months(t0: number, t1: number): { at: number; label: string }[] {
  const out: { at: number; label: string }[] = [];
  const d = new Date(t0);
  let m = new Date(d.getFullYear(), d.getMonth() + (d.getDate() > 1 ? 1 : 0), 1);
  while (m.getTime() <= t1) { out.push({ at: m.getTime(), label: MO[m.getMonth()]! }); m = new Date(m.getFullYear(), m.getMonth() + 1, 1); }
  return out;
}
/** 0, then round steps: at most four lines. */
export function ticks(lo: number, hi: number, max = 4): number[] {
  const span = Math.max(1, hi - lo);
  let step = 100;
  for (const s of [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000, 500000]) { step = s * 100; if (span / step <= max) break; }
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) out.push(v);
  return out;
}

/** The strip's heading line. */
export function StripHead({ title, note, right }: { title: ReactNode; note?: ReactNode; right?: ReactNode }) {
  return <div className="nx-ag-btop"><span className="nx-b6 nx-cut">{title}</span>{note && <span className="nx-q nx-cut">{note}</span>}{right && <span className="nx-ag-bafter">{right}</span>}</div>;
}

/** Money over days: a step line, what was planned, where today is, what is picked. */
export function StepLine({ t0, t1, pts, plan, planLabel, color = "var(--nx-ink)", mark, today, zero = true, dots }: {
  t0: string; t1: string; pts: readonly Point[]; plan?: readonly Point[]; planLabel?: string; color?: string; mark?: Point | null; today: string; zero?: boolean; dots?: boolean;
}) {
  const [ref, { w, h }] = useSize<HTMLDivElement>();
  const a = ms(t0), b = Math.max(ms(t1), a + DAY);
  const all = [...pts, ...(plan ?? [])].map((p) => p[1]);
  const lo = Math.min(zero ? 0 : Infinity, ...all), hi0 = Math.max(zero ? 0 : -Infinity, ...all);
  const hi = hi0 === lo ? lo + 100 : hi0 + (hi0 - lo) * 0.08;
  const L = 4, R = 58, T = 8, B = 20;
  const X = (d: string | number) => L + ((typeof d === "number" ? d : ms(d)) - a) / (b - a) * (w - L - R);
  const Y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (h - T - B);
  const last = pts.at(-1);
  const path = useMemo(() => {
    let s = "";
    pts.forEach((p, i) => { s += i ? `H${X(p[0]).toFixed(1)}V${Y(p[1]).toFixed(1)}` : `M${X(p[0]).toFixed(1)} ${Y(p[1]).toFixed(1)}`; });
    return s;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pts, w, h, t0, t1, lo, hi]);
  const end = Math.min(ms(today), b);
  return (
    <div ref={ref} className="nx-ag-plot">
      {w > 80 && h > 40 && (
        <svg width={w} height={h} role="img" aria-label={last ? `${moneyText(last[1])} at the end` : "No data"}>
          {ticks(lo, hi, h < 90 ? 2 : 3).map((v) => <g key={v}><path d={`M${L} ${Y(v)}H${w - R}`} stroke="var(--nx-line)" /><text x={w - R + 6} y={Y(v) + 4} className="nx-ag-axt">{shortMoney(v)}</text></g>)}
          {months(a, b).map((m) => X(m.at) < w - R - 14 && <g key={m.at}><path d={`M${X(m.at)} ${h - B}v5`} stroke="var(--nx-line2)" /><text x={X(m.at) + 3} y={h - 5} className="nx-ag-axt">{m.label}</text></g>)}
          {plan && plan.length > 1 && <><path d={`M${plan.map((p) => `${X(p[0]).toFixed(1)} ${Y(p[1]).toFixed(1)}`).join("L")}`} fill="none" stroke="var(--nx-glyph)" strokeWidth="1.5" strokeDasharray="5 4" />{planLabel && <text x={X((ms(plan[0]![0]) + ms(plan.at(-1)![0])) / 2 + (b - a) * 0.12)} y={Y((plan[0]![1] + plan.at(-1)![1]) / 2) + 20} className="nx-ag-axt">{planLabel}</text>}</>}
          {end >= a && end <= b && <path d={`M${X(end)} ${T}V${h - B}`} stroke="var(--nx-accent)" strokeOpacity=".55" />}
          {pts.length > 0 && <path d={`${path}${last && ms(last[0]) < end ? `H${X(end).toFixed(1)}` : ""}`} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" />}
          {dots && pts.map((p, i) => <circle key={i} cx={X(p[0])} cy={Y(p[1])} r="3" fill={color} />)}
          {last && <><circle cx={Math.max(X(last[0]), Math.min(X(end), w - R))} cy={Y(last[1])} r="4.5" fill={color} stroke="var(--nx-insp)" strokeWidth="2" /><text x={Math.min(Math.max(X(last[0]), Math.min(X(end), w - R)) + 8, w - R - 64)} y={Math.max(T + 10, Y(last[1]) - 8)} className="nx-ag-pt">{roundMoney(last[1])}</text></>}
          {mark && <><path d={`M${X(mark[0])} ${T}V${h - B}`} stroke="var(--nx-ink)" /><circle cx={X(mark[0])} cy={Y(mark[1])} r="5" fill="var(--nx-accent)" stroke="var(--nx-insp)" strokeWidth="2" /></>}
        </svg>
      )}
    </div>
  );
}

export interface Week { start: string; in: number; out: number }
export function byWeek(rows: readonly { date: string; amount_cents: number }[], t0: string, t1: string): Week[] {
  const first = new Date(ms(t0));
  first.setDate(first.getDate() - ((first.getDay() + 6) % 7));
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const out: Week[] = [];
  for (let d = new Date(first); d.getTime() <= ms(t1); d.setDate(d.getDate() + 7)) out.push({ start: iso(d), in: 0, out: 0 });
  for (const r of rows) {
    const k = Math.floor((ms(r.date) - first.getTime() + DAY / 2) / (7 * DAY));
    const x = out[k];
    if (!x) continue;
    if (r.amount_cents >= 0) x.in += r.amount_cents; else x.out -= r.amount_cents;
  }
  return out;
}

/** Money in above the line, out below, week by week. Press a week to see its first line. */
export function WeekBars({ weeks, sel, onPick, color = "var(--nx-ink2)" }: { weeks: readonly Week[]; sel?: string | null; onPick?: (w: Week) => void; color?: string }) {
  const [ref, { w, h }] = useSize<HTMLDivElement>();
  const up = Math.max(1, ...weeks.map((x) => x.in)), down = Math.max(1, ...weeks.map((x) => x.out));
  const L = 4, R = 58, T = 6, B = 20;
  const span = up + down;
  const k = (h - T - B) / span;
  const zero = T + up * k;
  const step = (w - L - R) / Math.max(1, weeks.length);
  const bw = Math.max(2, Math.min(18, step * 0.62));
  let lastMonth = -1;
  return (
    <div ref={ref} className="nx-ag-plot">
      {w > 80 && h > 40 && weeks.length > 0 && (
        <svg width={w} height={h} role="img" aria-label="Money in and out by week">
          {[up, -down].map((v) => { const t = ticks(0, Math.abs(v), 3).at(-1) ?? 0; if (!t) return null; const y = zero - Math.sign(v) * t * k; return <g key={v}><path d={`M${L} ${y}H${w - R}`} stroke="var(--nx-line)" /><text x={w - R + 6} y={y + 4} className="nx-ag-axt">{shortMoney(Math.sign(v) * t)}</text></g>; })}
          <path d={`M${L} ${zero}H${w - R}`} stroke="var(--nx-line2)" />
          <text x={w - R + 6} y={zero + 4} className="nx-ag-axt">$0</text>
          {weeks.map((x, i) => {
            const cx0 = L + step * i + step / 2;
            const on = sel === x.start;
            const mo = new Date(ms(x.start)).getMonth();
            const label = mo !== lastMonth ? MO[mo] : null;
            lastMonth = mo;
            return (
              <g key={x.start} className={cx("nx-ag-wk", on && "nx-on")} onClick={onPick ? () => onPick(x) : undefined} data-tip={`Week of ${MO[mo]} ${new Date(ms(x.start)).getDate()}: ${moneyText(x.in)} in, ${moneyText(x.out)} out`}>
                <rect x={cx0 - step / 2} y={0} width={step} height={h - B} fill="transparent" />
                {x.in > 0 && <rect x={cx0 - bw / 2} y={zero - x.in * k} width={bw} height={Math.max(1.5, x.in * k)} rx="1.5" fill="var(--nx-ok)" opacity={sel && !on ? 0.45 : 1} />}
                {x.out > 0 && <rect x={cx0 - bw / 2} y={zero} width={bw} height={Math.max(1.5, x.out * k)} rx="1.5" fill={color} opacity={sel && !on ? 0.45 : 1} />}
                {on && <path d={`M${cx0} ${T}V${h - B}`} stroke="var(--nx-ink)" strokeWidth="1" strokeDasharray="2 3" />}
                {label && cx0 < w - R - 10 && <text x={cx0 - bw / 2} y={h - 5} className="nx-ag-axt">{label}</text>}
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}

/** Who is owed, or any set of named amounts, to one scale. */
export function NamedBars({ rows, max = 10 }: { rows: readonly { id: string; lead: ReactNode; name: string; cents: number; color: string; outline?: number; onClick?: () => void }[]; max?: number }) {
  const top = Math.max(1, ...rows.map((r) => r.cents + (r.outline ?? 0)));
  return (
    <div className="nx-ag-nbars">
      {rows.slice(0, max).map((r) => (
        <button type="button" key={r.id} className="nx-ag-nbar" onClick={r.onClick}>
          {r.lead}<span className="nx-cut">{r.name}</span>
          <span className="nx-ag-nb">{r.cents > 0 && <i style={{ width: `${(r.cents / top) * 100}%`, background: r.color }} />}{!!r.outline && <i className="nx-ol" style={{ width: `${(r.outline / top) * 100}%`, boxShadow: `inset 0 0 0 1.5px ${r.color}` }} />}</span>
          <span className="nx-num">{moneyText(r.cents + (r.outline ?? 0))}</span>
        </button>
      ))}
      {rows.length > max && <span className="nx-q">and {rows.length - max} more</span>}
    </div>
  );
}
