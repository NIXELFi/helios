/* Distance adding up over the season. Each dot is a test day, and opens it. */
import { dateText, useSize } from "../../kit";
import { useHub } from "../hub";

const H = 116;
export function useSteps() {
  const { sessions } = useHub();
  const days = [...sessions].reverse().filter((s) => s.session.date);
  let sum = 0;
  return days.map((s) => ({ s, at: new Date(`${s.session.date}T12:00`).getTime(), from: sum, to: (sum += s.km) }));
}
export function SeasonStrip({ height = H, onOpen, big }: { height?: number; onOpen?: (id: string) => void; big?: boolean }) {
  const { dist, sessions, total } = useHub();
  const [box, { w }] = useSize<HTMLDivElement>();
  const steps = useSteps();
  if (!steps.length) return null;
  const DAY = 864e5;
  const t0 = steps[0]!.at - 4 * DAY, t1 = Math.max(steps[steps.length - 1]!.at + 3 * DAY, t0 + 14 * DAY);
  const top = steps[steps.length - 1]!.to || 1;
  const L = 24, R = 96;
  const x = (t: number) => L + ((t - t0) / (t1 - t0)) * Math.max(1, w - L - R);
  const y = (km: number) => 14 + (1 - km / top) * (height - 50);
  const d = `M${x(t0)} ${y(0)}` + steps.map((s) => `H${x(s.at).toFixed(1)}V${y(s.to).toFixed(1)}`).join("") + `H${x(t1).toFixed(1)}`;
  const step = [7, 14, 30, 61, 92, 183].find((n) => (t1 - t0) / (n * DAY) <= Math.max(2, w / 170)) ?? 365;
  const ticks: number[] = [];
  for (let t = t0 + 2 * DAY; t < t1; t += step * DAY) ticks.push(t);
  return (
    <div className="nx-bn-stripwrap">
      {!big && <div className="nx-striphead"><span className="nx-b6">Distance</span><span className="nx-q nx-num">{sessions.length === 1 ? "1 test day" : `${sessions.length} test days`}</span></div>}
      <div ref={box} className="nx-bn-plot" style={{ height }}>
        {w > 0 && <svg width={w} height={height} aria-hidden>
          {ticks.map((t) => <text key={t} x={x(t)} y={height - 6} textAnchor="middle" className="nx-bn-ax">{dateText(new Date(t).toISOString().slice(0, 10), { column: true })}</text>)}
          <line x1={L} x2={w - R} y1={y(0)} y2={y(0)} className="nx-bn-grid" />
          <path d={`${d}V${y(0)}H${x(t0)}z`} fill="var(--nx-tr-speed)" opacity={0.12} />
          <path d={d} fill="none" stroke="var(--nx-tr-speed)" strokeWidth={big ? 3 : 2} />
        </svg>}
        {w > 0 && steps.map((s) => {
          const say = `${s.s.session.name}, ${dateText(s.s.session.date)}, ${dist(s.s.km)}`;
          const pos = { left: x(s.at), top: y(s.to) };
          return onOpen ? <button key={s.s.session.id} type="button" className="nx-pk-dot" style={pos} aria-label={say} data-tip={say} onClick={() => onOpen(s.s.session.id)} /> : <i key={s.s.session.id} className="nx-pk-dot" style={pos} />;
        })}
        {w > 0 && <span className="nx-pk-end nx-b6 nx-num" style={{ left: x(t1) + 8, top: y(top) }}>{dist(total.km)}</span>}
      </div>
    </div>
  );
}
