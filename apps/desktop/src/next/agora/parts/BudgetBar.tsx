import type { ReactNode } from "react";
import { moneyText, plural, subteamColor, cx, useSize } from "../../kit";
import type { BudgetRow, Subteam } from "../../../modules/purchasing/lib/api";
import { remaining } from "../../../modules/purchasing/lib/queue";
import { OverMark, SubteamChip, lineLabel } from "./bits";

export interface Seg { id: string; label: string; cents: number; on: boolean }

/**
 * What is left of one budget line and what these parts do to it, to scale. Past
 * zero the part beyond is hatched red and says by how much.
 */
export function BudgetBar({ line, team, segs, others = [], onOpen, right, none = "Nothing marked on this line" }: { line: BudgetRow; team: Subteam | undefined; segs: readonly Seg[]; others?: readonly Seg[]; onOpen?: () => void; right?: ReactNode; none?: string }) {
  const left = remaining(line);
  const used = segs.reduce((s, x) => s + x.cents, 0);
  const after = left - used;
  const lo = Math.min(0, after, left);
  const span = Math.max(left, 0) - lo || 1;
  const X = (v: number) => `${((v - lo) / span) * 100}%`;
  const W = (v: number) => `${(v / span) * 100}%`;
  let at = left;
  const [box, size] = useSize<HTMLDivElement>();
  // Names stand above their piece with a leader, right to left; one that has no room is in its tooltip only.
  const labels: { id: string; text: string; right: number; on: boolean }[] = [];
  if (size.w) {
    let edge = size.w;
    let z = left;
    for (const s of segs) {
      const a = z - s.cents;
      const l = ((Math.max(a, lo) - lo) / span) * size.w;
      const r = Math.min(edge, ((z - lo) / span) * size.w);
      z = a;
      const w = Math.min(260, s.label.length * 6.6 + 12);
      const end = Math.max(Math.min(r, size.w), Math.min(w, size.w));
      if (end > edge || end - w < 0 || end < l) continue;
      labels.push({ id: s.id, text: s.label, right: size.w - end, on: s.on });
      edge = end - w - 8;
    }
  }
  // Other requests waiting on this line, to the left of what is marked: not counted, only shown.
  const wait = others.reduce((s, x) => s + x.cents, 0);
  let w2 = after;
  return (
    <div className="nx-ag-budget">
      <div className="nx-ag-btop">
        {onOpen ? <button type="button" className="nx-ag-bname" onClick={onOpen}><SubteamChip s={team ? { code: team.code, name: lineLabel(line) } : { code: "", name: lineLabel(line) }} /></button> : <span className="nx-b6"><SubteamChip s={{ code: team?.code ?? "", name: lineLabel(line) }} /></span>}
        <span className="nx-q nx-cut">{segs.length ? `${segs.length > 1 ? `${plural(segs.length, "request")}, ` : ""}${moneyText(used)}` : none}{wait > 0 ? `. ${plural(others.length, "other")} waiting on it, ${moneyText(wait)}` : ""}</span>
        <span className={cx("nx-ag-bafter", after < 0 && "nx-danger")}>{right}{after < 0 && <OverMark />}<b>{moneyText(Math.abs(after))}</b> {after < 0 ? "over" : segs.length ? "left after" : "left"}</span>
      </div>
      <div ref={box} className="nx-ag-blab" aria-hidden>
        {labels.map((l) => <span key={l.id} className={cx("nx-cut", l.on ? "nx-b5" : "")} style={{ right: l.right }}>{l.text}</span>)}
      </div>
      <div className="nx-ag-bar" style={{ "--c": subteamColor(team?.code), "--s": subteamColor(team?.code, "soft") } as React.CSSProperties} role="img" aria-label={`${lineLabel(line)} has ${moneyText(left)} left, ${moneyText(after)} after`}>
        {left < 0 && <i className="nx-ag-hatch nx-old" style={{ left: X(left), width: W(-left) }} />}
        {after > 0 && <i className="nx-ag-rem" style={{ left: X(0), width: W(after) }} />}
        {others.map((o) => {
          const z = w2;
          const a = z - o.cents;
          w2 = a;
          if (z <= 0) return null;
          return <i key={o.id} className="nx-ag-oth" data-tip={`${o.label}, ${moneyText(o.cents)}, waiting too`} style={{ left: X(Math.max(a, lo)), width: W(z - Math.max(a, lo)) }} />;
        })}
        {segs.map((s) => {
          const z = at;
          const a = at - s.cents;
          at = a;
          const inA = Math.max(a, 0);
          return (
            <span key={s.id}>
              {z > 0 && <i className={cx("nx-ag-seg", s.on && "nx-on")} data-tip={`${s.label}, ${moneyText(s.cents)}`} style={{ left: X(inA), width: W(z - inA) }} />}
              {a < 0 && <i className="nx-ag-hatch" style={{ left: X(a), width: W(Math.min(z, 0) - a) }} />}
            </span>
          );
        })}
        {lo < 0 && <i className="nx-ag-zero" style={{ left: X(0) }} />}
      </div>
      <div className="nx-ag-ax nx-num">
        {left > 0 ? (
          <>
            <span style={lo < 0 ? { left: X(0), transform: "translateX(-50%)" } : { left: 0 }}>$0</span>
            <span className="nx-e">{moneyText(left)} left now</span>
          </>
        ) : (
          <>
            <span className="nx-e">$0</span>
            {left < 0 && <span style={{ left: `min(${X(left)}, calc(100% - 190px))` }}>{moneyText(-left)} over now</span>}
          </>
        )}
      </div>
    </div>
  );
}

/** No line covers it: say so, and who can change that. */
export function NoLine({ name, execs }: { name: string; execs: boolean }) {
  return (
    <div className="nx-ag-budget">
      <div className="nx-ag-btop"><span className="nx-b6">{name}</span><span className="nx-q nx-cut">No budget line you can see covers it{execs ? ". Set one in Budgets" : ""}.</span></div>
      <div className="nx-ag-bar nx-ag-bare" />
    </div>
  );
}
