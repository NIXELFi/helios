import { dateText, rangeText, toDate } from "../kit";

/** Today, as a local calendar day. */
export function dayOf(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** `Dec 8`, whatever today is: plan heads and spans. */
export const shortDay = (iso: string): string => {
  const d = toDate(iso.slice(0, 10));
  return `${MO[d.getMonth()]} ${d.getDate()}`;
};

/** `Nov 28 to Dec 4`, `Dec 4`, `from Dec 4`, `no dates`. */
export function spanText(start: string | null, due: string | null): string {
  if (start && due) {
    if (start.slice(0, 10) === due.slice(0, 10)) return shortDay(due);
    const a = shortDay(start);
    const b = shortDay(due);
    if (start.slice(0, 4) !== due.slice(0, 4)) return `${a} to ${b}`;
    return a.slice(0, 3) === b.slice(0, 3) ? `${a} to ${b.slice(4)}` : rangeText(start.slice(0, 10), due.slice(0, 10), toDate(due.slice(0, 10)));
  }
  if (due) return shortDay(due);
  if (start) return `from ${shortDay(start)}`;
  return "no dates";
}

export const when = (iso: string): string => dateText(iso, { time: true });
