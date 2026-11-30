/* Units as the file has them.
 *
 * The numbers are never converted: somebody's math channel may already divide
 * them by 3.6. Only their name is corrected, and the registry's limits are
 * carried over into that unit, or dropped when that cannot be done. */

import type { ChannelMeta, ChannelStore } from "@helios/store";
import type { FileHead } from "./file-head";

/** value_in_base = value * k + c */
interface UnitDef { dim: string; k: number; c: number }
const U = (dim: string, k: number, c = 0): UnitDef => ({ dim, k, c });

const UNITS: Record<string, UnitDef> = {
  "m/s": U("speed", 1), "km/h": U("speed", 1 / 3.6), kph: U("speed", 1 / 3.6), kmh: U("speed", 1 / 3.6), "kmh-1": U("speed", 1 / 3.6),
  mph: U("speed", 0.44704), kn: U("speed", 0.514444), kt: U("speed", 0.514444), knots: U("speed", 0.514444), "ft/s": U("speed", 0.3048),
  pa: U("pressure", 0.001), kpa: U("pressure", 1), mpa: U("pressure", 1000), bar: U("pressure", 100), mbar: U("pressure", 0.1), hpa: U("pressure", 0.1),
  psi: U("pressure", 6.894757),
  c: U("temp", 1), degc: U("temp", 1), celsius: U("temp", 1), f: U("temp", 5 / 9, -160 / 9), degf: U("temp", 5 / 9, -160 / 9), k: U("temp", 1, -273.15),
  rpm: U("rpm", 1), "1/min": U("rpm", 1), "rev/min": U("rpm", 1),
  "%": U("percent", 1), percent: U("percent", 1),
  g: U("accel", 9.80665), "m/s2": U("accel", 1), "m/s/s": U("accel", 1),
  deg: U("angle", 1), "": U("none", 1), rad: U("angle", 180 / Math.PI),
  "deg/s": U("rate", 1), "rad/s": U("rate", 180 / Math.PI),
  mm: U("length", 0.001), cm: U("length", 0.01), m: U("length", 1), in: U("length", 0.0254), ft: U("length", 0.3048), km: U("length", 1000),
  v: U("volt", 1), mv: U("volt", 0.001), a: U("current", 1), ma: U("current", 0.001),
  s: U("time", 1), ms: U("time", 0.001), us: U("time", 1e-6),
  n: U("force", 1), kn_: U("force", 1000), lbf: U("force", 4.448222),
  nm: U("torque", 1), "n.m": U("torque", 1), "n-m": U("torque", 1), "lb-ft": U("torque", 1.355818),
  lambda: U("lambda", 1), la: U("lambda", 1), afr: U("afr", 1), hz: U("freq", 1),
  degbtdc: U("ign", 1), btdc: U("ign", 1),
};

export function unitKey(unit: string): string {
  return unit
    .trim()
    .replace(/\u00b0|\u00ba|\ufffd/g, "deg")
    .replace(/\u00b2/g, "2")
    .replace(/\u03bb/g, "lambda")
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/^degdeg/, "deg");
}

const defOf = (u: string): UnitDef | null => UNITS[unitKey(u)] ?? null;

/** Both name the same thing, so nothing needs saying. */
export function sameUnit(a: string, b: string): boolean {
  if (unitKey(a) === unitKey(b)) return true;
  const x = defOf(a);
  const y = defOf(b);
  return !!x && !!y && x.dim === y.dim && x.k === y.k && x.c === y.c;
}

/** Turns a value in `from` into `to`. Null when they do not measure the same thing. */
export function converter(from: string, to: string): ((v: number) => number) | null {
  if (unitKey(from) === unitKey(to)) return (v) => v;
  const a = defOf(from);
  const b = defOf(to);
  if (!a || !b || a.dim !== b.dim) return null;
  if (a.k === b.k && a.c === b.c) return (v) => v;
  return (v) => (v * a.k + a.c - b.c) / b.k;
}

/** The limits of `meta`, in `unit`. Dropped when they cannot be carried over. */
export function limitsIn(meta: Pick<ChannelMeta, "units" | "min" | "max" | "warn" | "alarm">, unit: string): Pick<ChannelMeta, "min" | "max" | "warn" | "alarm"> {
  const f = converter(meta.units, unit);
  const at = (v: number | undefined) => (f && v !== undefined ? f(v) : undefined);
  return { min: at(meta.min), max: at(meta.max), warn: at(meta.warn), alarm: at(meta.alarm) };
}

/** Name every channel's unit the way the file does. Returns what differed, in words. */
export function applySourceUnits(store: ChannelStore, head: FileHead | null): string[] {
  const said: string[] = [];
  for (const m of store.list()) {
    if (m.source === "math" || !m.source_header) continue;
    // A header that is the registry id was written by Helios (a simulator run).
    const own = m.source_header === m.id ? m.units : undefined;
    const unit = head?.units.get(m.source_header) ?? own;
    if (unit === undefined) continue;
    if (sameUnit(unit, m.units) || unitKey(unit) === "") {
      store.patchMeta(m.id, { source_units: m.units });
      continue;
    }
    const lim = limitsIn(m, unit);
    store.patchMeta(m.id, { units: unit, source_units: unit, ...lim });
    const dropped = lim.warn === undefined && m.warn !== undefined;
    said.push(`${m.display_name} is in ${plainUnit(unit)}${dropped ? `, so its limits in ${plainUnit(m.units)} are not used` : ""}`);
  }
  return said;
}

/** How a unit is written on screen. ASCII. */
export function plainUnit(unit: string): string {
  const u = unit.trim();
  if (!u) return "";
  const temp = /^(?:\u00b0|\u00ba|\ufffd)\s*([CF])$/i.exec(u);
  if (temp) return temp[1]!.toUpperCase();
  return u
    .replace(/\u00b0|\u00ba/g, "deg")
    .replace(/\u00b2/g, "2")
    .replace(/\u03bb/g, "lambda")
    .replace(/\u00b5|\u03bc/g, "u")
    .replace(/[^\x20-\x7e]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
