/* The inputs of a config: words, units, reading and writing them without losing a digit. */
import { getAt, setAt } from "../../../modules/cfd/editor/lib/path-helpers";
import { PIPE_FIELDS, SDM26_SCHEMA, VALVE_FIELDS, deriveTopology, type FieldMeta } from "../../../modules/cfd/lib/sdm26Schema";
import type { ParameterOverride } from "../../../modules/cfd/state/types";

export type Raw = Record<string, unknown>;
export type PipesKey = "intake_pipes" | "exhaust_primaries" | "exhaust_secondaries";
export type ValveKey = "intake_valve" | "exhaust_valve";

/** Shown units per stored SI unit. */
export const FACTOR: Record<string, number> = { mm: 1000, L: 1000 };

const WORDS: Record<string, string> = {
  name: "Name", n_cylinders: "Cylinders", firing_order: "Firing order", firing_interval: "Firing interval",
  "cylinder.bore": "Bore", "cylinder.stroke": "Stroke", "cylinder.con_rod_length": "Con rod", "cylinder.compression_ratio": "Compression",
  "cylinder.n_intake_valves": "Intake valves each", "cylinder.n_exhaust_valves": "Exhaust valves each",
  "combustion.wiebe_a": "Burn shape a", "combustion.wiebe_m": "Burn shape m", "combustion.combustion_duration": "Burn duration",
  "combustion.spark_advance": "Spark advance", "combustion.ignition_delay": "Ignition delay", "combustion.combustion_efficiency": "Combustion efficiency",
  "combustion.q_lhv": "Fuel energy", "combustion.afr_stoich": "Air fuel, stoichiometric", "combustion.afr_target": "Air fuel, target",
  "restrictor.throat_diameter": "Restrictor throat", "restrictor.discharge_coefficient": "Restrictor Cd",
  "restrictor.converging_half_angle": "Converging half angle", "restrictor.diverging_half_angle": "Diffuser half angle",
  "plenum.volume": "Plenum", "plenum.initial_pressure": "Plenum start pressure", "plenum.initial_temperature": "Plenum start temperature",
  __topology: "Joins", "exhaust_collector.length": "Collector", "exhaust_collector.diameter": "Collector bore", "exhaust_collector.diameter_out": "Collector, far end",
  "exhaust_collector.n_points": "Collector cells", "exhaust_collector.wall_temperature": "Collector wall",
  p_ambient: "Air pressure", T_ambient: "Air temperature", drivetrain_efficiency: "Driveline efficiency",
  "physics.spark_advance_rpm_slope_deg_per_krpm": "Spark slope with speed", "physics.duration_rpm_exp": "Burn duration with speed",
  "physics.restrictor_cd_mach_k": "Restrictor Cd with Mach", "physics.restrictor_loss_from_diffuser_geometry": "Diffuser loss from its angle",
  "physics.intake_junction_borda_carnot": "Plenum to runner loss", "physics.fmep_c": "Friction, quadratic",
};
const UNITS: Record<string, string> = { "°CA": "deg", "°BTDC": "deg", "°": "deg", "°/krpm": "deg / krpm", "bar·s²/m²": "bar s2/m2" };
const PIPE_WORDS: Record<string, string> = { name: "Name", length: "Length", diameter: "Bore in", diameter_out: "Bore out", n_points: "Cells", wall_temperature: "Wall", roughness: "Roughness" };
const VALVE_WORDS: Record<string, string> = { diameter: "Diameter", max_lift: "Lift", open_angle: "Opens", close_angle: "Closes", seat_angle: "Seat angle" };

export interface Field {
  path: string;
  label: string;
  unit: string;
  group: string;
  type: FieldMeta["type"];
  factor: number;
  /** In shown units. */
  min?: number;
  max?: number;
  required: boolean;
  meta: FieldMeta;
}

function toField(m: FieldMeta, path: string, label: string): Field {
  const factor = FACTOR[m.unit ?? ""] ?? 1;
  return { path, label, unit: UNITS[m.unit ?? ""] ?? m.unit ?? "", group: m.group, type: m.type, factor, min: m.min === undefined ? undefined : tidy(m.min * factor), max: m.max === undefined ? undefined : tidy(m.max * factor), required: !!m.required, meta: m };
}

export const FIELDS: readonly Field[] = SDM26_SCHEMA.map((m) => toField(m, m.key, WORDS[m.key] ?? m.label));
export const fieldAt = (path: string): Field | undefined => FIELDS.find((f) => f.path === path);
export const fieldsOf = (group: string): Field[] => FIELDS.filter((f) => f.group === group && !f.path.startsWith("__"));
export const valveFields = (key: ValveKey): Field[] => VALVE_FIELDS.map((m) => toField(m, `${key}.${m.key}`, VALVE_WORDS[m.key] ?? m.label));
export const pipeFields = (): Field[] => PIPE_FIELDS.map((m) => toField(m, m.key, PIPE_WORDS[m.key] ?? m.label));

/** Drops the float noise of a unit change and nothing else: 0.130665 m is 130.665 mm. */
export function tidy(n: number): number {
  return Number.isFinite(n) ? Number(n.toPrecision(12)) : n;
}

/** Every digit the file holds. */
export function shown(value: unknown, factor = 1): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "";
  const n = tidy(value * factor);
  const a = Math.abs(n);
  return a !== 0 && (a < 1e-4 || a >= 1e7) ? n.toExponential().replace("e+", "e") : String(n);
}

const LENGTH: Record<string, number> = { mm: 1, cm: 10, m: 1000, in: 25.4, inch: 25.4, '"': 25.4 };
const VOLUME: Record<string, number> = { l: 1, ml: 0.001, cc: 0.001, "cm3": 0.001, "in3": 0.016387064, m3: 1000 };

export type Typed = { ok: true; value: number | null; note: string | null } | { ok: false; why: string };

/** Reads `245`, `9.65 in`, `24.5 cm`. The note says what was converted. */
export function readTyped(text: string, f: Pick<Field, "unit" | "factor" | "min" | "max" | "required" | "type" | "label">): Typed {
  const t = text.trim().replace(/,/g, "");
  if (!t) return f.required ? { ok: false, why: `${f.label} cannot be empty` } : { ok: true, value: null, note: null };
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*([a-z"0-9/ ]*)$/i.exec(t);
  if (!m) return { ok: false, why: `${text.trim()} is not a number` };
  let n = Number(m[1]);
  const u = m[2]!.trim().toLowerCase();
  let note: string | null = null;
  if (u && u !== f.unit.toLowerCase()) {
    const table = f.unit === "mm" ? LENGTH : f.unit === "L" ? VOLUME : null;
    const k = table?.[u];
    if (k === undefined) return { ok: false, why: f.unit ? `${u} cannot become ${f.unit}` : `${f.label} has no unit` };
    n = tidy(n * k);
    note = `${m[1]} ${u} is ${n} ${f.unit}`;
  }
  if (!Number.isFinite(n)) return { ok: false, why: "Not a number" };
  if (f.type === "integer" && !Number.isInteger(n)) return { ok: false, why: "Whole numbers only" };
  if (f.min !== undefined && n < f.min) return { ok: false, why: `At least ${f.min}${f.unit ? " " + f.unit : ""}` };
  if (f.max !== undefined && n > f.max) return { ok: false, why: `At most ${f.max}${f.unit ? " " + f.unit : ""}` };
  return { ok: true, value: tidy(n / f.factor), note };
}

/* ---------- pipes that are drawn as one ---------- */

const pipesOf = (raw: Raw, key: PipesKey): Raw[] => (Array.isArray(raw[key]) ? (raw[key] as Raw[]) : []);

/** One value when every pipe agrees, the span when they do not. */
export function pipeValue(raw: Raw, key: PipesKey, sub: string): { same: boolean; first: number | null; lo: number; hi: number; n: number } {
  const v = pipesOf(raw, key).map((p) => p[sub]).filter((x): x is number => typeof x === "number" && Number.isFinite(x));
  const lo = v.length ? Math.min(...v) : NaN;
  const hi = v.length ? Math.max(...v) : NaN;
  return { same: v.length > 0 && hi - lo < 1e-12, first: v[0] ?? null, lo, hi, n: v.length };
}
export function setPipes(raw: Raw, key: PipesKey, sub: string, value: number | null): Raw {
  return setAt(raw, key, pipesOf(raw, key).map((p) => ({ ...p, [sub]: value })));
}

/* ---------- what changed ---------- */

export interface Change { id: string; label: string; from: string; to: string; unit: string }

const PIPE_NAMES: Record<PipesKey, string> = { intake_pipes: "Runner", exhaust_primaries: "Primary", exhaust_secondaries: "Secondary" };
const text = (v: unknown, factor: number): string => (v === null || v === undefined ? "none" : typeof v === "number" ? shown(v, factor) : typeof v === "boolean" ? (v ? "on" : "off") : Array.isArray(v) ? v.join(" ") : String(v));
const same = (a: unknown, b: unknown): boolean => a === b || (a === null && b === undefined) || (a === undefined && b === null) || JSON.stringify(a) === JSON.stringify(b);

/** Everything that differs, in the order of the engine, pipes that moved together counted once. */
export function changes(a: Raw, b: Raw): Change[] {
  const out: Change[] = [];
  const add = (id: string, label: string, x: unknown, y: unknown, factor: number, unit: string) => {
    if (!same(x, y)) out.push({ id, label, from: text(x, factor), to: text(y, factor), unit });
  };
  const pipes = (key: PipesKey) => {
    const A = pipesOf(a, key);
    const B = pipesOf(b, key);
    if (A.length !== B.length) {
      out.push({ id: `${key}.count`, label: `${PIPE_NAMES[key]} pipes`, from: String(A.length), to: String(B.length), unit: "" });
      if (!A.length || !B.length) return;
    }
    for (const f of pipeFields()) {
      if (f.path === "name") continue;
      const label = f.path === "length" ? PIPE_NAMES[key] : `${PIPE_NAMES[key]}, ${f.label.toLowerCase()}`;
      const va = A.map((p) => p[f.path]);
      const vb = B.map((p) => p[f.path]);
      const one = (v: unknown[]) => v.every((x) => same(x, v[0]));
      if (one(va) && one(vb)) add(`${key}.${f.path}`, label, va[0], vb[0], f.factor, f.unit);
      else for (let i = 0; i < Math.max(A.length, B.length); i++) add(`${key}.${i}.${f.path}`, `${label} ${i + 1}`, va[i], vb[i], f.factor, f.unit);
    }
  };
  const scalars = (group: string) => fieldsOf(group).forEach((f) => add(f.path, f.label, getAt(a, f.path), getAt(b, f.path), f.factor, f.unit));
  scalars("Intake");
  pipes("intake_pipes");
  for (const k of ["intake_valve", "exhaust_valve"] as const) {
    const n = k === "intake_valve" ? "Intake valve" : "Exhaust valve";
    valveFields(k).forEach((f) => add(f.path, `${n}, ${f.label.toLowerCase()}`, getAt(a, f.path), getAt(b, f.path), f.factor, f.unit));
    const ca = getAt(a, `${k}.cd_table`);
    const cb = getAt(b, `${k}.cd_table`);
    if (!same(ca, cb)) out.push({ id: `${k}.cd`, label: `${n}, flow table`, from: `${Array.isArray(ca) ? ca.length : 0} rows`, to: `${Array.isArray(cb) ? cb.length : 0} rows`, unit: "" });
  }
  scalars("Engine");
  if (deriveTopology(a) !== deriveTopology(b)) out.push({ id: "joins", label: "Joins", from: deriveTopology(a), to: deriveTopology(b), unit: "" });
  pipes("exhaust_primaries");
  if (deriveTopology(a) === deriveTopology(b)) pipes("exhaust_secondaries");
  scalars("Exhaust");
  scalars("Combustion");
  scalars("Ambient & drivetrain");
  scalars("Physics");
  // Keys the schema does not know are still changes.
  const known = new Set(["intake_pipes", "exhaust_primaries", "exhaust_secondaries", "intake_valve", "exhaust_valve", "cylinder", "combustion", "restrictor", "plenum", "exhaust_collector", "physics", ...FIELDS.map((f) => f.path)]);
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (!known.has(k) && !same(a[k], b[k])) out.push({ id: k, label: k.replace(/_/g, " "), from: typeof a[k] === "object" ? "other" : text(a[k], 1), to: typeof b[k] === "object" ? "changed" : text(b[k], 1), unit: "" });
  const deep = (root: "physics" | "plenum" | "restrictor" | "exhaust_collector" | "combustion" | "cylinder") => {
    const A = (a[root] ?? {}) as Raw;
    const B = (b[root] ?? {}) as Raw;
    for (const k of new Set([...Object.keys(A), ...Object.keys(B)])) {
      if (fieldAt(`${root}.${k}`) || same(A[k], B[k])) continue;
      out.push({ id: `${root}.${k}`, label: k.replace(/_/g, " "), from: typeof A[k] === "object" && A[k] ? "other" : text(A[k], 1), to: typeof B[k] === "object" && B[k] ? "changed" : text(B[k], 1), unit: "" });
    }
  };
  (["plenum", "restrictor", "cylinder", "exhaust_collector", "combustion", "physics"] as const).forEach(deep);
  return out;
}

/** The few words under a run: `Runner 245, +2`. */
export function changeWords(list: readonly Change[]): string {
  const c = list[0];
  if (!c) return "";
  return `${c.label} ${c.to}${list.length > 1 ? `, +${list.length - 1}` : ""}`;
}

/* ---------- solver parameters written back into a config ---------- */

type Where = { pipes: PipesKey; sub: string } | { path: string };
const PIPE_PARAM: Record<string, PipesKey> = { runner: "intake_pipes", primary: "exhaust_primaries", secondary: "exhaust_secondaries" };
const PIPE_SUB: Record<string, string> = { length: "length", diameter_in: "diameter", diameter_out: "diameter_out", n_cells: "n_points", wall_t: "wall_temperature" };
const SCALAR: Record<string, string> = {
  plenum_volume: "plenum.volume", plenum_length: "plenum.length", plenum_n_cells: "plenum.n_cells",
  collector_length: "exhaust_collector.length", collector_diameter_in: "exhaust_collector.diameter", collector_diameter_out: "exhaust_collector.diameter_out", collector_n_cells: "exhaust_collector.n_points", collector_wall_t: "exhaust_collector.wall_temperature",
  restrictor_throat_diameter: "restrictor.throat_diameter", restrictor_cd: "restrictor.discharge_coefficient", restrictor_diverging_half_angle_deg: "restrictor.diverging_half_angle",
  bore: "cylinder.bore", stroke: "cylinder.stroke", con_rod: "cylinder.con_rod_length", cr: "cylinder.compression_ratio",
  wiebe_a: "combustion.wiebe_a", wiebe_m: "combustion.wiebe_m", combustion_duration: "combustion.combustion_duration", spark_advance: "combustion.spark_advance", ignition_delay: "combustion.ignition_delay", eta_comb: "combustion.combustion_efficiency", q_lhv: "combustion.q_lhv", afr_stoich: "combustion.afr_stoich", afr_target: "combustion.afr_target",
  p_ambient: "p_ambient", t_ambient: "T_ambient", drivetrain_efficiency: "drivetrain_efficiency",
};

function whereIs(raw: Raw, path: string): Where | null {
  const m = /^(runner|primary|secondary)_(length|diameter_in|diameter_out|n_cells|wall_t)$/.exec(path);
  if (m) return { pipes: PIPE_PARAM[m[1]!]!, sub: PIPE_SUB[m[2]!]! };
  if (SCALAR[path]) return { path: SCALAR[path]! };
  const v = /^(intake|exhaust)_valve_(diameter|max_lift|open_angle|close_angle|seat_angle)$/.exec(path);
  if (v) return { path: `${v[1]}_valve.${v[2]}` };
  const phys = raw.physics as Raw | undefined;
  if (fieldAt(`physics.${path}`) || (phys && path in phys)) return { path: `physics.${path}` };
  return null;
}

/** The label and unit a solver path has on screen. */
export function paramWords(path: string): { label: string; unit: string; factor: number } {
  const bare = path.replace(/\[\d+\]$/, "");
  const idx = /\[(\d+)\]$/.exec(path);
  const tail = idx ? ` ${Number(idx[1]) + 1}` : "";
  const m = /^(runner|primary|secondary)_(length|diameter_in|diameter_out)$/.exec(bare);
  if (m) return { label: PIPE_NAMES[PIPE_PARAM[m[1]!]!] + (m[2] === "length" ? "" : m[2] === "diameter_in" ? ", bore in" : ", bore out") + tail, unit: "mm", factor: 1000 };
  const f = SCALAR[bare] ? fieldAt(SCALAR[bare]!) : fieldAt(`physics.${bare}`);
  if (f) return { label: f.label + tail, unit: f.unit, factor: f.factor };
  if (/_(length|diameter|max_lift|diameter_in|diameter_out)$/.test(bare)) return { label: words(bare) + tail, unit: "mm", factor: 1000 };
  return { label: words(bare) + tail, unit: "", factor: 1 };
}
const words = (p: string) => (p.charAt(0).toUpperCase() + p.slice(1)).replace(/_/g, " ");

/** A study's values put into a config. `left` names the ones a file cannot hold. */
export function applyParams(raw: Raw, values: Record<string, number>, pairs: readonly { leader: string; follower: string }[] = []): { raw: Raw; left: string[] } {
  let next = raw;
  const left: string[] = [];
  const all: Record<string, number> = { ...values };
  for (const p of pairs) if (values[p.leader] !== undefined) all[p.follower] = values[p.leader]!;
  for (const [full, value] of Object.entries(all)) {
    const idx = /\[(\d+)\]$/.exec(full);
    const path = full.replace(/\[\d+\]$/, "");
    const at = whereIs(raw, path);
    if (!at) {
      left.push(full);
      continue;
    }
    if ("pipes" in at) {
      const rows = pipesOf(next, at.pipes);
      if (!rows.length || rows.some((r) => r.diameter_profile && at.sub !== "wall_temperature")) {
        left.push(full);
        continue;
      }
      const put = at.sub === "n_points" ? Math.round(value) : value;
      next = setAt(next, at.pipes, rows.map((r, i) => (!idx || Number(idx[1]) === i ? { ...r, [at.sub]: put } : r)));
    } else {
      const was = getAt(next, at.path);
      next = setAt(next, at.path, typeof was === "boolean" ? value >= 0.5 : /n_points|n_cells/.test(at.path) ? Math.round(value) : value);
    }
  }
  return { raw: next, left };
}

/** The preset's value for a config path, when the preset sets it for every run. */
export function presetSets(path: string, overrides: readonly ParameterOverride[]): number | null {
  if (!path.startsWith("physics.")) return null;
  return overrides.find((o) => o.path === path.slice(8))?.value ?? null;
}
