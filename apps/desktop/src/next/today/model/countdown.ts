import type { TeamRole } from "@helios/pm-ui";
import { dayDiff, plural, toDate } from "../../kit/format";

/** The car's countdown, as the server keeps it (pm.project_countdowns). */
export interface Countdown {
  projectId: string;
  label: string;
  /** `YYYY-MM-DD`, a calendar day. */
  date: string;
  setBy: string | null;
  updatedAt: string | null;
}

export interface CountdownWords {
  /** `42 days to Competition`, `1 day to Competition`, `Today: Competition`. */
  line: string;
  /** `Thursday, May 14`, with the year when it is not this one. */
  day: string;
  days: number;
}

/** What the line says on `now`. Null once the day has passed: a countdown to nothing is not shown. */
export function countdownWords(c: Pick<Countdown, "label" | "date"> | null | undefined, now: Date): CountdownWords | null {
  if (!c || !/^\d{4}-\d{2}-\d{2}/.test(c.date)) return null;
  const at = toDate(c.date.slice(0, 10));
  if (Number.isNaN(at.getTime())) return null;
  const days = dayDiff(at, now);
  if (days < 0) return null;
  const label = c.label.trim();
  const line = days === 0 ? `Today: ${label}` : `${plural(days, "day")} to ${label}`;
  const opts: Intl.DateTimeFormatOptions = { weekday: "long", month: "long", day: "numeric" };
  if (at.getFullYear() !== now.getFullYear()) opts.year = "numeric";
  return { line, day: at.toLocaleDateString("en-US", opts), days };
}

/**
 * Who sets it: an admin of the car, the same rule as milestones and seasons
 * (projects/model/rules.ts) and the same question the server's RLS asks
 * (pm.effective_role(uid, project, null) = 'admin'). Null means go.
 */
export function whyNotCountdown(role: TeamRole | null | undefined, ready = true): string | null {
  if (role === "admin") return null;
  if (!ready) return "Checking what you can do.";
  return "Admins of the car set the countdown.";
}

export const LABEL_MAX = 60;

/** The form's own check, before anything is sent. Null: fine. */
export function countdownProblem(label: string, date: string | null, now: Date): string | null {
  const l = label.trim();
  if (!l) return "Say what it counts to.";
  if (l.length > LABEL_MAX) return `At most ${LABEL_MAX} letters.`;
  if (!date) return "Give it a day.";
  if (dayDiff(toDate(date), now) < 0) return "That day has passed.";
  return null;
}
