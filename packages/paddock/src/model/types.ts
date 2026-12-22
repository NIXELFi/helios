// Records are snake_case and flat, like @helios/setup's, so each table can move
// to a Supabase table later without reshaping.

export type Corner = "fl" | "fr" | "rl" | "rr";
export const CORNERS: Corner[] = ["fl", "fr", "rl", "rr"];
/** Tire id on each corner; "" when nothing is recorded. */
export type Fitment = Record<Corner, string>;
export const noTires = (): Fitment => ({ fl: "", fr: "", rl: "", rr: "" });

interface Base {
  id: string; created_at: string;
  /** Set by every change. Missing until the first one. */
  updated_at?: string;
}

export type SpeedSource = "gps" | "wheelFl" | "wheelFr" | "wheelRl" | "wheelRr" | "gearbox";
/** dead: reads nothing. wrong: does not move with the car. frozen: holds an old value. unknown: too little driving to tell. */
export type SourceHealth = "good" | "noisy" | "dead" | "wrong" | "frozen" | "unknown";
export interface SourceReport {
  source: SpeedSource;
  health: SourceHealth;
  /** Share of the moving time it was believed, 0-1. */
  used: number;
  distanceM: number;
  /** Metres per turn for a wheel, km/h per logged unit for the gearbox. */
  scale: number | null;
  calibrated: boolean;
  lockups: number;
}

/** How many times a run loaded the car, by peak: index 12 is 1.2 to 1.3 g. */
export type LoadCase = "braking" | "brakeTurn" | "turnLeft" | "turnRight" | "power" | "powerTurn";
export interface Loads extends Record<LoadCase, number[]> {
  /** Metres driven at each 0.1 g sideways. */
  acrossM: number[];
  /** Cycles of left minus right damper travel, by 1 mm of range. Null when a damper there did not work. */
  rollFront: number[] | null;
  rollRear: number[] | null;
  /** That difference per g sideways, front and rear, mm. A connected roll bar makes it smaller. */
  rollPerG?: [number | null, number | null];
}

/** What the Rust reader measured. Field names are its JSON (helios-logscan). */
export interface RunMetrics {
  samples: number;
  durationS: number;
  engineS: number;
  movingS: number;
  distanceM: number;
  /** About how far off `distanceM` could be. This and the rest down to
   *  `slideS` are missing on runs read before the speed was corrected. */
  uncertaintyM?: number;
  sources?: SourceReport[];
  /** Distance no sensor covered, carried by the accelerometer. */
  bridgedM?: number;
  lockups?: number;
  lockupS?: number;
  wheelspinS?: number;
  slideS?: number;
  pushedM: number;
  /** Share of the run with a GPS fix, 0-1. */
  gpsShare: number;
  odometerM: number | null;
  maxSpeedKmh: number;
  maxRpm: number;
  maxCoolantC: number | null;
  maxOilTempC: number | null;
  minOilPressKpa: number | null;
  /** Time above 4000 rpm, and how much of it oil pressure was under 100 kPa. */
  loadedS?: number;
  lowOilS?: number | null;
  minBatteryV: number | null;
  /** Missing on runs read before loads were counted; null when the log cannot say. */
  loads?: Loads | null;
  /** Missing on runs read before the corners were looked at. */
  corners?: Corners | null;
}

/** Damper movement in mm, pushed in positive: per g to the left, per g forward, and at 20 m/s. */
export interface Pot { lat: number; long: number; aero: number; fits: number }
/** What each corner did, without knowing the setup. */
export interface Corners {
  /** Tenths of g left, tenths of g forward, seconds spent there, mean speed squared (m²/s²). */
  time: [number, number, number, number][];
  /** FL, FR, RL, RR. Null when a damper did not work. */
  pots: [Pot, Pot, Pot, Pot] | null;
  /** The front pair is wired the wrong way round; `pots` has it put right. */
  frontSwapped: boolean;
  /** Body roll per g by the roll gyro, degrees. */
  gyro: { perG: number; fits: number } | null;
  /** Seconds the slopes rest on. */
  fitS: number;
}

/** The driving itself, packed: see history.ts. Kept apart from the run, because it is big and only counting cycles needs it. */
export interface RunHistory { n: number; starts: number[]; imuHz: number; dampers: boolean[]; data: string }
export interface HistoryRow extends RunHistory { /** The run's id. */ id: string }

/** Where the car went: decimetres east and north of lat/lon, then km/h. A speed of -1 starts a new stroke. */
export interface GpsPath { lat: number; lon: number; points: [number, number, number][] }

export type Condition = "dry" | "damp" | "wet";
/** The style of driving, which decides what a kilometre costs a part. */
export type Running = "endurance" | "autocross" | "skidpad" | "acceleration" | "straights" | "mixed";
export const RUNNING_LABEL: Record<Running, string> = {
  endurance: "Endurance", autocross: "Autocross", skidpad: "Skidpad", acceleration: "Acceleration", straights: "Straights", mixed: "Mixed",
};

/** One test day. */
export interface Session extends Base {
  car: string;
  name: string;
  /** YYYY-MM-DD */
  date: string;
  location: string;
  condition: Condition;
  /** Where the logs were read from; "" for a day entered by hand. */
  folder: string;
  ambient_c: number | null;
  track_c: number | null;
  humidity_pct: number | null;
  wind_kmh: number | null;
  fuel_used_l: number | null;
  setup_id: string;
  tires: Fitment;
  notes: string;
  /** Missing on days saved before it was asked; the same as mixed. */
  running?: Running;
  /** Run at a competition, not a test. */
  competition?: boolean;
}

/** One log file, or one hand-entered distance (`metrics` null). */
export interface Run extends Base {
  session_id: string;
  name: string;
  path: string;
  /** Same samples, same value. How copies of a run are recognised. */
  fingerprint: string;
  driver: string;
  /** Left out of every total by the user. */
  excluded: boolean;
  /** Typed distance; wins over the measured one. */
  distance_override_m: number | null;
  /** Set when the tires were changed during the day. */
  tires: Fitment | null;
  metrics: RunMetrics | null;
  gps_path?: GpsPath | null;
}

export type TireStatus = "active" | "spare" | "retired";
export type TireKind = "SLK" | "WET";
export const GRADES = ["AAA", "A", "B", "C", "D", "F"] as const;
export type Grade = (typeof GRADES)[number];
/** The team's own meanings, from the tire sheet. */
export const GRADE_MEANS: Record<Grade, string> = {
  AAA: "New, just bought", A: "Unused, but had for a while", B: "Good tread, a couple of heat cycles", C: "Medium tread, healthy wear",
  D: "New driver training at best", F: "Never race it",
};

export interface Tire extends Base {
  /** The one name nothing else has: 26-R20-SLK-019. The grade changes, so it is not part of it. */
  serial: string;
  set_name: string;
  /** "" while the set has not been given corners. */
  corner: Corner | "";
  compound: string;
  kind: TireKind;
  grade: Grade | "";
  /** Off the sidewall. Several tires can share one. */
  date_code: string;
  size: string;
  weight_kg: number | null;
  circumference_mm: number | null;
  mounted: boolean;
  /** Tread depth when new, and the depth at which it is replaced. */
  new_depth_mm: number | null;
  min_depth_mm: number | null;
  /** Distance already on it before it was entered here. */
  prior_km: number;
  status: TireStatus;
  notes: string;
}

export interface TireMeasurement extends Base {
  tire_id: string;
  date: string;
  /** Taken before that day's running instead of after it. */
  before_running: boolean;
  inner_mm: number | null;
  middle_mm: number | null;
  outer_mm: number | null;
  hardness_a: number | null;
  notes: string;
}

export interface Part extends Base {
  car: string;
  name: string;
  serial: string;
  system: string;
  installed_on: string;
  /** "" while it is on the car. Runs on the removal day still count. */
  removed_on: string;
  prior_km: number;
  prior_hours: number;
  life_km: number | null;
  life_hours: number | null;
  notes: string;
  // Everything below is missing on parts saved before fatigue was tracked.
  side?: Side | "";
  /** The roll bar it belongs to. Its days follow the setup sheets. */
  bar?: Bar | "";
  /** Blade setting, 1 to 7, for days whose setup sheet does not say. */
  blade?: number | null;
  /** What wears it out. */
  loaded_by?: PartLoad[];
  /** Days switched on or off by hand, by test day id. Wins over the setup sheet. */
  days?: Record<string, boolean>;
  /** Distance typed in for everything up to and including `typed_to`, instead of what the test days add up to. */
  typed_km?: number | null;
  typed_to?: string;
  fatigue?: Fatigue | null;
}
export type Side = "left" | "right";
export type Bar = "front" | "rear";
export type PartLoad = "braking" | "turning" | "power" | "roll" | "wheel";

/** One place on a part whose stress is known. */
export interface FatiguePoint {
  name: string;
  /** Stress with the car standing, MPa. */
  still_mpa?: number;
  /** Stress in MPa at a known g. */
  cases?: { load: "braking" | "brakeTurn" | "turn" | "power" | "powerTurn" | "wheel"; g: number; mpa: number }[];
  /** Stress per mm of left minus right damper travel, for each blade setting, or one number for all. */
  roll_mpa_per_mm?: number[];
  /** Stress per newton in the drop link, for each setting of this blade, or one number for all. Used on days whose setup sheet gives both blades. */
  link_mpa_per_n?: number[];
}
export interface Fatigue {
  points: FatiguePoint[];
  /** The material: cycles, and the fully reversed stress in MPa that fails it there. */
  curve: [number, number][];
  /** Where the numbers came from. */
  source: string;
}

export type Severity = "minor" | "major" | "stopped";
export const SEVERITY_LABEL: Record<Severity, string> = {
  minor: "Minor", major: "Major", stopped: "Stopped running",
};

export interface Issue extends Base {
  car: string;
  date: string;
  session_id: string;
  part_id: string;
  system: string;
  title: string;
  severity: Severity;
  description: string;
  cause: string;
  fix: string;
  /** "" while open. */
  fixed_on: string;
  downtime_min: number | null;
}

export const SYSTEMS = [
  "Engine", "Cooling", "Fuel", "Drivetrain", "Suspension", "Steering", "Brakes",
  "Wheels & Tires", "Aero", "Chassis", "Electrical", "Data", "Other",
] as const;

/** A load-cycle analysis someone set up: which load, on which days, and what it does to the material. */
export interface Analysis extends Base {
  name: string;
  /** What is counted: see signals.ts. */
  signal: string;
  /** "" for every day, "r:endurance" for a kind of running, "s:<setup>", or "d:<test day>". */
  days: string;
  /** Moves smaller than this are ignored, in the signal's own unit. Null uses the usual one. */
  gate: number | null;
  /** Stress in MPa for each unit of the signal, and at zero. Not used when the signal is a part's own stress. */
  mpa: number | null;
  still_mpa: number | null;
  curve: [number, number][];
  /** On top of the stress result: a notch, a weld, a safety margin. */
  times: number;
  mean: "none" | "goodman" | "swt";
  uts_mpa: number | null;
  notes: string;
}

export interface Data {
  sessions: Session[];
  runs: Run[];
  tires: Tire[];
  measurements: TireMeasurement[];
  parts: Part[];
  issues: Issue[];
}
