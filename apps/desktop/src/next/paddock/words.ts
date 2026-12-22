import { speedOf, unsureOf, type CountedRun, type SessionSummary, type SourceSummary, type SpeedSource, type SpeedSummary, type TireSummary, type Tire, type PartSummary, type Stage } from "@helios/paddock";

export const hours = (h: number): string => (h < 0.1 ? `${Math.round(h * 60)} min` : `${h.toFixed(1)} h`);
export const clock = (s: number): string => (s < 60 ? `${Math.round(s)} s` : `${Math.floor(s / 60)} min`);
export const l100 = (v: number): string => `${v.toFixed(1)} L/100 km`;
export const mm = (v: number, d = 1): string => `${v.toFixed(d)} mm`;

export const isDriven = (r: CountedRun): boolean => r.counted && r.km >= 0.05;
/** Why a log adds nothing, or null when it counts. */
export function whyNot(r: CountedRun): string | null {
  if (r.copyOf) return `Copy, counted at ${r.copyOf.name}`;
  if (r.run.excluded) return "Left out";
  if (r.km < 0.05) return r.engine_h > 1 / 60 ? "Engine only" : "Did not move";
  return null;
}
export function howFar(r: CountedRun): string {
  if (r.run.distance_override_m != null) return "Typed in";
  const m = r.run.metrics;
  if (!m || m.distanceM <= 0) return "";
  const s = speedOf([m]);
  return s ? `From ${sourceWords(s)}` : "";
}

export const sourceName: Record<SpeedSource, string> = { gps: "GPS", wheelFl: "Front left wheel", wheelFr: "Front right wheel", wheelRl: "Rear left wheel", wheelRr: "Rear right wheel", gearbox: "Gearbox" };
/** "GPS, wheels and gearbox": what the distance mostly rests on. */
export function sourceWords(s: SpeedSummary): string {
  const share = (f: (x: SourceSummary) => boolean) => s.sources.filter(f).reduce((a, x) => a + x.share, 0);
  const v = ([["GPS", share((x) => x.source === "gps")], ["wheels", share((x) => x.source.startsWith("wheel"))], ["gearbox", share((x) => x.source === "gearbox")]] as const).filter((x) => x[1] >= 0.05).map((x) => x[0]);
  return v.length ? (v.length > 1 ? `${v.slice(0, -1).join(", ")} and ${v.at(-1)}` : v[0]!) : "the accelerometer";
}
const FAULT = { dead: "reads nothing", frozen: "stuck on one value", wrong: "does not follow the car", noisy: "drops out or slips at times" } as const;
/** What is wrong with a sensor, worst first, or null when nothing is. */
export function faultOf(s: SourceSummary): { text: string; broken: boolean } | null {
  const k = (["dead", "frozen", "wrong", "noisy"] as const).filter((x) => s.faults[x]);
  if (!k.length) return null;
  const text = k.map((x) => (s.faults[x] === s.runs ? FAULT[x] : `${FAULT[x]} in ${s.faults[x]} of ${s.runs} runs`)).join(", ");
  return { text: text[0]!.toUpperCase() + text.slice(1), broken: k[0] !== "noisy" };
}
export function weather(s: SessionSummary["session"]): string {
  return [s.ambient_c != null && `${s.ambient_c} °C`, s.condition !== "dry" && s.condition].filter(Boolean).join(", ");
}
export function lifeText(t: TireSummary, dist: (km: number, d?: number) => string): string {
  if (t.worn) return "Replace";
  if (t.km_left != null) return `${dist(t.km_left, 0)} left`;
  if (!t.readings.length) return "Needs a reading";
  if (t.wear_mm_per_100km == null) return "Needs a second reading";
  return "Set the replace depth";
}
export const stageName: Record<Stage, string> = { before: "Before competition", competition: "Competition", after: "After competition" };
/** Past this, fatigue is not what will retire the part. */
const FAR_KM = 10000;
/** Distance until the fatigue life is used up, at the rate so far. */
export const fatigueKm = (p: PartSummary): number | null => (p.fatigue == null || p.km <= 0 ? null : p.fatigue <= 0 ? Infinity : Math.max(0, (p.km * (1 - p.fatigue)) / p.fatigue));
export function fatigueLeft(p: PartSummary, dist: (km: number, d?: number) => string): string | null {
  const km = fatigueKm(p);
  return km == null ? null : km > FAR_KM ? `Over ${dist(FAR_KM, 0)}` : km > 0 ? dist(km, 0) : "None";
}
export function leftOf(p: PartSummary, dist: (km: number, d?: number) => string): string {
  if (p.used == null) return "";
  if (p.used >= 1) return unsureOf(p) ? "If always on" : "Past its life";
  const fatigue = fatigueKm(p) ?? Infinity;
  const life = p.part.life_km != null ? Math.max(0, p.part.life_km - p.km) : Infinity;
  const km = Math.min(fatigue, life);
  const hours_ = p.part.life_hours != null ? hours(Math.max(0, p.part.life_hours - p.hours)) : null;
  if (km > FAR_KM && !hours_) return `Over ${dist(FAR_KM, 0)}`;
  return `${[km > FAR_KM ? null : dist(km, 0), hours_].filter(Boolean).join(" or ")} left`;
}
export const cornerName = { fl: "Front left", fr: "Front right", rl: "Rear left", rr: "Rear right" } as const;
/** The next free number in the team's own scheme, SEASON-COMPOUND-TYPE-NUMBER. */
export function nextNumber(tires: readonly Tire[]): number {
  return Math.max(0, ...tires.map((t) => Number(/(\d+)$/.exec(t.serial)?.[1] ?? 0))) + 1;
}
export const serialOf = (season: string, compound: string, kind: string, n: number): string => [season, compound.toUpperCase(), kind, String(n).padStart(3, "0")].filter(Boolean).join("-");
