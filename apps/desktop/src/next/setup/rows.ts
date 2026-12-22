/* The sheet's rows. Corner values take two rows, front and rear, with left and right side by side. */
import { GROUP_LABELS, GROUP_ORDER, PARAMS, fmtLap, getParamValue, modelName, type CornerKey, type ParamDef, type ParamValue, type RideRollResult, type Setup, type SimRunLink } from "@helios/setup";

export type Row =
  | { kind: "head"; id: string; label: string }
  | { kind: "pair"; id: string; label: string; unit?: string; l: ParamDef; r: ParamDef }
  | { kind: "one"; id: string; label: string; unit?: string; p: ParamDef }
  | { kind: "calc"; id: string; label: string; unit?: string; text: (s: Setup) => string; value: (s: Setup) => number | null };

const NAMES: Record<string, string> = {
  pressure_psi: "Pressure", toe_deg: "Toe", camber_deg: "Camber", camber_shims: "Camber shims", caster_deg: "Caster", kpi_deg: "Kingpin angle", spring_lbs_in: "Spring", arb_setting: "Roll bar blade",
  damper_lsb: "Slow bump", damper_hsb: "Fast bump", damper_lsr: "Slow rebound", damper_hsr: "Fast rebound", ride_height_in: "Ride height", corner_weight_lbs: "Corner weight",
};
const GROUPS: Record<string, string> = { ...GROUP_LABELS, springs_dampers: "Springs and dampers", ride_weights: "Ride height and weight", arb_roll: "Roll stiffness", ergo: "Driver fit" };
const ONE: Record<string, string> = { "tires.condition": "Condition", "tires.set_id": "Set", "aero.tufts": "Tufts", "engine.rads": "Radiators", "brakes.balance_pct_front": "Balance, front" };
const UNIT: Record<string, string> = { "lbs/in": "lb/in", lbs: "lb", "1–7": "1 to 7", T: "teeth" };
export const unitOf = (p: ParamDef): string | undefined => (p.unit ? (UNIT[p.unit] ?? p.unit) : undefined);
export const fieldName = (field: string): string => NAMES[field] ?? field;
export const labelOf = (p: ParamDef): string => { const [d, c, f] = p.path.split("."); return d === "corners" ? `${c!.toUpperCase()} ${NAMES[f!]!.toLowerCase()}` : (ONE[p.path] ?? p.label); };
export const cornerParam = (k: CornerKey, field: string): ParamDef | undefined => PARAMS.find((p) => p.path === `corners.${k}.${field}`);

const FIXED: Row[] = GROUP_ORDER.flatMap((g): Row[] => {
  const out: Row[] = [{ kind: "head", id: `h:${g}`, label: GROUPS[g]! }];
  const seen = new Set<string>();
  for (const p of PARAMS.filter((x) => x.group === g)) {
    const [d, , f] = p.path.split(".");
    if (d !== "corners") { out.push({ kind: "one", id: p.path, label: labelOf(p), unit: unitOf(p), p }); continue; }
    if (seen.has(f!)) continue;
    seen.add(f!);
    for (const [end, l, r] of [["front", "fl", "fr"], ["rear", "rl", "rr"]] as const) {
      const a = cornerParam(l, f!), b = cornerParam(r, f!);
      if (a && b) out.push({ kind: "pair", id: `${f}:${end}`, label: `${NAMES[f!]}, ${end}`, unit: unitOf(p), l: a, r: b });
    }
  }
  return out;
});
export function rowsOf(rr: Map<string, RideRollResult>, links: SimRunLink[], mine: Setup[]): Row[] {
  const calc = (id: string, label: string, unit: string, d: number, get: (r: RideRollResult) => number): Row => {
    const value = (s: Setup) => { const r = rr.get(s.id); return r ? get(r) : null; };
    return { kind: "calc", id, label, unit, value, text: (s) => value(s)?.toFixed(d) ?? "" };
  };
  const ids = new Set(mine.map((s) => s.id));
  const boards = new Map<string, { name: string; best: Map<string, number> }>();
  for (const l of links) {
    if (l.best_lap_s == null || !ids.has(l.setup_id)) continue;
    const k = `${l.track}|${l.vehicle_model}`;
    const b = boards.get(k) ?? { name: `${l.track_name || l.track}, ${modelName(l.vehicle_model).toLowerCase()}`, best: new Map() };
    b.best.set(l.setup_id, Math.min(l.best_lap_s, b.best.get(l.setup_id) ?? Infinity));
    boards.set(k, b);
  }
  return [
    ...FIXED,
    { kind: "head", id: "h:calc", label: "Worked out" },
    calc("c:rsd", "Roll stiffness, front share", "%", 1, (r) => r.rollStiffDist * 100),
    calc("c:rg", "Roll gradient", "°/g", 3, (r) => r.rollGradientTire),
    calc("c:pg", "Pitch gradient", "°/g", 3, (r) => r.pitchGradientTire),
    calc("c:ff", "Ride frequency, front", "Hz", 2, (r) => r.frontRideFreq),
    calc("c:fr", "Ride frequency, rear", "Hz", 2, (r) => r.rearRideFreq),
    ...(boards.size ? [{ kind: "head", id: "h:sim", label: "Best simulator lap" } as Row, ...[...boards].map(([k, b]): Row => ({ kind: "calc", id: `s:${k}`, label: b.name, unit: "s", value: (s) => b.best.get(s.id) ?? null, text: (s) => { const v = b.best.get(s.id); return v == null ? "" : fmtLap(v); } }))] : []),
  ];
}
export const norm = (v: ParamValue): ParamValue => (v === "" || v === undefined ? null : v);
export const differs = (s: Setup, ref: Setup | null, p: ParamDef): boolean => !!ref && norm(getParamValue(s, p)) !== norm(getParamValue(ref, p));
export const changesOf = (s: Setup, ref: Setup | null): ParamDef[] => (ref ? PARAMS.filter((p) => differs(s, ref, p)) : []);
export const limitsOf = (p: ParamDef): [number, number] | null => (p.path.includes("damper_") ? [0, 30] : p.path.endsWith("arb_setting") ? [1, 7] : p.unit === "%" ? [0, 100] : null);
/** What was typed or pasted, as the value to keep. `undefined` when it does not fit. */
export function parse(p: ParamDef, text: string): ParamValue | undefined {
  const t = text.trim();
  if (p.options) { const w = t.toLowerCase(); return !w ? "" : p.options.find((o) => o.startsWith(w)); }
  if (p.kind === "text") return t;
  if (!t) return null;
  const n = Number(t.replace(/−/g, "-"));
  const lim = limitsOf(p);
  return !Number.isFinite(n) || (lim && (n < lim[0] || n > lim[1])) ? undefined : n;
}

export interface Change { label: string; now: string; was: string }
const said = (v: ParamValue, p: ParamDef): string => { const u = unitOf(p); return norm(v) == null ? "empty" : `${v}${!u || u === "1 to 7" ? "" : u === "°" ? u : ` ${u}`}`; };
/** What differs, with corners that changed alike told once: "Front pressure", or "Pressure" for all four. */
export function changeList(s: Setup, ref: Setup | null): Change[] {
  const out: Change[] = [], done = new Set<string>();
  const changed = changesOf(s, ref);
  for (const p of changed) {
    if (done.has(p.path)) continue;
    const now = said(getParamValue(s, p), p), was = said(getParamValue(ref!, p), p);
    const [d, c, f] = p.path.split(".");
    let label = labelOf(p);
    if (d === "corners") {
      const same = (ks: string[]) => ks.map((k) => changed.find((q) => q.path === `corners.${k}.${f}`)).filter((q): q is ParamDef => !!q && said(getParamValue(s, q), q) === now && said(getParamValue(ref!, q), q) === was);
      const all = same(["fl", "fr", "rl", "rr"]), axle = same(c![0] === "f" ? ["fl", "fr"] : ["rl", "rr"]);
      const take = all.length === 4 ? all : axle.length === 2 ? axle : [p];
      for (const q of take) done.add(q.path);
      if (take.length === 4) label = NAMES[f!]!; else if (take.length === 2) label = `${NAMES[f!]}, ${c![0] === "f" ? "front" : "rear"}`;
    }
    out.push({ label, now, was });
  }
  return out;
}
