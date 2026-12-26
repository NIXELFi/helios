import type {
  Setup, CornerSetup, ChassisSetup, TiresSetup, AeroSetup,
  EngineSetup, DrivetrainSetup, BrakesSetup, ErgoSetup, CornerKey,
} from "./types";
import { BAR_LINKS, CORNER_KEYS, CORNER_LABELS } from "./types";

// Parameter registry generated from the team's real SDM26 setup sheet. Every
// car-specific setup item is described once (group, dot-path into Setup,
// label, unit, input kind) and the SetupSheet / Setups form / Compare views
// all render from this list. Add a field to a domain interface in types.ts +
// one line here and it appears everywhere.

export type ParamValue = string | number | null;

export interface ParamDef {
  group: string;
  path: string; // dot path into Setup, e.g. "corners.fl.pressure_psi"
  label: string;
  unit?: string;
  kind: "number" | "text";
  step?: number;
  /** The only words that fit, for a value picked instead of typed. */
  options?: readonly string[];
}

export const GROUP_ORDER = [
  "tires", "alignment", "springs_dampers", "ride_weights",
  "arb_roll", "aero", "engine", "drivetrain", "brakes", "ergo",
] as const;

export const GROUP_LABELS: Record<(typeof GROUP_ORDER)[number], string> = {
  tires: "Tires",
  alignment: "Alignment",
  springs_dampers: "Springs & Dampers",
  ride_weights: "Ride Height & Weights",
  arb_roll: "Roll Stiffness",
  aero: "Aero",
  engine: "Engine",
  drivetrain: "Drivetrain",
  brakes: "Brakes",
  ergo: "Ergo",
};

type Group = (typeof GROUP_ORDER)[number];
type Opts = { unit?: string; kind?: "number" | "text"; step?: number; options?: readonly string[] };

// Typed path builders — a typo'd field name is a compile error here instead
// of a silently blank sheet row.
function corner(group: Group, key: CornerKey, field: string & keyof CornerSetup, label: string, opts: Opts = {}): ParamDef {
  return {
    group, path: `corners.${key}.${field}`,
    label: `${CORNER_LABELS[key]} ${label}`,
    kind: opts.kind ?? "number", unit: opts.unit, step: opts.step,
  };
}
function eachCorner(group: Group, field: string & keyof CornerSetup, label: string, opts: Opts = {}): ParamDef[] {
  return CORNER_KEYS.map((k) => corner(group, k, field, label, opts));
}
function frontCorners(group: Group, field: string & keyof CornerSetup, label: string, opts: Opts = {}): ParamDef[] {
  return (["fl", "fr"] as CornerKey[]).map((k) => corner(group, k, field, label, opts));
}
function chassis(group: Group, field: string & keyof ChassisSetup, label: string, opts: Opts = {}): ParamDef {
  return { group, path: `chassis.${field}`, label, kind: opts.kind ?? "number", unit: opts.unit, step: opts.step, options: opts.options };
}
function domain<D extends "tires" | "aero" | "engine" | "drivetrain" | "brakes" | "ergo">(
  group: Group, dom: D,
  field: string & keyof (D extends "tires" ? TiresSetup
    : D extends "aero" ? AeroSetup
    : D extends "engine" ? EngineSetup
    : D extends "drivetrain" ? DrivetrainSetup
    : D extends "brakes" ? BrakesSetup
    : ErgoSetup),
  label: string, opts: Opts = {},
): ParamDef {
  return { group, path: `${dom}.${field}`, label, kind: opts.kind ?? "number", unit: opts.unit, step: opts.step };
}

export const PARAMS: ParamDef[] = [
  // ── Tires ──────────────────────────────────────────────────────────────────
  domain("tires", "tires", "compound", "Compound", { kind: "text" }),
  domain("tires", "tires", "condition", "Condition (wet/dry/comp)", { kind: "text" }),
  domain("tires", "tires", "set_id", "Tire set ID", { kind: "text" }),
  ...eachCorner("tires", "pressure_psi", "pressure", { unit: "psi", step: 0.5 }),
  // ── Alignment ──────────────────────────────────────────────────────────────
  ...eachCorner("alignment", "toe_deg", "toe", { unit: "°", step: 0.05 }),
  ...eachCorner("alignment", "camber_deg", "camber", { unit: "°", step: 0.1 }),
  ...eachCorner("alignment", "camber_shims", "camber shims", { kind: "text" }),
  ...frontCorners("alignment", "caster_deg", "caster", { unit: "°", step: 0.1 }),
  ...frontCorners("alignment", "kpi_deg", "KPI", { unit: "°", step: 0.1 }),
  // ── Springs & Dampers ──────────────────────────────────────────────────────
  ...eachCorner("springs_dampers", "spring_lbs_in", "spring", { unit: "lbs/in" }),
  chassis("springs_dampers", "arb_front", "Roll bar, front", { kind: "text", options: BAR_LINKS }),
  chassis("springs_dampers", "arb_rear", "Roll bar, rear", { kind: "text", options: BAR_LINKS }),
  ...eachCorner("springs_dampers", "arb_setting", "ARB", { unit: "1–7" }),
  ...eachCorner("springs_dampers", "damper_lsb", "LSB", { unit: "clicks", step: 1 }),
  ...eachCorner("springs_dampers", "damper_hsb", "HSB", { unit: "clicks", step: 1 }),
  ...eachCorner("springs_dampers", "damper_lsr", "LSR", { unit: "clicks", step: 1 }),
  ...eachCorner("springs_dampers", "damper_hsr", "HSR", { unit: "clicks", step: 1 }),
  // ── Ride Height & Weights ──────────────────────────────────────────────────
  ...eachCorner("ride_weights", "ride_height_in", "ride height", { unit: "in", step: 0.05 }),
  ...eachCorner("ride_weights", "corner_weight_lbs", "corner weight", { unit: "lbs", step: 0.5 }),
  chassis("ride_weights", "total_weight_lbs", "Total weight", { unit: "lbs", step: 0.5 }),
  chassis("ride_weights", "fuel_pct", "Fuel", { unit: "%" }),
  chassis("ride_weights", "front_pct", "Front weight", { unit: "%", step: 0.1 }),
  chassis("ride_weights", "left_pct", "Left weight", { unit: "%", step: 0.1 }),
  chassis("ride_weights", "cross_pct", "Cross weight", { unit: "%", step: 0.1 }),
  chassis("ride_weights", "measured_on", "Measured on", { kind: "text" }),
  // ── Roll Stiffness (ARB is per-corner, in Springs & Dampers) ───────────────
  chassis("arb_roll", "roll_stiff_front", "Front roll stiffness", { kind: "text" }),
  chassis("arb_roll", "roll_stiff_rear", "Rear roll stiffness", { kind: "text" }),
  // ── Aero ───────────────────────────────────────────────────────────────────
  domain("aero", "aero", "f_wing_cfg", "Front wing config", { kind: "text" }),
  domain("aero", "aero", "front_wing_height_in", "Front wing height", { unit: "in", step: 0.05 }),
  domain("aero", "aero", "front_wing_angle_deg", "Front wing angle", { unit: "°", step: 0.5 }),
  domain("aero", "aero", "utray_cfg", "Undertray config", { kind: "text" }),
  domain("aero", "aero", "utray_height_in", "Undertray height", { unit: "in", step: 0.05 }),
  domain("aero", "aero", "r_wing_cfg", "Rear wing config", { kind: "text" }),
  domain("aero", "aero", "rear_wing_height_in", "Rear wing height", { unit: "in", step: 0.05 }),
  domain("aero", "aero", "rear_wing_angle_deg", "Rear wing angle", { unit: "°", step: 0.5 }),
  domain("aero", "aero", "rake_angle_deg", "Rake angle", { unit: "°", step: 0.05 }),
  domain("aero", "aero", "tufts", "Tufts (Y/N)", { kind: "text" }),
  // ── Engine ─────────────────────────────────────────────────────────────────
  domain("engine", "engine", "throttle_map", "Throttle map", { kind: "text" }),
  domain("engine", "engine", "tc", "Traction control", { kind: "text" }),
  domain("engine", "engine", "lc", "Launch control", { kind: "text" }),
  domain("engine", "engine", "rads", "Radiators (free/cover %)", { kind: "text" }),
  // ── Drivetrain ─────────────────────────────────────────────────────────────
  domain("drivetrain", "drivetrain", "diff_preload_nm", "Diff preload", { unit: "N·m" }),
  domain("drivetrain", "drivetrain", "ramp_angle", "Diff ramp angle", { kind: "text" }),
  domain("drivetrain", "drivetrain", "sprocket_engine", "Engine sprocket", { unit: "T" }),
  domain("drivetrain", "drivetrain", "sprocket_diff", "Diff sprocket", { unit: "T" }),
  domain("drivetrain", "drivetrain", "final_drive", "Final drive", { step: 0.1 }),
  domain("drivetrain", "drivetrain", "chain_tension", "Chain tension", { kind: "text" }),
  // ── Brakes ─────────────────────────────────────────────────────────────────
  domain("brakes", "brakes", "balance_pct_front", "Brake balance (front)", { unit: "%", step: 0.5 }),
  domain("brakes", "brakes", "pedal_travel", "Pedal travel", { kind: "text" }),
  // ── Ergo ───────────────────────────────────────────────────────────────────
  domain("ergo", "ergo", "pedal_position", "Pedal position", { kind: "text" }),
];

export function getParamValue(s: Setup, p: ParamDef): ParamValue {
  let cur: unknown = s;
  for (const seg of p.path.split(".")) {
    if (cur === null || cur === undefined || typeof cur !== "object") return null;
    cur = (cur as Record<string, unknown>)[seg];
  }
  return (cur as ParamValue) ?? null;
}

export function withParamValue(s: Setup, p: ParamDef, value: ParamValue): Setup {
  const segs = p.path.split(".");
  // Immutable set along a 2–3 segment path. Depth is bounded by the registry
  // (max corners.<key>.<field>), so plain recursion is fine.
  function setAt(obj: unknown, i: number): unknown {
    const seg = segs[i];
    if (seg === undefined) return value;
    const rec = (obj ?? {}) as Record<string, unknown>;
    return { ...rec, [seg]: setAt(rec[seg], i + 1) };
  }
  return setAt(s, 0) as Setup;
}

/** A cell counts as changed when it differs from the reference setup's value.
 *  Empty string and null are the same "unset" state so blank text fields
 *  don't light the whole sheet up. */
export function paramChanged(s: Setup, ref: Setup, p: ParamDef): boolean {
  const norm = (v: ParamValue) => (v === "" ? null : v);
  return norm(getParamValue(s, p)) !== norm(getParamValue(ref, p));
}

export function countChanges(s: Setup, ref: Setup): number {
  return PARAMS.reduce((n, p) => n + (paramChanged(s, ref, p) ? 1 : 0), 0);
}

export function formatParam(v: ParamValue): string {
  if (v === null || v === "") return "—";
  return String(v);
}
