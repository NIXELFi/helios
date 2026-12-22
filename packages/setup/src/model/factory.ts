import type {
  Vehicle, Setup, SetupComment, SetupTrackNote, TestEvent, Run, Results, DriverFeedback,
  CornerSetup, ChassisSetup, TiresSetup, AeroSetup, EngineSetup,
  DrivetrainSetup, BrakesSetup, ErgoSetup,
  TrackMap, TrackBlock, CourseType, RideRollConfig, SimRunLink,
} from "./types";
import { SDM26_BASELINE, type RideRollInputs } from "./rideroll";

export function newId(): string {
  return crypto.randomUUID();
}

function now(): string {
  return new Date().toISOString();
}

function base() {
  return { id: newId(), created_at: now(), updated_at: now() };
}

export function emptyCorner(): CornerSetup {
  return {
    pressure_psi: null,
    toe_deg: null,
    camber_deg: null, camber_shims: "",
    spring_lbs_in: null,
    arb_setting: null,
    damper_lsb: null, damper_hsb: null,
    damper_lsr: null, damper_hsr: null,
    ride_height_in: null,
    corner_weight_lbs: null,
    caster_deg: null, kpi_deg: null,
  };
}

function emptyChassis(): ChassisSetup {
  return {
    total_weight_lbs: null, fuel_pct: null,
    front_pct: null, left_pct: null, cross_pct: null,
    measured_on: "",
    arb_front: "", arb_rear: "",
    roll_stiff_front: "", roll_stiff_rear: "",
    notes: "",
  };
}

function emptyTires(): TiresSetup {
  return { compound: "", condition: "", set_id: "", notes: "" };
}

function emptyAero(): AeroSetup {
  return {
    f_wing_cfg: "", front_wing_height_in: null, front_wing_angle_deg: null,
    utray_cfg: "", utray_height_in: null,
    r_wing_cfg: "", rear_wing_height_in: null, rear_wing_angle_deg: null,
    rake_angle_deg: null, tufts: "",
    notes: "",
  };
}

function emptyEngine(): EngineSetup {
  return { throttle_map: "", tc: "", lc: "", rads: "", notes: "" };
}

function emptyDrivetrain(): DrivetrainSetup {
  return {
    diff_preload_nm: null, ramp_angle: "", chain_tension: "",
    sprocket_engine: null, sprocket_diff: null, final_drive: null,
    notes: "",
  };
}

function emptyBrakes(): BrakesSetup {
  return { balance_pct_front: null, pedal_travel: "", notes: "" };
}

function emptyErgo(): ErgoSetup {
  return { pedal_position: "", notes: "" };
}

export function makeVehicle(
  partial: Partial<Omit<Vehicle, "id" | "created_at" | "updated_at">> = {},
): Vehicle {
  return {
    ...base(),
    name: "", year: new Date().getFullYear(), series: "", notes: "",
    ...partial,
  };
}

export function makeRideRollConfig(
  partial: Partial<Omit<RideRollConfig, "id" | "created_at" | "updated_at">> = {},
): RideRollConfig {
  return {
    ...base(),
    vehicle_id: "",
    name: "",
    // Clone the baseline so edits never mutate the shared constant.
    inputs: { ...SDM26_BASELINE } as RideRollInputs,
    ...partial,
  };
}

export function makeSetup(
  vehicle_id: string,
  partial: Partial<Omit<Setup, "id" | "created_at" | "updated_at">> = {},
): Setup {
  return {
    ...base(),
    vehicle_id,
    version: 1,
    label: "",
    ready: false,
    dry: true,
    track_map_id: "",
    corners: { fl: emptyCorner(), fr: emptyCorner(), rl: emptyCorner(), rr: emptyCorner() },
    chassis: emptyChassis(),
    tires: emptyTires(),
    aero: emptyAero(),
    engine: emptyEngine(),
    drivetrain: emptyDrivetrain(),
    brakes: emptyBrakes(),
    ergo: emptyErgo(),
    notes: "",
    ...partial,
  };
}

/** Immutable versioning: clone an existing setup into the next version with a
 *  fresh id + timestamps. The caller persists the returned record. */
export function nextSetupVersion(existing: Setup): Setup {
  return {
    ...existing,
    ...base(),
    version: existing.version + 1,
  };
}

export function makeSetupComment(
  setup_id: string,
  driver: string,
  partial: Partial<Omit<SetupComment, "id" | "created_at" | "updated_at">> = {},
): SetupComment {
  return {
    ...base(),
    setup_id,
    driver,
    kpis: {
      control_entry: null, control_mid: null, control_exit: null,
      stability_entry: null, stability_mid: null, stability_exit: null,
      grip_overall: null,
    },
    balance: null,
    lap_time_s: null,
    comment: "",
    ...partial,
  };
}

export function makeSetupTrackNote(
  setup_id: string, driver: string, x: number, y: number,
): SetupTrackNote {
  return { ...base(), setup_id, driver, x, y, text: "" };
}

export function makeTrackMap(
  course_type: CourseType = "autocross",
  partial: Partial<Omit<TrackMap, "id" | "created_at" | "updated_at">> = {},
): TrackMap {
  return {
    ...base(),
    name: "",
    course_type,
    // FSAE autocross runs an open course; endurance is a closed circuit.
    closed: course_type === "endurance",
    track_width_m: 4.5,
    blocks: [],
    start_line: null,
    finish_line: null,
    racing_line: [],
    track_notes: [],
    satellite: null,
    notes: "",
    ...partial,
  };
}

export function makeBlock(
  type: TrackBlock["type"],
  x: number,
  y: number,
  partial: Partial<TrackBlock> = {},
): TrackBlock {
  return {
    id: newId(),
    type,
    name: "",
    x, y,
    rotation_deg: 0,
    width_m: 4.5,
    cone_count: 5,
    spacing_m: 9,
    ...partial,
  };
}

export function makeTestEvent(
  vehicle_id: string,
  partial: Partial<Omit<TestEvent, "id" | "created_at" | "updated_at">> = {},
): TestEvent {
  return {
    ...base(),
    vehicle_id,
    name: "",
    date: new Date().toISOString().slice(0, 10),
    location: "",
    condition: "dry",
    ambient_temp_c: null,
    track_temp_c: null,
    notes: "",
    ...partial,
  };
}

export function makeRun(
  event_id: string,
  setup_id: string,
  partial: Partial<Omit<Run, "id" | "created_at" | "updated_at">> = {},
): Run {
  return {
    ...base(),
    event_id,
    setup_id,
    driver: "",
    run_number: 1,
    run_type: "practice",
    objective: "",
    notes: "",
    ...partial,
  };
}

export function makeResults(
  run_id: string,
  partial: Partial<Omit<Results, "id" | "created_at" | "updated_at">> = {},
): Results {
  return {
    ...base(),
    run_id,
    lap_time_s: null,
    best_sector_s: null,
    top_speed_kph: null,
    extra: {},
    notes: "",
    ...partial,
  };
}

export function makeDriverFeedback(run_id: string, driver: string): DriverFeedback {
  return {
    ...base(),
    run_id,
    driver,
    ratings: { balance: 5, turn_in: 5, mid_corner: 5, traction: 5, braking: 5, confidence: 5 },
    freeform: "",
  };
}

export function makeSimRunLink(
  setup_id: string,
  run: Omit<SimRunLink, "id" | "created_at" | "updated_at" | "setup_id" | "note">,
  note = "",
): SimRunLink {
  return { ...base(), setup_id, ...run, note };
}
