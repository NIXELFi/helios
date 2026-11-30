/**
 * One formatter for every date, size and amount in the new look.
 * today `2:08 PM`, within six days `Friday 4:48 PM` (or `Friday` in lists),
 * this year `Dec 8`, otherwise `Jan 2, 2027`. Never `Dec 04`.
 */
import { differenceInCalendarDays } from "date-fns";

export type DateLike = Date | string | number;

const WD = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
const MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A bare `2026-12-08` is a local calendar day, never UTC midnight. */
export function toDate(v: DateLike): Date {
  if (v instanceof Date) return v;
  if (typeof v === "string") {
    const m = DATE_ONLY.exec(v);
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }
  return new Date(v);
}
const hasTime = (v: DateLike) => !(typeof v === "string" && DATE_ONLY.test(v));

/** Calendar days from now: 0 today, -1 yesterday, 1 tomorrow. */
export const dayDiff = (v: DateLike, now: DateLike = new Date()): number => differenceInCalendarDays(toDate(v), toDate(now));

export function timeText(v: DateLike): string {
  const d = toDate(v);
  const h = d.getHours();
  return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

export function dateText(v: DateLike | null | undefined, opts: { time?: boolean; column?: boolean; now?: DateLike } = {}): string {
  if (v === null || v === undefined || v === "") return "";
  const d = toDate(v);
  if (Number.isNaN(d.getTime())) return "";
  const now = toDate(opts.now ?? new Date());
  const n = dayDiff(d, now);
  const t = hasTime(v);
  if (n === 0) return t ? timeText(d) : "Today";
  if (n < 0 && n > -7) return WD[d.getDay()]! + (opts.time && t ? " " + timeText(d) : "");
  let s = `${MO[d.getMonth()]} ${d.getDate()}`;
  if (d.getFullYear() !== now.getFullYear() && !(opts.column && Math.abs(n) < 330)) s += `, ${d.getFullYear()}`;
  if (opts.time && t) s += ` ${timeText(d)}`;
  return s;
}

/** `Sunday, November 29`. */
export const longDate = (v: DateLike): string =>
  toDate(v).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });

/** When something is due, as a column. */
export function dueText(v: DateLike | null | undefined, now: DateLike = new Date()): string {
  if (!v) return "";
  const n = dayDiff(v, now);
  if (n < 0) return `${plural(-n, "day")} late`;
  if (n === 0) return "Today";
  if (n === 1) return "Tomorrow";
  if (n < 7) return WD[toDate(v).getDay()]!;
  return dateText(v, { column: true, now });
}

/** `Nov 28 to Dec 4`. */
export function rangeText(a: DateLike, b: DateLike, now: DateLike = new Date()): string {
  const f = (v: DateLike) => {
    const d = toDate(v);
    return `${MO[d.getMonth()]} ${d.getDate()}` + (d.getFullYear() !== toDate(now).getFullYear() ? `, ${d.getFullYear()}` : "");
  };
  return `${f(a)} to ${f(b)}`;
}

/** How long someone has had something: `19 days`, `3 hours`, `4 s`. */
export function ageText(v: DateLike, now: DateLike = new Date()): string {
  const ms = Math.max(0, toDate(now).getTime() - toDate(v).getTime());
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return plural(m, "minute");
  const d = -dayDiff(v, now);
  if (d < 1) return plural(Math.floor(m / 60), "hour");
  return plural(d, "day");
}

export const plural = (n: number, one: string, many = one + "s"): string => `${count(n)} ${n === 1 ? one : many}`;
export const count = (n: number): string => n.toLocaleString("en-US");

export function sizeText(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return "";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1000) return `${Math.round(kb)} KB`;
  const mb = kb / 1024;
  if (mb < 1000) return `${mb >= 100 ? Math.round(mb) : mb.toFixed(1).replace(/\.0$/, "")} MB`;
  return `${(mb / 1024).toFixed(1)} GB`;
}

export function moneyText(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return "";
  const s = (Math.abs(cents) / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${cents < 0 ? "-" : ""}$${s}`;
}

/** `-0.543`, `+0.049`. A gap is always signed. */
export const gapText = (s: number, digits = 3): string => (s < 0 ? "-" : "+") + Math.abs(s).toFixed(digits);

export function splitName(name: string): [stem: string, ext: string] {
  const i = name.lastIndexOf(".");
  return i > 0 && name.length - i <= 8 ? [name.slice(0, i), name.slice(i)] : [name, ""];
}

/** Middle truncation that keeps the extension, for a known width in px. */
export function middle(text: string, fits: (t: string) => boolean): string {
  if (fits(text)) return text;
  const [stem, ext] = splitName(text);
  // A whole last word where there is room for one.
  const word = nameTail(stem);
  const end = word && fits(`${stem.slice(0, 2)}...${word}${ext}`) ? word : stem.slice(Math.max(0, stem.length - 5));
  const tail = end + ext;
  let lo = 1;
  let hi = Math.max(1, stem.length - end.length);
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (fits(stem.slice(0, mid).trimEnd() + "..." + tail.trimStart())) lo = mid;
    else hi = mid - 1;
  }
  return stem.slice(0, lo).trimEnd() + "..." + tail.trimStart();
}

/**
 * The end of a long name that stays when its middle is cut: whole words, three to
 * twelve characters. The separator before it goes with the part that is cut, so
 * the whole name reads unchanged when it fits and shows no hole when it does not.
 */
export function nameTail(stem: string): string {
  if (stem.length <= 12) return "";
  const sep = /[\s_.-]/;
  for (let k = 3; k <= 12; k++) {
    const i = stem.length - k;
    const c = stem[i]!;
    const p = stem[i - 1] ?? "";
    if (sep.test(c)) continue;
    if (sep.test(p) || (/[A-Z]/.test(c) && /[a-z0-9]/.test(p))) return stem.slice(i);
  }
  return stem.slice(-4);
}
