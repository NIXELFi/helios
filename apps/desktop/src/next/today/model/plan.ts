import type { Milestone, TaskDependency, TaskRow } from "@helios/pm-ui";
import { dateText, dayDiff, dueText, plural, rangeText, toDate } from "../../kit";
import { inTeams, isLate, isMine, isOpen, isUnowned, openBefore, statusWords, waitsOn } from "./tasks";

export const DAYS = 10;
const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function dayHeads(now: Date, days = DAYS): { label: string; today: boolean }[] {
  return Array.from({ length: days }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    return { label: `${WD[d.getDay()]} ${d.getDate()}`, today: i === 0 };
  });
}

export type BarKind = "solid" | "soft" | "hatch" | "open" | "tail" | "ship";
export interface Bar {
  id: string;
  kind: BarKind;
  task: TaskRow | null;
  /** Days from today, start inclusive, end exclusive. May reach past the window. */
  a: number;
  z: number;
  /** Cut at the window's edges: that end is square. */
  cutStart: boolean;
  cutEnd: boolean;
  label: string;
  /** Regular weight after the name: `, waiting on Luca`. */
  add: string | null;
  strongAdd?: boolean;
  owner: string | null;
  /** Subteam code, the hue. */
  code: string | null;
  /** What a screen reader and the tooltip say. */
  describe: string;
  /** Drawn to the right of a bar too short for its name. */
  outside: boolean;
  open?: () => void;
}

export interface Ship { id: string; title: string; eta: string; open?: () => void }

export interface PlanInput {
  tasks: readonly TaskRow[];
  deps: readonly TaskDependency[];
  uid: string;
  teams: ReadonlySet<string>;
  now: Date;
  days?: number;
  ships?: readonly Ship[];
}

/** What the ten days hold for me and my subteams, most mine first. A task with no real date is not drawn. */
export function planBars({ tasks, deps, uid, teams, now, days = DAYS, ships = [] }: PlanInput): Bar[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const out: { rank: number; bar: Bar }[] = [];
  const tails = new Set<string>();
  for (const t of tasks) {
    if (!isOpen(t)) continue;
    const mine = isMine(t, uid);
    if (mine) for (const p of openBefore(t, deps, byId)) if (!isMine(p, uid) && isLate(p, now)) tails.add(p.id);
    if (!mine && !inTeams(t, teams)) continue;
    const due = valid(t.due_date);
    if (!due) continue;
    const z = dayDiff(due, now) + 1;
    const startDate = valid(t.start_date);
    const a = Math.min(startDate ? dayDiff(startDate, now) : z - 1, z - 1);
    if (z <= 0 || a >= days) continue;
    const before = openBefore(t, deps, byId);
    const who = waitsOn(before, uid);
    const none = isUnowned(t);
    const add = who && t.status === "blocked" ? `waiting on ${who}` : none ? "no owner" : t.status === "blocked" ? "blocked" : null;
    const kind: BarKind = t.status === "blocked" ? "hatch" : none ? "open" : t.status === "not_started" ? "soft" : "solid";
    out.push({
      rank: mine ? 0 : t.status === "blocked" ? 1 : none ? 3 : 2,
      bar: {
        id: t.id, kind, task: t, a, z, cutStart: a < 0, cutEnd: z > days, label: t.title, add, owner: t.owner?.name ?? t.owners?.[0]?.name ?? null,
        code: t.subteam?.code ?? null, outside: false,
        describe: `${t.title}. ${t.owner?.name ?? "No owner"}, ${startDate ? rangeText(startDate, due, now) : dateText(due, { column: true, now })}. ${statusWords[t.status]}${who ? `, waiting on ${who}` : ""}.`,
      },
    });
  }
  for (const id of tails) {
    const t = byId.get(id)!;
    out.push({
      rank: 1.5,
      bar: {
        id: `tail:${t.id}`, kind: "tail", task: t, a: 0, z: 0, cutStart: false, cutEnd: false, label: t.title, add: dueText(t.due_date, now), strongAdd: true,
        owner: t.owner?.name ?? null, code: t.subteam?.code ?? null, outside: true,
        describe: `${t.title}. ${t.owner?.name ?? "No owner"}. ${dueText(t.due_date, now)}. You are waiting on it.`,
      },
    });
  }
  for (const s of ships) {
    const a = dayDiff(s.eta, now);
    if (a < 0 || a >= days) continue;
    out.push({
      rank: 2.5,
      bar: { id: `ship:${s.id}`, kind: "ship", task: null, a, z: a, cutStart: false, cutEnd: false, label: `${s.title} arrives`, add: null, owner: null, code: null, outside: true, describe: `${s.title} arrives ${dateText(s.eta)}.`, open: s.open },
    });
  }
  return out.sort((x, y) => x.rank - y.rank || x.bar.a - y.bar.a || x.bar.z - y.bar.z || x.bar.label.localeCompare(y.bar.label)).map((x) => x.bar);
}

/** Impossible dates exist in the data. They are not drawn. */
function valid(d: string | null | undefined): string | null {
  if (!d) return null;
  const x = toDate(d);
  const y = x.getFullYear();
  return Number.isNaN(x.getTime()) || y < 2000 || y > 2100 ? null : d;
}

/**
 * First fit into lanes. A label never overlaps a bar that is not its own: a bar
 * too short for its name carries it outside and holds that room. Names may be
 * cut inside a bar only when the bar is at least `minInside` wide.
 */
export function packLanes(bars: readonly Bar[], opts: { lanes: number; dayW: number; measure: (text: string) => number; days?: number; minInside?: number }): { lanes: Bar[][]; hidden: Bar[] } {
  const days = opts.days ?? DAYS;
  const minInside = opts.minInside ?? 150;
  const total = days * opts.dayW;
  const gap = 6;
  const lanes: { bars: Bar[]; taken: [number, number][] }[] = Array.from({ length: opts.lanes }, () => ({ bars: [], taken: [] }));
  const hidden: Bar[] = [];
  for (const b of bars) {
    const x0 = Math.max(0, b.a) * opts.dayW;
    const free = b.kind === "ship" || b.kind === "tail";
    const x1 = free ? x0 : Math.min(days, b.z) * opts.dayW - 3;
    const words = opts.measure(b.label + (b.add ? `, ${b.add}` : "")) + 4;
    const lead = b.kind === "ship" ? 42 : b.kind === "tail" ? 46 : 32;
    const bare = opts.measure(b.label) + 4;
    const room = x1 - x0 - lead;
    // Whole name inside, else whole name outside, else cut inside.
    const ways: { outside: boolean; end: number }[] = [];
    if (free) ways.push({ outside: true, end: Math.min(total + 24, x0 + lead + words) });
    else {
      if (room >= bare || room + lead >= minInside * 1.6) ways.push({ outside: false, end: x1 });
      else {
        if (x1 + 8 + words <= total + 16) ways.push({ outside: true, end: x1 + 8 + words });
        if (room >= 40) ways.push({ outside: false, end: x1 });
      }
    }
    let placed = false;
    for (const w of ways) {
      const lane = lanes.find((l) => l.taken.every(([s, e]) => w.end + gap <= s || x0 >= e + gap));
      if (!lane) continue;
      lane.taken.push([x0, w.end]);
      lane.bars.push({ ...b, outside: w.outside });
      placed = true;
      break;
    }
    if (!placed) hidden.push(b);
  }
  for (const l of lanes) l.bars.sort((p, q) => p.a - q.a);
  return { lanes: lanes.map((l) => l.bars).filter((l) => l.length > 0), hidden };
}

/* ---------- the season ---------- */

export interface Flag { id: string; name: string; /** What is drawn: the name, or what is short for it. */ label: string; date: string; x: number; past: boolean; row: "up" | "down"; showDate: boolean; showName: boolean; end: boolean }
export interface Season { flags: Flag[]; today: number; window: [number, number] }

/** `Chassis design freeze`, then `Design freeze`, then `Freeze`: what the team would say when there is little room. */
export function shortNames(name: string): string[] {
  const words = name.trim().split(/\s+/);
  const up = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
  const out = [name.trim()];
  const bare = words.length > 1 && /^(IC|EV|CV)$/i.test(words[words.length - 1]!) ? words.slice(0, -1) : words;
  if (bare.length < words.length) out.push(bare.join(" "));
  if (bare.length > 2) out.push(up(bare.slice(-2).join(" ")));
  if (bare.length > 1 && bare[bare.length - 1]!.length > 4) out.push(up(bare[bare.length - 1]!));
  return [...new Set(out)];
}

/** True to scale. Every label that can be drawn is: on the upper or the lower line, before or after its flag, shorter when it must be. Dates come last. */
export function season(milestones: readonly Milestone[], now: Date, width: number, measure: (t: string) => number, days = DAYS): Season | null {
  const ms = milestones.filter((m) => valid(m.target_date)).sort((a, b) => a.target_date.localeCompare(b.target_date));
  if (ms.length === 0 || width < 160) return null;
  const at = ms.map((m) => dayDiff(m.target_date, now));
  // One past milestone gives the line a start; older ones are history.
  const firstAhead = at.findIndex((n) => n >= 0);
  const from = firstAhead < 0 ? Math.max(0, ms.length - 1) : Math.max(0, firstAhead - 1);
  const shown = ms.slice(from);
  const days0 = Math.min(0, at[from]!);
  const days1 = Math.max(days + 4, at[at.length - 1]!);
  const span = days1 - days0 || 1;
  const x = (d: number) => ((d - days0) / span) * width;
  const rows: Record<"up" | "down", [number, number][]> = { up: [], down: [] };
  // Today's own word sits on the lower line.
  const tx = x(0);
  rows.down.push([tx - 2, tx + measure("Today") + 6]);
  const order = shown.map((_, i) => i).sort((i, j) => Number(at[from + i]! < 0) - Number(at[from + j]! < 0) || i - j);
  const made = new Map<number, Flag & { seg: [number, number] | null }>();
  const free = (row: "up" | "down", seg: [number, number], but?: [number, number]) => seg[0] >= -2 && seg[1] <= width + 20 && rows[row].every((r) => r === but || seg[1] + 10 <= r[0] || seg[0] >= r[1] + 10);

  interface Way { name: string; row: "up" | "down"; end: boolean; seg: [number, number] }
  let ahead = 0;
  const ways = new Map<number, { way: Way; cost: number }[]>();
  for (const i of order) {
    const past = at[from + i]! < 0;
    const px = x(at[from + i]!);
    const upFirst = past || ahead % 2 === 0;
    if (!past) ahead++;
    const list: { way: Way; cost: number }[] = [];
    shortNames(shown[i]!.name).forEach((name, k) => {
      const w = measure(name);
      for (const row of ["up", "down"] as const) {
        for (const end of [false, true]) {
          const seg: [number, number] = end ? [px + 9 - w, px + 9] : [px, px + w];
          list.push({ way: { name, row, end, seg }, cost: k * 10 + (end ? 3 : 0) + (row === (upFirst ? "up" : "down") ? 0 : 1) });
        }
      }
    });
    ways.set(i, list.sort((p, q) => p.cost - q.cost));
  }
  // The cheapest way to name them all; one without a name costs more than any short one.
  let best: { cost: number; pick: Map<number, Way> } | null = null;
  let tries = 0;
  const pick = new Map<number, Way>();
  const walk = (n: number, cost: number): void => {
    if (tries++ > 30_000 || (best && cost >= best.cost)) return;
    if (n === order.length) {
      best = { cost, pick: new Map(pick) };
      return;
    }
    const i = order[n]!;
    for (const { way, cost: c } of ways.get(i)!) {
      if (!free(way.row, way.seg)) continue;
      rows[way.row].push(way.seg);
      pick.set(i, way);
      walk(n + 1, cost + c);
      pick.delete(i);
      rows[way.row].pop();
    }
    walk(n + 1, cost + (at[from + i]! < 0 ? 150 : 200));
  };
  walk(0, 0);
  for (const i of order) {
    const m = shown[i]!;
    const w = (best as { pick: Map<number, Way> } | null)?.pick.get(i);
    if (w) rows[w.row].push(w.seg);
    made.set(i, { id: m.id, name: m.name, label: w?.name ?? m.name, date: m.target_date, x: x(at[from + i]!), past: at[from + i]! < 0, row: w?.row ?? "up", showDate: false, showName: !!w, end: w?.end ?? false, seg: w?.seg ?? null });
  }
  // Dates for every one that is ahead and named, or for none: a line where some
  // have a date and some do not reads as missing.
  const dated = new Map<number, Flag & { seg: [number, number] | null }>();
  const fits = order.every((i) => {
    const f = made.get(i)!;
    if (f.past) return true;
    if (!f.seg) return false;
    const date = measure(` ${dateText(f.date, { column: true, now })}`);
    const px = f.x;
    const w = f.seg[1] - f.seg[0] + date;
    const end = f.end;
    const wide: [number, number] = end ? [px + 9 - w, px + 9] : [px, px + w];
    if (!free(f.row, wide, f.seg)) return false;
    rows[f.row][rows[f.row].indexOf(f.seg)] = wide;
    dated.set(i, { ...f, end, showDate: true, seg: wide });
    return true;
  });
  if (fits) for (const [i, f] of dated) made.set(i, f);
  const flags = shown.map((_, i) => { const { seg: _s, ...f } = made.get(i)!; return f as Flag; });
  return { flags, today: tx, window: [tx, x(days)] };
}

export function nextMilestone(milestones: readonly Milestone[], now: Date): Milestone | null {
  return milestones.filter((m) => valid(m.target_date) && dayDiff(m.target_date, now) >= 0).sort((a, b) => a.target_date.localeCompare(b.target_date))[0] ?? null;
}
export function planTitle(m: Milestone | null, now: Date): string {
  if (!m) return "Next ten days";
  const n = dayDiff(m.target_date, now);
  return n === 0 ? `${m.name} is today` : n === 1 ? `${m.name} is tomorrow` : `${m.name} in ${plural(n, "day")}`;
}
