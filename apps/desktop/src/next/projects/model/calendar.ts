import type { CalendarEvent } from "@helios/pm-ui";
import { dayIso, dayNumber } from "@pm/lib/taskGraph";
import type { GcalEvent } from "@pm/lib/useGcalEvents";

/** Sunday on or before. */
export const sunday = (n: number): number => n - ((((n + 4) % 7) + 7) % 7);

const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/**
 * Days an event falls on between two day numbers. A monthly event keeps its day
 * of the month (Jan 31, Feb 28, Mar 31), it does not drift (BUGS-pm D13).
 */
export function occurrences(e: Pick<CalendarEvent, "date" | "recurrence" | "recurrence_end">, from: number, to: number): number[] {
  const start = dayNumber(e.date);
  if (!Number.isFinite(start)) return [];
  const rec = e.recurrence ?? "none";
  if (rec === "none") return start >= from && start <= to ? [start] : [];
  const end = Math.min(to, e.recurrence_end ? dayNumber(e.recurrence_end) : to);
  const out: number[] = [];
  if (rec === "monthly") {
    const y0 = Number(e.date.slice(0, 4));
    const m0 = Number(e.date.slice(5, 7));
    const d0 = Number(e.date.slice(8, 10));
    for (let k = 0; k < 600; k++) {
      const m = m0 - 1 + k;
      const y = y0 + Math.floor(m / 12);
      const mo = (m % 12) + 1;
      const n = dayNumber(`${y}-${String(mo).padStart(2, "0")}-${String(Math.min(d0, lastDay(y, mo))).padStart(2, "0")}`);
      if (n > end) break;
      if (n >= from) out.push(n);
    }
    return out;
  }
  const step = rec === "daily" ? 1 : 7;
  let n = start;
  if (n < from) n += Math.ceil((from - n) / step) * step;
  for (; n <= end; n += step) out.push(n);
  return out;
}

const localDay = (d: Date): number => dayNumber(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);

/** Days a Google event covers between two day numbers. Its end is not part of it: one that ends at midnight stops the day before. */
export function gcalDays(g: Pick<GcalEvent, "startsAt" | "endsAt">, from: number, to: number): number[] {
  const start = localDay(g.startsAt);
  const end = g.endsAt ? Math.max(start, localDay(new Date(g.endsAt.getTime() - 1))) : start;
  const out: number[] = [];
  for (let d = Math.max(start, from); d <= Math.min(end, to); d++) out.push(d);
  return out;
}

/** What a drop on a day would set, or why it cannot. */
export function moveEnd(t: { start_date: string | null; due_date: string | null }, edge: "start" | "due", day: number): { start_date?: string; due_date?: string } | { why: string } {
  const iso = dayIso(day);
  if (edge === "start") {
    if (t.due_date && iso > t.due_date) return { why: "It cannot start after it is due." };
    return { start_date: iso };
  }
  if (t.start_date && iso < t.start_date) return { why: "It cannot be due before it starts." };
  return { due_date: iso };
}

/** The whole task by some days, its length kept. */
export function shiftDates(t: { start_date: string | null; due_date: string | null }, by: number): { start_date?: string; due_date?: string } {
  return {
    ...(t.start_date ? { start_date: dayIso(dayNumber(t.start_date) + by) } : {}),
    ...(t.due_date ? { due_date: dayIso(dayNumber(t.due_date) + by) } : {}),
  };
}
