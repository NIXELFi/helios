import type { Books } from "../context";
import { depthOf, unsureOf, type TireSummary } from "./compute";
import { CORNERS } from "./types";
import { patternAdvice, patternText, setPattern } from "./wear";

// What Helios can tell needs a person, from the records alone.

export interface Todo {
  id: string;
  title: string;
  fact: string;
  danger: boolean;
  to: { at: "tires"; set: string } | { at: "day"; id: string } | { at: "parts"; id: string } | { at: "problems"; id: string };
}

/** With no replace depth set, less than this is still worth a warning. */
const THIN_MM = 0.5;
/** Shorter dips are starting, stalling and sensor noise. */
const LOW_OIL_S = 10;

export const thinnest = (t: TireSummary): { mm: number; where: string } | null => {
  const m = t.readings[t.readings.length - 1];
  const mm = m ? depthOf(m) : null;
  if (!m || mm == null) return null;
  return { mm, where: mm === m.inner_mm ? "inner shoulder" : mm === m.outer_mm ? "outer shoulder" : "middle" };
};
export const isThin = (t: TireSummary): boolean => {
  if (t.tire.status !== "active") return false;
  const at = thinnest(t);
  return t.worn || (at != null && at.mm <= (t.tire.min_depth_mm ?? THIN_MM));
};
export const oilShare = (s: { low_oil_s: number | null; loaded_s: number }): number | null =>
  s.low_oil_s != null && s.low_oil_s >= LOW_OIL_S && s.loaded_s > 0 ? s.low_oil_s / s.loaded_s : null;

export function todos(b: Books, dist: (km: number) => string): Todo[] {
  const out: Todo[] = [];
  const sets = new Map<string, TireSummary[]>();
  for (const t of b.tires) if (t.tire.status === "active") sets.set(t.tire.set_name, [...(sets.get(t.tire.set_name) ?? []), t]);
  for (const [set, tires] of sets) {
    const to = { at: "tires", set } as const;
    const name = set || "Tires";
    const thin = tires.filter(isThin);
    if (thin.length) {
      const t = [...thin].sort((x, y) => (thinnest(x)?.mm ?? 0) - (thinnest(y)?.mm ?? 0))[0]!;
      const at = thinnest(t);
      out.push({ id: `thin:${set}`, title: `${name} is worn out`, fact: at ? `${(t.tire.corner || t.tire.serial).toUpperCase()} has ${at.mm.toFixed(1)} mm left at the ${at.where}` : "At its replace depth", danger: true, to });
    }
    const due = tires.filter((t) => t.due);
    if (due.length) out.push({ id: `due:${set}`, title: `Measure ${name}`, fact: `${dist(Math.max(...due.map((t) => t.km_since_measured)))} since the last reading`, danger: false, to });
    const v = setPattern(tires.map((t) => t.pattern));
    if (v.camber || v.pressure) out.push({ id: `wear:${set}`, title: `${name}: ${patternText(v).toLowerCase()}`, fact: patternAdvice(v).join(" "), danger: false, to });
  }
  const oil = b.sessions.filter((s) => oilShare(s) != null).sort((x, y) => y.low_oil_s! - x.low_oil_s!);
  if (oil.length) {
    const low = oil.reduce((a, s) => a + s.low_oil_s!, 0), loaded = oil.reduce((a, s) => a + s.loaded_s, 0);
    out.push({ id: "oil", title: "Oil pressure drops under load", fact: `Under 100 kPa for ${minutes(low)} of ${minutes(loaded)} above 4000 rpm`, danger: true, to: { at: "day", id: oil[0]!.session.id } });
  }
  for (const p of b.parts) {
    if (!p.on_car || p.used == null || p.used < 0.8) continue;
    const unsure = unsureOf(p);
    const to = { at: "parts", id: p.part.id } as const;
    out.push(unsure
      ? { id: `part:${p.part.id}`, title: `Say when the ${p.part.bar} roll bar was connected`, fact: `${p.part.name} would be past its fatigue life if it always was`, danger: true, to }
      : { id: `part:${p.part.id}`, title: p.used >= 1 ? `${p.part.name} is past its life` : `${p.part.name} is nearly due`, fact: `${Math.round(p.used * 100)} % of its ${p.used === p.fatigue ? "fatigue" : "service"} life used`, danger: p.used >= 1, to });
  }
  for (const i of b.issues) if (!i.fixed_on && i.severity !== "minor") out.push({ id: `issue:${i.id}`, title: i.title || "Problem with no name", fact: `${i.system}, not fixed yet`, danger: i.severity === "stopped", to: { at: "problems", id: i.id } });
  const driven = b.sessions.filter((s) => s.km > 0);
  const bare = driven.filter((s) => !s.rows.some((r) => r.counted && CORNERS.some((c) => (r.run.tires ?? s.session.tires)[c])));
  if (bare.length) out.push({ id: "notires", title: "Say which tires were on", fact: names(bare.map((s) => s.session.name)), danger: false, to: { at: "day", id: bare[0]!.session.id } });
  const dry = driven.filter((s) => s.session.fuel_used_l == null);
  if (dry.length) out.push({ id: "nofuel", title: "Enter the fuel used", fact: names(dry.map((s) => s.session.name)), danger: false, to: { at: "day", id: dry[0]!.session.id } });
  return out.sort((x, y) => Number(y.danger) - Number(x.danger));
}
const names = (v: string[]) => (v.length > 2 ? `${v[0]} and ${v.length - 1} more test days` : v.join(" and "));
export const minutes = (s: number): string => (s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`);
