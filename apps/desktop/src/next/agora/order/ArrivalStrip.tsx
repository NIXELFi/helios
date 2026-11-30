import { useMemo } from "react";
import { SubteamGlyph, cx, dayDiff, toDate, useSize } from "../../kit";
import type { Item } from "../../../modules/purchasing/lib/api";
import type { AgoraServices } from "../services";
import { firstTeam } from "../parts/bits";

const DAYS = 12;
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** What comes when: parts on the day they are expected, without a box on the day they are needed. */
export function ArrivalStrip({ a, sel, onPick }: { a: AgoraServices; sel: string | null; onPick: (id: string) => void }) {
  const moving = useMemo(() => a.pur.items.filter((i) => ["ORDERED", "BACKORDERED", "SHIPPED", "DELIVERED"].includes(i.status)), [a.pur.items]);
  const [box, size] = useSize<HTMLDivElement>();
  // Whole rows only: what does not fit is counted on the last one.
  const room = Math.max(1, Math.floor(((size.h || 90) - 18) / 22));
  const now = new Date();
  const days = Array.from({ length: DAYS }, (_, k) => iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + k)));
  const due = (i: Item, d: string, k: number) => !!i.est_delivery && (i.est_delivery === d || (k === 0 && i.est_delivery < d)) && i.status !== "DELIVERED";
  /** A day with parts gets the room the empty ones do not need: names can be read. */
  const wide = (d: string, k: number) => (moving.some((i) => due(i, d, k)) ? "minmax(0, 2.6fr)" : moving.some((i) => i.needed_by === d) ? "minmax(52px, 1.4fr)" : "minmax(52px, 0.5fr)");
  const code = (i: Item) => a.pur.subteams.find((s) => s.id === firstTeam(i))?.code;
  const noDate = moving.filter((i) => !i.est_delivery && i.status !== "DELIVERED").length;
  return (
    <div className="nx-ag-arr">
      <div className="nx-ag-btop"><span className="nx-b6">What comes when</span><span className="nx-q nx-cut">In a box on the day a part is expected, without one on the day it is needed.{noDate ? ` ${noDate} with no date.` : ""}</span></div>
      <div ref={box} className="nx-ag-days" style={{ gridTemplateColumns: days.map(wide).join(" ") }}>
        {days.map((d, k) => {
          const here = moving.filter((i) => due(i, d, k));
          const flags = moving.filter((i) => i.needed_by === d);
          const t = toDate(d);
          const all = here.length + flags.length;
          const rows = all > room ? room - 1 : room;
          const parcels = here.slice(0, flags.length && here.length >= rows && rows > 1 ? rows - 1 : rows);
          const shownFlags = flags.slice(0, Math.max(0, rows - parcels.length));
          const more = all - parcels.length - shownFlags.length;
          return (
            <div key={d} className={cx("nx-ag-day", k === 0 && "nx-now")}>
              <span className="nx-ag-dayh">{k === 0 ? "Today" : `${t.toLocaleDateString("en-US", { weekday: "short" })} ${t.getDate()}`}</span>
              {parcels.map((i) => (
                <button key={i.id} type="button" className={cx("nx-ag-parcel", sel === i.id && "nx-sel")} data-tip={`${i.title}${i.est_delivery && dayDiff(i.est_delivery) < 0 ? `, ${-dayDiff(i.est_delivery)} days late` : ""}`} onClick={() => onPick(i.id)}>
                  <SubteamGlyph code={code(i)} size={14} /><span className={cx("nx-cut", i.est_delivery! < d && "nx-b6")}>{i.title}</span>
                </button>
              ))}
              {shownFlags.map((i) => <button key={`f${i.id}`} type="button" className="nx-ag-flag nx-q" data-tip={`${i.title} is needed`} onClick={() => onPick(i.id)}><span className="nx-cut">{i.title}</span></button>)}
              {more > 0 && <span className="nx-q nx-s12 nx-ag-moreday">{more} more</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
