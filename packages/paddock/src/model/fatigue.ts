import type { Bar, Fatigue, FatiguePoint, LoadCase, Loads, PartLoad, Running, Side } from "./types";

// Fatigue life from what the car did. Each run's log gives how many times it
// braked, turned and pulled, and how hard. A stress result gives the stress at
// one known g. Stress goes up in a straight line with g, the material's curve
// gives the cycles it stands at that stress, and the used shares add up (Miner).
// Every peak counts as fully reversed, the way the team's force calculator does
// it, which is on the safe side.

const CASES: LoadCase[] = ["braking", "brakeTurn", "turnLeft", "turnRight", "power", "powerTurn"];
export const noLoads = (): Loads => ({ braking: [], brakeTurn: [], turnLeft: [], turnRight: [], power: [], powerTurn: [], acrossM: [], rollFront: null, rollRear: null });

/** `to` plus `from` times `k`. */
export function addLoads(to: Loads, from: Loads, k = 1): Loads {
  const sum = (a: number[] | null, b: number[] | null | undefined) => {
    if (!b) return a;
    const out = a ?? [];
    b.forEach((n, i) => { out[i] = (out[i] ?? 0) + n * k; });
    for (let i = 0; i < out.length; i++) out[i] ??= 0;
    return out;
  };
  for (const c of CASES) to[c] = sum(to[c], from[c])!;
  to.acrossM = sum(to.acrossM, from.acrossM)!;
  to.rollFront = sum(to.rollFront, from.rollFront);
  to.rollRear = sum(to.rollRear, from.rollRear);
  return to;
}

/** What a kilometre does to the car, from the runs that say. */
export interface LoadRate { km: number; roll_km: { front: number; rear: number }; loads: Loads }
export type LoadRates = Partial<Record<Running | "all", LoadRate>>;
/** Runs shorter than this say little about a style of driving. */
const MIN_RATE_KM = 2;
export function ratesOf(runs: { km: number; running: Running; loads: Loads | null | undefined }[]): LoadRates {
  const out: LoadRates = {};
  for (const r of runs) {
    if (!r.loads || r.km <= 0) continue;
    for (const k of new Set([r.running, "all"] as const)) {
      const t = (out[k] ??= { km: 0, roll_km: { front: 0, rear: 0 }, loads: noLoads() });
      t.km += r.km;
      if (r.loads.rollFront) t.roll_km.front += r.km;
      if (r.loads.rollRear) t.roll_km.rear += r.km;
      addLoads(t.loads, r.loads);
    }
  }
  return out;
}
export const rateFor = (rates: LoadRates, running: Running): LoadRate | null => {
  const own = rates[running];
  return own && own.km >= MIN_RATE_KM ? own : rates.all ?? null;
};
/** Loads for `km` nobody logged, or logged without an accelerometer or dampers. */
export function estimated(rate: LoadRate | null, km: number, only?: "rollFront" | "rollRear"): Loads {
  const out = noLoads();
  if (!rate || rate.km <= 0) return out;
  const roll = (l: number[] | null, on: number) => (l && on > 0 ? l.map((n) => (n * km) / on) : null);
  if (only !== "rollRear") out.rollFront = roll(rate.loads.rollFront, rate.roll_km.front);
  if (only !== "rollFront") out.rollRear = roll(rate.loads.rollRear, rate.roll_km.rear);
  if (only) return out;
  const flat = addLoads(noLoads(), { ...rate.loads, rollFront: null, rollRear: null }, km / rate.km);
  return { ...flat, rollFront: out.rollFront, rollRear: out.rollRear };
}

/** Damper difference past which a bar twist counts as a corner, mm. */
export const TWIST_MM = 10;
export interface Cycles { braking: number; brakeTurn: number; turning: number; power: number; powerTurn: number; roll: number; wheel: number }
const total = (v: number[] | null | undefined, from = 0) => (v ?? []).slice(from).reduce((a, b) => a + (b ?? 0), 0);
/** How far a tire goes in one turn, m. */
const TURN_M = 1.27;
/** The left side carries the car in right turns, so a left part is loaded by those. */
const turnsOn = (l: Loads, side: Side | "" | undefined): number[][] => (side === "left" ? [l.turnRight] : side === "right" ? [l.turnLeft] : [l.turnLeft, l.turnRight]);
export function cyclesOf(l: Loads, side?: Side | "", bar?: Bar | ""): Cycles {
  return {
    braking: total(l.braking), brakeTurn: total(l.brakeTurn), turning: turnsOn(l, side).reduce((a, v) => a + total(v), 0), power: total(l.power), powerTurn: total(l.powerTurn),
    roll: bar ? total(bar === "front" ? l.rollFront : l.rollRear, TWIST_MM) : 0, wheel: total(l.acrossM) / TURN_M,
  };
}
export const CYCLE_KEYS: readonly { load: PartLoad; keys: (keyof Cycles)[] }[] = [
  { load: "braking", keys: ["braking", "brakeTurn"] }, { load: "turning", keys: ["turning"] }, { load: "power", keys: ["power", "powerTurn"] }, { load: "roll", keys: ["roll"] }, { load: "wheel", keys: ["wheel"] },
];

/** Cycles the material stands at a fully reversed stress. Straight lines on a
 *  log-log plot, the end ones carried on. */
export function cyclesToFail(mpa: number, curve: readonly (readonly [number, number])[]): number {
  const s = Math.abs(mpa);
  const c = curve.filter(([n, v]) => n > 0 && v > 0).sort((a, b) => a[0] - b[0]);
  if (c.length < 2 || s <= 0) return Infinity;
  let i = 0;
  while (i < c.length - 2 && s < c[i + 1]![1]) i++;
  // A flat stretch has no slope to follow: use the nearest one before it that has.
  let a = i;
  while (a > 0 && c[a]![1] <= c[i + 1]![1]) a--;
  const [n1, s1] = c[a]!, [n2, s2] = c[i + 1]!;
  if (s1 <= s2) return s > s1 ? 0 : Infinity;
  return n2 * (s / s2) ** (Math.log(n2 / n1) / Math.log(s2 / s1));
}

/** Stress at `g`, on the line from standing still to the known case. */
const stressAt = (p: FatiguePoint, g: number, mpa: number, at: number) => { const s = p.still_mpa ?? 0; return s + ((mpa - s) * at) / g; };

/** A connected bar as the day's setup has it. The force comes from how much load
 *  the bar moves per g. The dampers only say how often and how far: the car rolls
 *  further than its setup calls for, and taking the bar's stiffness times all of
 *  that would have it carry more than the whole roll moment. */
export interface BarLink {
  /** Drop link force per g sideways, and per mm between the dampers. */
  n_per_g: number; n_per_mm: number;
  /** Null when the sheet does not give the settings. */
  blades: [number, number] | null;
}
/** Newtons per mm on a run whose dampers moved `roll` mm per g. */
export const linkPerMm = (l: BarLink, roll: number | null | undefined): number => (roll && roll > 1 ? l.n_per_g / roll : l.n_per_mm);
/** Stress at one place on a roll bar for each mm between the dampers, MPa. Both
 *  blades and the tube set the force; each blade's own setting then sets its
 *  stress. Not knowing the setting takes the worst of them. */
export function mpaPerMm(p: FatiguePoint, o: { side?: Side | ""; blade?: number | null; link?: BarLink | null; roll_per_g?: number | null }): number | null {
  const roll = p.roll_mpa_per_mm, force = p.link_mpa_per_n;
  const at = (v: number[], blade: number) => v[Math.min(v.length, Math.max(1, Math.round(blade))) - 1]!;
  if (force?.length && o.link) return linkPerMm(o.link, o.roll_per_g) * (!o.link.blades ? Math.max(...force) : Math.max(...o.link.blades.filter((_, i) => !o.side || i === (o.side === "left" ? 0 : 1)).map((b) => at(force, b))));
  if (!roll?.length) return null;
  return o.blade != null && roll.length > 1 ? at(roll, o.blade) : Math.max(...roll);
}
/** Share of its life one place on a part has used. */
export function damageAt(p: FatiguePoint, curve: Fatigue["curve"], l: Loads, o: { side?: Side | ""; bar?: Bar | ""; blade?: number | null; link?: BarLink | null; roll_per_g?: number | null }): number {
  let d = 0;
  const spend = (n: number, mpa: number) => { if (n > 0) d += n / cyclesToFail(mpa, curve); };
  for (const c of p.cases ?? []) {
    if (!(c.g > 0)) continue;
    const bins = c.load === "turn" ? turnsOn(l, o.side) : c.load === "wheel" ? [l.acrossM.map((m) => m / TURN_M)] : [l[c.load]];
    // The top edge of each 0.1 g step, so never less than what was reached.
    for (const v of bins) v.forEach((n, i) => spend(n, stressAt(p, c.g, c.mpa, (i + 1) / 10)));
  }
  const k = o.bar ? mpaPerMm(p, o) : null;
  if (k != null) {
    (o.bar === "front" ? l.rollFront : l.rollRear)?.forEach((n, i) => spend(n, (k * (i + 0.5)) / 2));
  }
  return d;
}
