/* Tread left against distance, one line a corner. By date while no distance is logged between the readings. */
import type { TireSummary } from "@helios/paddock";
import { dateText, useSize } from "../../kit";
import { useHub } from "../hub";

export const HUE: Record<string, string> = { fl: "var(--nx-tr-speed)", fr: "var(--nx-tr-brake)", rl: "var(--nx-tr-aps)", rr: "var(--nx-tr-tps)", "": "var(--nx-glyph)" };
const H = 124;
export function WearStrip({ tires, value, onPick }: { tires: TireSummary[]; value: string | null; onPick: (id: string) => void }) {
  const { dist } = useHub();
  const [box, { w }] = useSize<HTMLDivElement>();
  const day = (d: string) => new Date(`${d}T12:00`).getTime();
  const spread = Math.max(0, ...tires.map((t) => (t.points.length ? t.points[t.points.length - 1]!.km - t.points[0]!.km : 0)));
  const byKm = spread >= 5;
  const lines = tires.map((t) => ({ t, p: t.points.filter((q) => byKm || q.date).map((q) => ({ x: byKm ? q.km : day(q.date), mm: q.mm, date: q.date })) })).filter((l) => l.p.length);
  if (!lines.some((l) => l.p.length > 1)) return null;
  const xs = lines.flatMap((l) => l.p.map((q) => q.x)).concat(byKm ? tires.map((t) => t.km) : []);
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  const top = Math.max(...lines.flatMap((l) => l.p.map((q) => q.mm)));
  const x = (v: number) => 46 + ((v - x0) / (x1 - x0 || 1)) * Math.max(1, w - 46 - 96);
  const y = (v: number) => 10 + (1 - v / top) * (H - 38);
  const ends = lines.map((l) => ({ l, y: y(l.p[l.p.length - 1]!.mm) })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) ends[i]!.y = Math.max(ends[i]!.y, ends[i - 1]!.y + 15);
  const over = ends.length ? Math.max(0, ends[ends.length - 1]!.y - (H - 24)) : 0;
  const marks = byKm ? [x0, (x0 + x1) / 2, x1] : [...new Set(xs)];
  return (
    <div className="nx-bn-stripwrap">
      <div className="nx-striphead"><span className="nx-b6">Thinnest tread</span><span className="nx-q">{byKm ? `mm, against distance` : "mm, by date. No distance is logged between these readings"}</span></div>
      <div ref={box} className="nx-bn-plot" style={{ height: H }}>
        {w > 0 && <svg width={w} height={H} role="img" aria-label="Tread left over the life of the set">
          {[0, Math.round(top / 2), Math.round(top)].map((v) => <g key={v}><line x1={46} x2={w - 96} y1={y(v)} y2={y(v)} className="nx-bn-grid" /><text x={38} y={y(v) + 4} textAnchor="end" className="nx-bn-ax">{v}</text></g>)}
          {marks.map((v) => <text key={v} x={x(v)} y={H - 5} textAnchor="middle" className="nx-bn-ax">{byKm ? dist(v, 0) : dateText(new Date(v).toISOString().slice(0, 10))}</text>)}
          {lines.map(({ t, p }) => {
            const on = !value || value === t.tire.id;
            const c = HUE[t.tire.corner]!;
            return <g key={t.tire.id} opacity={on ? 1 : 0.35}>
              <path d={p.map((q, i) => `${i ? "L" : "M"}${x(q.x).toFixed(1)} ${y(q.mm).toFixed(1)}`).join("")} fill="none" stroke={c} strokeWidth={value === t.tire.id ? 3 : 2} />
              {byKm && t.depth_now_mm != null && t.km > p[p.length - 1]!.x && <path d={`M${x(p[p.length - 1]!.x)} ${y(p[p.length - 1]!.mm)}L${x(t.km)} ${y(t.depth_now_mm)}`} stroke={c} strokeWidth={2} strokeDasharray="4 4" />}
              {p.map((q, i) => <circle key={i} cx={x(q.x)} cy={y(q.mm)} r={4} fill={c} stroke="var(--nx-insp)" strokeWidth={2}><title>{`${q.mm.toFixed(2)} mm${q.date ? `, ${dateText(q.date)}` : ", new"}, ${dist(t.points[i]?.km ?? 0)}`}</title></circle>)}
            </g>;
          })}
        </svg>}
        {w > 0 && ends.map(({ l, y: at }) => <button key={l.t.tire.id} type="button" className="nx-bn-lab nx-s12" style={{ left: w - 84, top: at - over }} aria-pressed={value === l.t.tire.id} onClick={() => onPick(l.t.tire.id)}><i style={{ background: HUE[l.t.tire.corner] }} />{(l.t.tire.corner || l.t.tire.serial.slice(-3)).toUpperCase()} <span className="nx-num nx-q">{l.p[l.p.length - 1]!.mm.toFixed(1)}</span></button>)}
      </div>
    </div>
  );
}
