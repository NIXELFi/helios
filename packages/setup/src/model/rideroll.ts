// Ride · Roll · Pitch calculator — a faithful TypeScript port of the team's
// "SDM26 Ride Roll Calc.xlsx" workbook (INPUTS → WEIGHT + SPRINGS → RIDE ROLL
// PITCH → AERO). Pure functions, zero deps, so it stays self-contained inside
// @helios/setup. Every output below was validated against the spreadsheet's
// cached values to ≥4 decimals (e.g. front roll rate 6706.95 lb-in/deg,
// roll gradient w/ tire 0.5950 deg/g, front ride freq 4.6308 Hz).

import { arbAxle, type ArbAxleResult, type BladePos } from "./arb";

const G = 386.4; // gravitational accel, in/s² (imperial vehicle-dynamics units)
const DEG = Math.PI / 180; // small-angle deg→rad factor used by the roll rates
const TWO_PI = 2 * Math.PI;

export interface RideRollInputs {
  // Weight (lb) + balance
  carWeight: number;
  driverWeight: number;
  frontWeightDist: number; // 0–1
  totalUnsprung: number;
  frontUnsprung: number;
  // Springs (lb/in) + motion ratios
  tireStiffness: number;
  frontSpringRate: number;
  frontMotionRatio: number;
  rearSpringRate: number;
  rearMotionRatio: number;
  // Anti-roll bar blade settings (position 1–7 per blade; roll stiffness is
  // derived from the ARB stiffness maps — see model/arb.ts).
  frontArbLeft: BladePos;
  frontArbRight: BladePos;
  rearArbLeft: BladePos;
  rearArbRight: BladePos;
  // Drop-link engaged? Disconnecting an ARB negates its roll-stiffness
  // contribution entirely (that axle rolls on its springs alone).
  frontArbConnected: boolean;
  rearArbConnected: boolean;
  // Geometry (in)
  frontTrack: number;
  rearTrack: number;
  wheelbase: number;
  frontRollCenterH: number;
  rearRollCenterH: number;
  pitchCenterH: number;
  cgHeight: number;
  // Aero
  studySpeed: number; // mph
  coeffLift: number;
  frontalArea: number; // ft²
  airDensity: number; // lb/ft³
  frontDownforceDist: number; // 0–1
  // Roll-gradient target bands (deg/g) — see RollTargets / rollVerdict.
  rollTargetMin: number; // below this the car is "too stiff"
  rollTargetWindow: number; // top of the desired window with ARBs fitted
  rollTargetDisconnect: number; // hard ceiling before the car feels disconnected
  // Aero ground-clearance geometry (in). RefHeight = the device's reference
  // height used for the pitch/roll angle geometry; Clearance = static gap to
  // ground. X = longitudinal offset ahead of the front axle (wing) / behind the
  // rear axle (diffuser).
  frontWingClearance: number;
  frontWingX: number;
  frontWingWidth: number;
  frontWingRefHeight: number;
  diffuserClearance: number;
  diffuserX: number;
  diffuserWidth: number;
  diffuserRefHeight: number;
  // Undertray (flat floor). X = reference station aft of the front axle; squat
  // is interpolated between the axles by that station.
  undertrayClearance: number;
  undertrayX: number;
  undertrayWidth: number;
  undertrayRefHeight: number;
  // Clearance pass/fail friction ellipse: peak braking (−G), traction accel
  // (+G), and lateral (G); clearance is checked around the g-g boundary at
  // `passFailSpeed` against a ground buffer (in). Not a simultaneous max.
  passFailLateralG: number;
  passFailBrakingG: number; // negative (deceleration)
  passFailAccelG: number; // positive (traction)
  passFailSpeed: number; // mph
  aeroBuffer: number; // in
}

// Baseline = the SDM26 values straight off the INPUTS sheet.
export const SDM26_BASELINE: RideRollInputs = {
  carWeight: 450,
  driverWeight: 120,
  frontWeightDist: 0.485,
  totalUnsprung: 71,
  frontUnsprung: 33,
  tireStiffness: 520,
  frontSpringRate: 204,
  frontMotionRatio: 1.14,
  rearSpringRate: 228,
  rearMotionRatio: 1.05374077977,
  frontArbLeft: 4,
  frontArbRight: 4,
  rearArbLeft: 4,
  rearArbRight: 4,
  frontArbConnected: true,
  rearArbConnected: true,
  frontTrack: 47.5,
  rearTrack: 47.0,
  wheelbase: 60.125,
  frontRollCenterH: 0.733,
  rearRollCenterH: 0.989,
  pitchCenterH: 1.597,
  cgHeight: 11.2,
  studySpeed: 40,
  coeffLift: 3.66,
  frontalArea: 11.4,
  airDensity: 0.0797,
  frontDownforceDist: 0.52,
  // Defaults from the PASS-FAIL block of the RIDE ROLL PITCH sheet (I21/I23/I25).
  rollTargetMin: 0.484,
  rollTargetWindow: 0.497,
  rollTargetDisconnect: 0.551,
  frontWingClearance: 1.95,
  frontWingX: 35.75,
  frontWingWidth: 55.2,
  frontWingRefHeight: 1.7,
  diffuserClearance: 1.25,
  diffuserX: 9.275,
  diffuserWidth: 45,
  diffuserRefHeight: 1.25,
  undertrayClearance: 1.0,
  undertrayX: 10,
  undertrayWidth: 36,
  undertrayRefHeight: 1.0,
  passFailLateralG: 2.1,
  passFailBrakingG: -1.6,
  passFailAccelG: 1.1,
  passFailSpeed: 35,
  aeroBuffer: 0.5,
};

// Resolved roll-gradient target bands (deg/g).
export interface RollTargets {
  min: number; // below this the car is "too stiff"
  maxWithArbs: number; // top of the desired window with ARBs fitted
  maxDisconnect: number; // hard ceiling before the car feels disconnected
}

/** Pull the target bands out of the input set into a tidy struct. */
export function rollTargets(i: RideRollInputs): RollTargets {
  return {
    min: i.rollTargetMin,
    maxWithArbs: i.rollTargetWindow,
    maxDisconnect: i.rollTargetDisconnect,
  };
}

export interface RideRollResult {
  // Masses (lb)
  withDriver: number;
  rearWeightDist: number;
  frontWeight: number;
  rearWeight: number;
  totalSprung: number;
  frontSprung: number;
  rearSprung: number;
  rearUnsprung: number;
  frontCornerSprung: number;
  rearCornerSprung: number;
  // Rates (lb/in)
  frontWheelRate: number;
  rearWheelRate: number;
  frontEffSpringRate: number;
  rearEffSpringRate: number;
  // Ride frequencies (Hz)
  frontRideFreq: number;
  rearRideFreq: number;
  totalRideFreq: number; // heave: all 4 springs vs total sprung mass
  // Anti-roll bars (derived from blade settings via the ARB maps)
  frontArb: ArbAxleResult;
  rearArb: ArbAxleResult;
  frontArbRollRate: number; // lb·in/deg
  rearArbRollRate: number; // lb·in/deg
  // Roll (lb·in/deg)
  frontRollRate: number;
  rearRollRate: number;
  effFrontRollRate: number;
  effRearRollRate: number;
  rollStiffDist: number; // 0–1, front share (no tire)
  rollStiffDistTire: number; // 0–1, front share (with tire compliance)
  // Pitch (lb·in/deg)
  pitchRate: number;
  effPitchRate: number;
  // Geometry (in)
  cgX: number;
  cgToRollAxis: number;
  cgToPitchCenter: number;
  // Gradients (deg/g) — "Tire" variants include tire compliance in series
  rollGradient: number;
  rollGradientTire: number;
  frontRollGradient: number;
  rearRollGradient: number;
  frontRollGradientTire: number;
  rearRollGradientTire: number;
  pitchGradient: number;
  pitchGradientTire: number;
  // Aero (lb) at study speed
  downforce: number;
  frontDownforce: number;
  rearDownforce: number;
}

/** Aerodynamic downforce (lb) at a given speed (mph). */
export function downforceAt(i: RideRollInputs, mph: number): number {
  // 1.467 converts mph→ft/s; airDensity/32.2 converts lb/ft³→slug/ft³.
  return 0.5 * i.coeffLift * i.frontalArea * (i.airDensity / 32.2) * Math.pow(1.467 * mph, 2);
}

export function computeRideRoll(i: RideRollInputs): RideRollResult {
  const withDriver = i.carWeight + i.driverWeight;
  const rearWeightDist = 1 - i.frontWeightDist;
  const frontWeight = withDriver * i.frontWeightDist;
  const rearWeight = withDriver * rearWeightDist;

  const totalSprung = withDriver - i.totalUnsprung;
  const frontSprung = i.frontWeightDist * totalSprung;
  const rearSprung = totalSprung - frontSprung;
  const rearUnsprung = i.totalUnsprung - i.frontUnsprung;
  const frontCornerSprung = frontSprung / 2;
  const rearCornerSprung = rearSprung / 2;

  // Wheel rate = spring rate × motion ratio²; effective rate puts the tire in
  // series with the wheel rate (the spring you actually feel at the contact).
  const frontWheelRate = i.frontSpringRate * i.frontMotionRatio ** 2;
  const rearWheelRate = i.rearSpringRate * i.rearMotionRatio ** 2;
  const series = (k: number) => (i.tireStiffness * k) / (k + i.tireStiffness);
  const frontEffSpringRate = series(frontWheelRate);
  const rearEffSpringRate = series(rearWheelRate);

  // ARB roll-rate contributions, looked up from the blade settings via the
  // stiffness maps (torsion bar + blades in series → roll stiffness).
  const frontArb = arbAxle(i.frontArbLeft, i.frontArbRight, "front", i.frontTrack);
  const rearArb = arbAxle(i.rearArbLeft, i.rearArbRight, "rear", i.rearTrack);
  // A disconnected ARB contributes no roll stiffness — the axle rolls on its
  // springs alone (effRollRate with arb=0 reduces to spring+tire in series).
  const frontArbRollRate = i.frontArbConnected ? frontArb.rollRateLbInDeg : 0;
  const rearArbRollRate = i.rearArbConnected ? rearArb.rollRateLbInDeg : 0;

  const rideFreq = (k: number, cornerMass: number) =>
    (1 / TWO_PI) * Math.sqrt(k / (cornerMass / G));
  const frontRideFreq = rideFreq(frontWheelRate, frontCornerSprung);
  const rearRideFreq = rideFreq(rearWheelRate, rearCornerSprung);
  // Heave/total ride frequency: all four springs in parallel vs total sprung mass.
  const totalRideFreq = (1 / TWO_PI) * Math.sqrt((2 * frontWheelRate + 2 * rearWheelRate) / (totalSprung / G));

  // Roll rate = ARB contribution + spring contribution from track × wheel rate.
  const frontRollRate = frontArbRollRate + (DEG * (i.frontTrack ** 2 * frontWheelRate)) / 2;
  const rearRollRate = (DEG * (i.rearTrack ** 2 * rearWheelRate)) / 2 + rearArbRollRate;
  const rollStiffDist = frontRollRate / (frontRollRate + rearRollRate);

  // Effective roll rate including tire compliance (springs+ARB in series w/ tire).
  const effRollRate = (track: number, wheelRate: number, arb: number) => {
    const half = track ** 2 * 0.5;
    const num = DEG * i.tireStiffness * half * (arb + DEG * wheelRate * half);
    const den = DEG * (i.tireStiffness * half + wheelRate * half) + arb;
    return num / den;
  };
  const effFrontRollRate = effRollRate(i.frontTrack, frontWheelRate, frontArbRollRate);
  const effRearRollRate = effRollRate(i.rearTrack, rearWheelRate, rearArbRollRate);
  const rollStiffDistTire = effFrontRollRate / (effFrontRollRate + effRearRollRate);

  const pitchRate =
    (DEG * i.wheelbase ** 2 * (frontWheelRate * rearWheelRate)) / (frontWheelRate + rearWheelRate);
  const effPitchRate =
    (DEG * i.wheelbase ** 2 * (frontEffSpringRate * rearEffSpringRate)) /
    (frontEffSpringRate + rearEffSpringRate);

  // Geometry: roll-axis height under the CG (linear interp of front/rear roll
  // centers along the wheelbase), and the CG's lever arms about each axis.
  const cgX = i.wheelbase * i.frontWeightDist;
  const rollAxisAtCG =
    i.rearRollCenterH + ((i.frontRollCenterH - i.rearRollCenterH) * (i.wheelbase - cgX)) / i.wheelbase;
  const cgToRollAxis = i.cgHeight - rollAxisAtCG;
  const cgToPitchCenter = Math.abs(i.cgHeight - i.pitchCenterH);

  const rollGradient = (totalSprung * cgToRollAxis) / (frontRollRate + rearRollRate);
  const rollGradientTire = (totalSprung * cgToRollAxis) / (effFrontRollRate + effRearRollRate);
  const frontRollGradient = (frontSprung * (i.cgHeight - i.frontRollCenterH)) / frontRollRate;
  const rearRollGradient = (rearSprung * (i.cgHeight - i.rearRollCenterH)) / rearRollRate;
  const frontRollGradientTire = (frontSprung * (i.cgHeight - i.frontRollCenterH)) / effFrontRollRate;
  const rearRollGradientTire = (rearSprung * (i.cgHeight - i.rearRollCenterH)) / effRearRollRate;
  const pitchGradient = (totalSprung * cgToPitchCenter) / pitchRate;
  const pitchGradientTire = (totalSprung * cgToPitchCenter) / effPitchRate;

  const downforce = downforceAt(i, i.studySpeed);
  const frontDownforce = i.frontDownforceDist * downforce;
  const rearDownforce = (1 - i.frontDownforceDist) * downforce;

  return {
    withDriver, rearWeightDist, frontWeight, rearWeight, totalSprung, frontSprung,
    rearSprung, rearUnsprung, frontCornerSprung, rearCornerSprung,
    frontWheelRate, rearWheelRate, frontEffSpringRate, rearEffSpringRate,
    frontArb, rearArb, frontArbRollRate, rearArbRollRate,
    frontRideFreq, rearRideFreq, totalRideFreq, frontRollRate, rearRollRate, effFrontRollRate,
    effRearRollRate, rollStiffDist, rollStiffDistTire, pitchRate, effPitchRate, cgX, cgToRollAxis,
    cgToPitchCenter, rollGradient, rollGradientTire, frontRollGradient,
    rearRollGradient, frontRollGradientTire, rearRollGradientTire, pitchGradient,
    pitchGradientTire, downforce, frontDownforce, rearDownforce,
  };
}

export type RollVerdict = "stiff" | "window" | "soft" | "over";

/** Classify a roll gradient (deg/g) against the target bands. */
export function rollVerdict(gradient: number, t: RollTargets): {
  key: RollVerdict;
  label: string;
  tone: "amber" | "gold" | "red";
} {
  if (gradient < t.min) return { key: "stiff", label: "Below window — stiff", tone: "amber" };
  if (gradient <= t.maxWithArbs) return { key: "window", label: "In target window", tone: "gold" };
  if (gradient <= t.maxDisconnect) return { key: "soft", label: "Soft — within limit", tone: "amber" };
  return { key: "over", label: "Over disconnect limit", tone: "red" };
}
