import { addLoads, cyclesOf, damageAt, estimated, noLoads, rateFor, ratesOf, type BarLink, type Cycles, type LoadRates } from "./fatigue";
import { cornersOf, type CarModels, type CornerSum } from "./corners";
import { CORNERS, type Bar, type Loads, type Running, type Data, type Issue, type Part, type Run, type Session, type Tire, type TireMeasurement, type RunMetrics, type SourceHealth, type SpeedSource } from "./types";
import { patternOf, type Pattern } from "./wear";

// Every total is worked out from the runs each time. Nothing here is stored, so
// correcting a date, a tire or a run corrects the whole history with it.

export interface CountedRun {
  run: Run;
  session: Session;
  km: number;
  engine_h: number;
  /** The session that already counts this run, when this is a copy. */
  copyOf: Session | null;
  counted: boolean;
}

const runKm = (r: Run) => (r.distance_override_m ?? r.metrics?.distanceM ?? 0) / 1000;

/** A run logged again in a later folder (a card not wiped between tests) counts
 *  once, for the earliest test that has it. */
export function countRuns(sessions: Session[], runs: Run[]): CountedRun[] {
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const rows = runs.flatMap((run) => {
    const session = byId.get(run.session_id);
    return session ? [{ run, session }] : [];
  });
  rows.sort((a, b) =>
    a.session.date.localeCompare(b.session.date)
    || a.session.created_at.localeCompare(b.session.created_at)
    || a.session.id.localeCompare(b.session.id)
    || a.run.name.localeCompare(b.run.name, undefined, { numeric: true })
    || a.run.id.localeCompare(b.run.id));
  const first = new Map<string, Session>();
  return rows.map(({ run, session }) => {
    const copyOf = run.fingerprint ? first.get(run.fingerprint) ?? null : null;
    if (run.fingerprint && !copyOf) first.set(run.fingerprint, session);
    const counted = !copyOf && !run.excluded;
    return { run, session, km: runKm(run), engine_h: (run.metrics?.engineS ?? 0) / 3600, copyOf, counted };
  });
}

export interface Totals { km: number; engine_h: number; runs: number }
export function totals(rows: CountedRun[]): Totals {
  const t = { km: 0, engine_h: 0, runs: 0 };
  for (const r of rows) {
    if (!r.counted) continue;
    t.km += r.km;
    t.engine_h += r.engine_h;
    // A key-on with no engine and no movement is a log file, not a run.
    if (r.km >= 0.05) t.runs += 1;
  }
  return t;
}

export interface SourceSummary {
  source: SpeedSource;
  /** Of the distance, 0-1. */
  share: number;
  /** Runs long enough to judge it by, and what was wrong in how many of them. */
  runs: number;
  faults: Partial<Record<SourceHealth, number>>;
  lockups: number;
}
export interface SpeedSummary {
  distance_m: number;
  uncertainty_m: number;
  bridged_m: number;
  lockups: number;
  lockup_s: number;
  wheelspin_s: number;
  slide_s: number;
  sources: SourceSummary[];
}
/** One run's speed sources, or several runs' together. */
export function speedOf(runs: readonly RunMetrics[]): SpeedSummary | null {
  const m = runs.filter((x) => x.sources?.length);
  if (!m.length) return null;
  const sum = (f: (x: RunMetrics) => number | undefined) => m.reduce((a, x) => a + (f(x) ?? 0), 0);
  const distance_m = sum((x) => x.distanceM);
  const by = new Map<SpeedSource, SourceSummary>();
  for (const [x, s] of m.flatMap((r) => r.sources!.map((q) => [r, q] as const))) {
    const t = by.get(s.source) ?? { source: s.source, share: 0, runs: 0, faults: {}, lockups: 0 };
    by.set(s.source, t);
    t.share += distance_m > 0 ? s.distanceM / distance_m : 0;
    t.lockups += s.lockups;
    // A log of a parked car says nothing about its sensors.
    if (s.health === "unknown" || x.distanceM < 50) continue;
    t.runs += 1;
    if (s.health !== "good") t.faults[s.health] = (t.faults[s.health] ?? 0) + 1;
  }
  return {
    distance_m, uncertainty_m: sum((x) => x.uncertaintyM), bridged_m: sum((x) => x.bridgedM), lockups: sum((x) => x.lockups), lockup_s: sum((x) => x.lockupS),
    wheelspin_s: sum((x) => x.wheelspinS), slide_s: sum((x) => x.slideS), sources: [...by.values()],
  };
}

export interface SessionSummary extends Totals {
  session: Session;
  rows: CountedRun[];
  copies: number;
  /** What the day's speed was read from; null when no run says. */
  speed: SpeedSummary | null;
  max_coolant_c: number | null;
  max_oil_c: number | null;
  min_oil_kpa: number | null;
  /** Seconds above 4000 rpm, and with oil pressure under 100 kPa. */
  loaded_s: number;
  low_oil_s: number | null;
  max_speed_kmh: number | null;
  l_per_100km: number | null;
  /** What each corner carried; null when no log says. */
  corners: CornerSum | null;
}

const most = (v: (number | null | undefined)[]) => { const x = v.filter((n): n is number => n != null); return x.length ? Math.max(...x) : null; };
const least = (v: (number | null | undefined)[]) => { const x = v.filter((n): n is number => n != null); return x.length ? Math.min(...x) : null; };

/** Under this, a consumption figure is mostly noise. */
const MIN_KM_FOR_RATE = 1;

export function summarise(sessions: Session[], counted: CountedRun[], models: CarModels = new Map()): SessionSummary[] {
  const by = new Map<string, CountedRun[]>();
  for (const r of counted) by.set(r.session.id, [...(by.get(r.session.id) ?? []), r]);
  return sessions
    .map((session): SessionSummary => {
      const rows = by.get(session.id) ?? [];
      const on = rows.filter((r) => r.counted);
      const t = totals(rows);
      const m = on.flatMap((r) => (r.run.metrics ? [r.run.metrics] : []));
      const sum = (f: (x: (typeof m)[number]) => number) => m.reduce((a, x) => a + f(x), 0);
      return {
        session, rows, ...t,
        copies: rows.filter((r) => r.copyOf).length,
        speed: speedOf(m),
        max_coolant_c: most(m.map((x) => x.maxCoolantC)),
        max_oil_c: most(m.map((x) => x.maxOilTempC)),
        min_oil_kpa: least(m.map((x) => x.minOilPressKpa)),
        loaded_s: sum((x) => (x.lowOilS != null ? x.loadedS ?? 0 : 0)),
        low_oil_s: m.some((x) => x.lowOilS != null) ? sum((x) => x.lowOilS ?? 0) : null,
        max_speed_kmh: most(m.filter((x) => x.distanceM > 50).map((x) => x.maxSpeedKmh)),
        l_per_100km: session.fuel_used_l != null && session.fuel_used_l > 0 && t.km >= MIN_KM_FOR_RATE ? (session.fuel_used_l / t.km) * 100 : null,
        corners: cornersOf(rows, models.get(session.setup_id) ?? null),
      };
    })
    .sort((a, b) => b.session.date.localeCompare(a.session.date) || b.session.created_at.localeCompare(a.session.created_at));
}

/** Total fuel over the distance of the days it was recorded on. */
export function averageFuel(s: SessionSummary[]): number | null {
  const on = s.filter((x) => x.l_per_100km != null);
  const km = on.reduce((a, x) => a + x.km, 0);
  return km > 0 ? (on.reduce((a, x) => a + (x.session.fuel_used_l ?? 0), 0) / km) * 100 : null;
}

// ── Tires ────────────────────────────────────────────────────────────────────

/** A wheel's tread is judged at its thinnest point. */
export function depthOf(m: TireMeasurement): number | null {
  return least([m.inner_mm, m.middle_mm, m.outer_mm]);
}

export interface WearPoint { km: number; mm: number; date: string }
export type LifeBasis = "measured" | "compound" | null;
export interface TireSummary {
  tire: Tire;
  km: number;
  points: WearPoint[];
  depth_mm: number | null;
  /** Estimated depth now, from the last reading and the distance since. */
  depth_now_mm: number | null;
  wear_mm_per_100km: number | null;
  /** This tire's own readings, or other tires of the same compound. */
  basis: LifeBasis;
  km_left: number | null;
  /** 0-1 of usable tread left. Null once it has run with no wear rate to go by. */
  life: number | null;
  km_since_measured: number;
  due: boolean;
  worn: boolean;
  /** Oldest first. */
  readings: TireMeasurement[];
  /** Tread that went with no distance logged for it. */
  unlogged_mm: number;
  pattern: Pattern | null;
}

/** Under this, a drop between two readings is mostly the gauge. */
const MIN_KM_FOR_WEAR = 5;
/** Tread worn per km, over the stretches whose distance is known. Tread that
 *  went between two readings with no distance logged says nothing about a rate,
 *  so it is reported on its own instead of inflating it. */
export function wearRate(p: WearPoint[]): { rate: number | null; unlogged_mm: number } {
  let mm = 0, km = 0, unlogged = 0;
  let from = p[0];
  for (const q of p.slice(1)) {
    const d = q.km - from!.km;
    if (d >= MIN_KM_FOR_WEAR) { mm += from!.mm - q.mm; km += d; from = q; }
    else if (d < 0.5) { unlogged += Math.max(0, from!.mm - q.mm); from = q; }
  }
  return { rate: km > 0 && mm > 0 ? mm / km : null, unlogged_mm: unlogged };
}

export function summariseTires(d: Pick<Data, "tires" | "measurements">, counted: CountedRun[], remeasureKm: number): TireSummary[] {
  const legs = new Map<string, { date: string; km: number }[]>();
  for (const r of counted) {
    if (!r.counted) continue;
    const fit = r.run.tires ?? r.session.tires;
    for (const id of new Set(CORNERS.map((c) => fit[c]).filter(Boolean))) {
      legs.set(id, [...(legs.get(id) ?? []), { date: r.session.date, km: r.km }]);
    }
  }
  const first = d.tires.map((tire) => {
    const mine = legs.get(tire.id) ?? [];
    const km = tire.prior_km + mine.reduce((a, l) => a + l.km, 0);
    const points: WearPoint[] = [];
    if (tire.new_depth_mm != null) points.push({ km: 0, mm: tire.new_depth_mm, date: "" });
    const readings = d.measurements
      .filter((m) => m.tire_id === tire.id)
      .sort((a, b) => a.date.localeCompare(b.date) || Number(b.before_running) - Number(a.before_running) || a.created_at.localeCompare(b.created_at));
    let lastKm: number | null = null;
    for (const m of readings) {
      const mm = depthOf(m);
      if (mm == null) continue;
      const at = tire.prior_km + mine.filter((l) => (m.before_running ? l.date < m.date : l.date <= m.date)).reduce((a, l) => a + l.km, 0);
      points.push({ km: at, mm, date: m.date });
      lastKm = at;
    }
    const w = wearRate(points);
    return { tire, km, points, lastKm, readings, own: w.rate, unlogged_mm: w.unlogged_mm };
  });
  const byCompound = new Map<string, number[]>();
  const key = (t: Tire) => t.compound.trim().toLowerCase();
  for (const t of first) if (t.own != null && key(t.tire)) byCompound.set(key(t.tire), [...(byCompound.get(key(t.tire)) ?? []), t.own]);

  return first.map(({ tire, km, points, lastKm, own, readings, unlogged_mm }) => {
    const peers = byCompound.get(key(tire));
    const rate = own ?? (peers ? peers.reduce((a, b) => a + b, 0) / peers.length : null);
    const basis: LifeBasis = own != null ? "measured" : rate != null ? "compound" : null;
    const last = points[points.length - 1];
    const now = last ? Math.max(0, last.mm - (rate ?? 0) * (km - last.km)) : null;
    const min = tire.min_depth_mm;
    // Never measured new: judged from the first reading there is.
    const top = tire.new_depth_mm ?? points[0]?.mm ?? null;
    const usable = top != null && min != null ? top - min : null;
    const since = km - (lastKm ?? tire.prior_km);
    const live = tire.status !== "retired";
    return {
      tire, km, points, readings, unlogged_mm,
      pattern: patternOf(readings),
      depth_mm: last?.mm ?? null,
      depth_now_mm: now,
      wear_mm_per_100km: rate == null ? null : rate * 100,
      basis,
      km_left: rate != null && now != null && min != null ? Math.max(0, (now - min) / rate) : null,
      life: now != null && usable != null && usable > 0 && (rate != null || km - last!.km < 0.05) ? Math.min(1, Math.max(0, (now - min!) / usable)) : null,
      km_since_measured: since,
      due: live && since >= remeasureKm && since > 0,
      worn: live && now != null && min != null && now <= min,
    };
  });
}

// ── Parts ────────────────────────────────────────────────────────────────────

/** What a day's setup sheet says about each roll bar. */
export interface BarState { on: boolean | null; blade: number | null; link?: BarLink | null }
export type BarsBySetup = ReadonlyMap<string, Record<Bar, BarState>>;
export const runningOf = (s: Session): Running => s.running ?? "mixed";

export type DayWhy = "hand" | "sheet" | "unknown" | "typed" | null;
/** One test day as a part sees it. */
export interface PartDay {
  session: Session;
  km: number;
  on: boolean;
  /** Why it is on or off; null when the part simply was on the car. */
  why: DayWhy;
  /** What it would be without a choice made by hand. */
  usual: boolean;
  /** Roll-bar parts: damper difference per g that day, mm. */
  roll_per_g: number | null;
}
export type Stage = "before" | "competition" | "after";
export interface PartSummary {
  part: Part; km: number; hours: number;
  /** Used share of the tightest limit; can pass 1. */
  used: number | null;
  on_car: boolean;
  /** Newest first. */
  days: PartDay[];
  cycles: Cycles;
  /** Of `km`, how much had its loads estimated from the other running. */
  estimated_km: number;
  /** Used share of its fatigue life at the worst place; null with no stress result. */
  fatigue: number | null;
  worst: string | null;
  by_stage: Record<Stage, number>;
}

/** Fatigue is what limits it, but nobody recorded whether its roll bar was on:
 *  a question before it is a worn part. */
export const unsureOf = (p: PartSummary): boolean => p.used != null && p.used === p.fatigue && p.days.some((d) => d.why === "unknown");

/** Before, at, and after the car's competition. Null when none is marked. */
export function stageOf(s: Session, sessions: readonly Session[]): Stage | null {
  const comp = sessions.filter((x) => x.competition && x.car === s.car).map((x) => x.date).sort();
  if (!comp.length) return null;
  return s.competition ? "competition" : s.date < comp[0]! ? "before" : "after";
}
export const carRates = (counted: CountedRun[], car: string): LoadRates =>
  ratesOf(counted.filter((r) => r.counted && r.session.car === car).map((r) => ({ km: r.km, running: runningOf(r.session), loads: r.run.distance_override_m == null ? r.run.metrics?.loads : null })));

export function summariseParts(parts: Part[], counted: CountedRun[], bars: BarsBySetup = new Map()): PartSummary[] {
  const rates = new Map([...new Set(parts.map((p) => p.car))].map((car) => [car, carRates(counted, car)]));
  const all = [...new Map(counted.map((r) => [r.session.id, r.session])).values()];
  return parts.map((part): PartSummary => {
    const rate = rates.get(part.car)!;
    const typed = part.typed_km != null;
    const byDay = new Map<string, CountedRun[]>();
    for (const r of counted) {
      if (r.counted && r.session.car === part.car
        && (!part.installed_on || r.session.date >= part.installed_on)
        && (!part.removed_on || r.session.date <= part.removed_on)) byDay.set(r.session.id, [...(byDay.get(r.session.id) ?? []), r]);
    }
    const sum = noLoads();
    const damage = (part.fatigue?.points ?? []).map(() => 0);
    let estimated_km = 0;
    const by_stage: Record<Stage, number> = { before: 0, competition: 0, after: 0 };
    const spend = (l: Loads, blade: number | null, link: BarLink | null = null, roll_per_g: number | null = null) => {
      addLoads(sum, l);
      part.fatigue?.points.forEach((p, i) => { damage[i]! += damageAt(p, part.fatigue!.curve, l, { side: part.side, bar: part.bar, blade, link, roll_per_g }); });
    };
    const guess = (km: number, running: Running) => { if (km > 0) { spend(estimated(rateFor(rate, running), km), part.blade ?? null); estimated_km += km; } };
    const t = { km: 0, engine_h: 0 };
    const days = [...byDay.values()].map((rows): PartDay => {
      const session = rows[0]!.session;
      const day = totals(rows);
      const sheet = part.bar ? bars.get(session.setup_id)?.[part.bar] : undefined;
      const usual = sheet?.on ?? true;
      const hand = part.days?.[session.id];
      const covered = typed && (!part.typed_to || session.date <= part.typed_to);
      const on = !covered && (hand ?? usual);
      if (on) {
        t.km += day.km; t.engine_h += day.engine_h;
        const st = stageOf(session, all);
        if (st) by_stage[st] += day.km;
        for (const r of rows) {
          const l = r.run.metrics?.loads;
          const rt = rateFor(rate, runningOf(session));
          const blade = sheet?.blade ?? part.blade ?? null, link = sheet?.link ?? null;
          // Pushing it about the paddock is not driving.
          if (r.km < 0.05) continue;
          // A typed distance no longer matches what the log counted.
          if (!l || r.run.distance_override_m != null) { guess(r.km, runningOf(session)); continue; }
          spend(l, blade, link, l.rollPerG?.[part.bar === "rear" ? 1 : 0]);
          const lost = part.bar && !(part.bar === "front" ? l.rollFront : l.rollRear);
          if (lost) { spend(estimated(rt, r.km, part.bar === "front" ? "rollFront" : "rollRear"), blade, link); estimated_km += r.km; }
        }
      }
      const k = part.bar === "rear" ? 1 : 0;
      const roll = part.bar ? rows.flatMap((r) => { const v = r.run.metrics?.loads?.rollPerG?.[k]; return v != null ? [[v, r.km] as const] : []; }) : [];
      const rollKm = roll.reduce((a, r) => a + r[1], 0);
      return {
        session, km: day.km, on, usual,
        why: covered ? "typed" : hand != null && hand !== usual ? "hand" : sheet?.on != null ? "sheet" : part.bar ? "unknown" : null,
        roll_per_g: rollKm > 0 ? roll.reduce((a, r) => a + r[0] * r[1], 0) / rollKm : null,
      };
    }).filter((d) => d.km >= 0.05).sort((a, b) => b.session.date.localeCompare(a.session.date) || b.session.created_at.localeCompare(a.session.created_at));
    // What was typed in, and what it had done before it was entered here.
    guess((part.typed_km ?? 0) + part.prior_km, "mixed");
    const km = part.prior_km + (part.typed_km ?? 0) + t.km;
    const hours = part.prior_hours + t.engine_h;
    const top = damage.length ? Math.max(...damage) : null;
    return {
      part, km, hours, on_car: !part.removed_on, days, estimated_km, by_stage,
      cycles: cyclesOf(sum, part.side, part.bar),
      fatigue: top, worst: top != null && top > 0 ? part.fatigue!.points[damage.indexOf(top)]!.name : null,
      used: most([part.life_km ? km / part.life_km : null, part.life_hours ? hours / part.life_hours : null, top]),
    };
  });
}

// ── Reliability ──────────────────────────────────────────────────────────────

export interface Reliability {
  open: number;
  /** Major problems and ones that stopped the car. */
  failures: number;
  km_per_failure: number | null;
  downtime_min: number;
  by_system: { system: string; count: number; stopped: number }[];
}
export function reliability(issues: Issue[], km: number): Reliability {
  const failures = issues.filter((i) => i.severity !== "minor").length;
  const by = new Map<string, { system: string; count: number; stopped: number }>();
  for (const i of issues) {
    const s = by.get(i.system) ?? { system: i.system, count: 0, stopped: 0 };
    s.count += 1;
    if (i.severity === "stopped") s.stopped += 1;
    by.set(i.system, s);
  }
  return {
    open: issues.filter((i) => !i.fixed_on).length,
    failures,
    km_per_failure: failures > 0 ? km / failures : null,
    downtime_min: issues.reduce((a, i) => a + (i.downtime_min ?? 0), 0),
    by_system: [...by.values()].sort((a, b) => b.count - a.count || a.system.localeCompare(b.system)),
  };
}
