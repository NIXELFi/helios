import type { Data } from "./model/types";
import { ratesOf, type LoadRates } from "./model/fatigue";
import type { CarModels } from "./model/corners";
import { countRuns, runningOf, summarise, summariseParts, summariseTires, totals, type BarsBySetup, type CountedRun, type PartSummary, type SessionSummary, type TireSummary, type Totals } from "./model/compute";

export type Unit = "km" | "mi";
export interface Prefs { unit: Unit; remeasure_km: number; gearbox_scale: number; /** Car model in Setup the loads use; "" is the one changed last. */ car_model: string }
export const DEFAULT_PREFS: Prefs = { unit: "km", remeasure_km: 25, gearbox_scale: 8.8, car_model: "" };

/** Everything the screens show, for one car or for all of them (`car` ""). */
export interface Books {
  data: Data;
  cars: string[];
  car: string;
  counted: CountedRun[];
  total: Totals;
  /** Newest first. */
  sessions: SessionSummary[];
  tires: TireSummary[];
  parts: PartSummary[];
  issues: Data["issues"];
  /** Load cycles by the kind of running. */
  rates: LoadRates;
}

export function booksOf(data: Data, picked: string, prefs: Prefs, bars?: BarsBySetup, models?: CarModels): Books {
  const cars = [...new Set([...data.sessions, ...data.parts, ...data.issues].map((x) => x.car).filter(Boolean))].sort();
  const car = cars.includes(picked) ? picked : cars.length === 1 ? cars[0]! : "";
  const mine = <T extends { car: string }>(x: T[]) => (car ? x.filter((y) => y.car === car) : x);
  // Tires move between cars, so they and the copy check see every session.
  const all = countRuns(data.sessions, data.runs);
  const counted = all.filter((r) => !car || r.session.car === car);
  return {
    data, cars, car, counted, total: totals(counted),
    sessions: summarise(mine(data.sessions), counted, models),
    tires: summariseTires(data, all, prefs.remeasure_km),
    parts: summariseParts(mine(data.parts), all, bars),
    issues: mine(data.issues),
    rates: ratesOf(counted.filter((r) => r.counted && r.run.distance_override_m == null).map((r) => ({ km: r.km, running: runningOf(r.session), loads: r.run.metrics?.loads }))),
  };
}

const KM_PER_MI = 1.609344;
export const toKm = (v: number, u: Unit) => (u === "mi" ? v * KM_PER_MI : v);
export const fromKm = (km: number, u: Unit) => (u === "mi" ? km / KM_PER_MI : km);
/** "93.4 km" */
export function dist(km: number, u: Unit, digits?: number): string {
  const v = fromKm(km, u);
  const d = digits ?? (v < 100 ? 1 : 0);
  return `${v.toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d })} ${u}`;
}
