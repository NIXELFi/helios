// Every entity is shaped 1:1 to a future Supabase table so migration off
// local-first Dexie stays mechanical. Keep field names snake_case to match.
//
// The Setup shape mirrors the team's real SDM26 setup sheet (DIGITAL
// SDM26SETUPSHEET.xlsx): per-corner FL/FR/RL/RR blocks plus chassis, tires,
// aero, engine, drivetrain, brakes and ergo domains. DAQ items and the
// event-level header rows (date/weather/temps/location) are deliberately
// excluded — those live on Test Events, not on a setup.

export interface BaseRecord {
  id: string;
  created_at: string;
  updated_at: string;
}

// ── Vehicle ───────────────────────────────────────────────────────────────────
export interface Vehicle extends BaseRecord {
  name: string;
  year: number;
  series: string;
  notes: string;
}

// ── Ride/Roll configuration ───────────────────────────────────────────────────
// A named baseline for the Ride/Roll Calculator: the fixed vehicle geometry +
// aero + reference ARB/spring values (a full RideRollInputs). Setups overlay
// their tuning knobs on this (see model/setupCalc.ts). vehicle_id "" = a generic
// template not tied to a vehicle. `inputs` is stored as a JSON blob (maps to a
// Supabase JSONB column later). RideRollInputs is imported as a type only to
// avoid coupling the entity layer to the calc engine at runtime.
export interface RideRollConfig extends BaseRecord {
  vehicle_id: string;
  name: string;
  inputs: import("./rideroll").RideRollInputs;
}

// ── Per-corner setup block (FL / FR / RL / RR) ───────────────────────────────
export interface CornerSetup {
  pressure_psi: number | null;
  toe_deg: number | null;
  camber_deg: number | null;
  camber_shims: string;
  spring_lbs_in: number | null;
  /** ARB blade/setting position, adjustable per corner (1–7 on SDM26). */
  arb_setting: number | null;
  // Damper clicks, 0–30 each: low/high-speed bump + low/high-speed rebound.
  damper_lsb: number | null;
  damper_hsb: number | null;
  damper_lsr: number | null;
  damper_hsr: number | null;
  ride_height_in: number | null;
  corner_weight_lbs: number | null;
  // Front corners only on the physical car; harmless nulls on the rears.
  caster_deg: number | null;
  kpi_deg: number | null;
}

/** Max damper adjustment range (clicks) per setting. */
export const DAMPER_MAX_CLICKS = 30;

export type CornerKey = "fl" | "fr" | "rl" | "rr";
export const CORNER_KEYS: CornerKey[] = ["fl", "fr", "rl", "rr"];
export const CORNER_LABELS: Record<CornerKey, string> = {
  fl: "FL", fr: "FR", rl: "RL", rr: "RR",
};

// ── Whole-car domains ─────────────────────────────────────────────────────────
export const BAR_LINKS = ["connected", "disconnected"] as const;
export type BarLink = (typeof BAR_LINKS)[number] | "";
export interface ChassisSetup {
  total_weight_lbs: number | null;
  fuel_pct: number | null;
  front_pct: number | null;
  left_pct: number | null;
  cross_pct: number | null;
  measured_on: string; // flat patch / setup pad / alignment rig / track side
  // ARB is now adjustable per corner (see CornerSetup.arb_setting).
  /** Whether each roll bar's drop links were on. "" or missing: not written down. */
  arb_front?: BarLink;
  arb_rear?: BarLink;
  roll_stiff_front: string;
  roll_stiff_rear: string;
  notes: string;
}

export interface TiresSetup {
  compound: string;
  condition: string; // wet / dry / comp
  set_id: string;
  notes: string;
}

export interface AeroSetup {
  f_wing_cfg: string;
  front_wing_height_in: number | null;
  front_wing_angle_deg: number | null;
  utray_cfg: string;
  utray_height_in: number | null;
  r_wing_cfg: string;
  rear_wing_height_in: number | null;
  rear_wing_angle_deg: number | null;
  rake_angle_deg: number | null;
  tufts: string; // Y / N
  notes: string;
}

export interface EngineSetup {
  throttle_map: string;
  tc: string; // yes / no / custom
  lc: string; // yes / no / custom
  rads: string; // free / cover %
  notes: string;
}

export interface DrivetrainSetup {
  diff_preload_nm: number | null;
  ramp_angle: string; // e.g. "40 / 50"
  chain_tension: string;
  sprocket_engine: number | null;
  sprocket_diff: number | null;
  final_drive: number | null;
  notes: string;
}

export interface BrakesSetup {
  balance_pct_front: number | null;
  pedal_travel: string;
  notes: string;
}

export interface ErgoSetup {
  pedal_position: string;
  notes: string;
}

// ── Setup (immutable + versioned; clone-to-edit via nextSetupVersion) ─────────
export interface Setup extends BaseRecord {
  vehicle_id: string;
  version: number;
  label: string;
  /** Setup Status — ready to run (green) vs not ready (red). */
  ready: boolean;
  /** Setup Type — true = DRY, false = WET. */
  dry: boolean;
  /** Track layout this setup was built for. Swap it to "replace entirely";
   *  edit the map (or save-as a variant) in the Track Maps tab. */
  track_map_id: string;
  corners: Record<CornerKey, CornerSetup>;
  chassis: ChassisSetup;
  tires: TiresSetup;
  aero: AeroSetup;
  engine: EngineSetup;
  drivetrain: DrivetrainSetup;
  brakes: BrakesSetup;
  ergo: ErgoSetup;
  notes: string;
}

// ── Sim run link (a driver-in-loop simulator run tied to a setup) ─────────────
// The Sim module's run archive (fsae-sim run.json manifests) records the
// run-to-run setup each best lap was set on — `stats.setup`, keyed by sim
// parameter path (roll.rsdFront, brakeBiasFront, diff.preloadNm, ...). Linking
// a run to a Setup snapshots what matters for the sheet so the link survives
// the run being deleted from disk or the sim board moving to a new era.
export interface SimRunLink extends BaseRecord {
  setup_id: string;
  /** The simulator's run id (its directory name in the run archive). */
  run_id: string;
  driver: string;
  track: string;
  track_name: string;
  /** 2 = bicycle (validated), 3 = 4-wheel beta. */
  vehicle_model: number;
  best_lap_s: number | null;
  started_at: string | null;
  /** The sim's run-to-run setup for the best lap, by sim parameter path. */
  sim_setup: Record<string, number> | null;
  note: string;
}

// ── Setup driver comments (KPI block from the SDM26 sheet footer) ────────────
// Control & stability are rated /10 at corner entry, mid and exit; overall
// grip /10; balance is -5 (understeer) … 0 (neutral) … +5 (oversteer).
export const KPI_TEN_AXES = [
  { key: "control_entry", label: "Control — entry" },
  { key: "control_mid", label: "Control — mid" },
  { key: "control_exit", label: "Control — exit" },
  { key: "stability_entry", label: "Stability — entry" },
  { key: "stability_mid", label: "Stability — mid" },
  { key: "stability_exit", label: "Stability — exit" },
  { key: "grip_overall", label: "Overall grip" },
] as const;

export type KpiTenKey = (typeof KPI_TEN_AXES)[number]["key"];

export interface SetupComment extends BaseRecord {
  setup_id: string;
  driver: string;
  /** 0–10, null until the driver gave one. */
  kpis: Record<KpiTenKey, number | null>;
  balance: number | null; // -5 … +5
  /** Representative lap time the driver ran on this setup (seconds). */
  lap_time_s: number | null;
  comment: string;
}

// Floating driver note pinned to a point on this setup's track map (x,y in the
// track's meter coordinate space). Lets a driver mark feedback at a specific
// corner / straight / braking zone while reviewing a setup.
export interface SetupTrackNote extends BaseRecord {
  setup_id: string;
  driver: string;
  x: number;
  y: number;
  text: string;
}

// ── TestEvent ─────────────────────────────────────────────────────────────────
export type TrackCondition = "dry" | "damp" | "wet";

export interface TestEvent extends BaseRecord {
  vehicle_id: string;
  name: string;
  date: string;
  location: string;
  condition: TrackCondition;
  ambient_temp_c: number | null;
  track_temp_c: number | null;
  notes: string;
}

// ── Run ───────────────────────────────────────────────────────────────────────
export type RunType =
  | "skidpad"
  | "autocross"
  | "endurance"
  | "acceleration"
  | "practice"
  | "other";

export interface Run extends BaseRecord {
  event_id: string;
  setup_id: string;
  driver: string;
  run_number: number;
  run_type: RunType;
  objective: string;
  notes: string;
}

// ── Results (manual entry this phase; named fields + free key/value extra) ────
export interface Results extends BaseRecord {
  run_id: string;
  lap_time_s: number | null;
  best_sector_s: number | null;
  top_speed_kph: number | null;
  extra: Record<string, number | string>;
  notes: string;
}

// ── DriverFeedback (run-level quick rubric; setup-level KPIs live above) ─────
export const RUBRIC_AXES = [
  { key: "balance", label: "Balance (oversteer / understeer)" },
  { key: "turn_in", label: "Turn-in response" },
  { key: "mid_corner", label: "Mid-corner stability" },
  { key: "traction", label: "Traction (exit)" },
  { key: "braking", label: "Braking stability" },
  { key: "confidence", label: "Overall confidence" },
] as const;

export type RubricKey = (typeof RUBRIC_AXES)[number]["key"];

export interface DriverFeedback extends BaseRecord {
  run_id: string;
  driver: string;
  ratings: Record<RubricKey, number>;
  freeform: string;
}

// ── Track maps (block-based) ─────────────────────────────────────────────────
// A course is a sequence of freely placed + rotated building blocks; the
// racing line is GENERATED through the blocks in order once the course has a
// start and finish line. Block order in the array IS the driving order.
export type CourseType = "autocross" | "endurance";

export interface TrackPoint {
  x: number; // meters, editor plane (y down)
  y: number;
}

export type BlockType = "gate" | "slalom" | "box";

/** FSAE D.11.1.e: slalom cone spacing 7.62–12.19 m. */
export const SLALOM_SPACING_MIN_M = 7.62;
export const SLALOM_SPACING_MAX_M = 12.19;
/** Boxes are 25' × 25'. */
export const BOX_SIZE_M = 7.62;

export interface TrackBlock {
  id: string;
  type: BlockType;
  name: string; // "G1", "SL1", "B1"…
  x: number; // center, meters
  y: number;
  /** Heading of travel through the block, degrees; 0 = +x, clockwise (y down). */
  rotation_deg: number;
  /** Gate: cone-pair width across the driving direction. */
  width_m: number;
  /** Slalom only. */
  cone_count: number;
  spacing_m: number;
}

export interface StartFinishLine {
  x: number;
  y: number;
  rotation_deg: number;
  width_m: number;
}

/** Per-block driver notes (corner-by-corner feedback). target_id = block id,
 *  or "start" / "finish". */
export interface TrackNote {
  id: string;
  target_id: string;
  driver: string;
  rating: number | null; // 0–10
  comment: string;
}

export interface TrackMap extends BaseRecord {
  name: string;
  course_type: CourseType;
  /** Autocross defaults to an open course (start ≠ finish). */
  closed: boolean;
  track_width_m: number | null; // FSAE D.11.1.g: ≥ 3.5 m
  blocks: TrackBlock[];
  start_line: StartFinishLine | null;
  finish_line: StartFinishLine | null;
  /** Generated through the blocks; persisted on save so consumers (setup
   *  sheet thumbnails, analysis) don't recompute. */
  racing_line: TrackPoint[];
  track_notes: TrackNote[];
  /** Satellite underlay geo-reference; visible toggles the tile layer. */
  satellite: { lat: number; lon: number; zoom: number; visible: boolean } | null;
  notes: string;
}
