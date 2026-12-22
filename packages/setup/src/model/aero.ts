// Aero ground-clearance pass/fail over the FRICTION ELLIPSE (g-g diagram).
// Rather than a simultaneous braking+lateral max (off the friction circle), we
// ride the achievable boundary: longitudinal ranges from peak braking (−G) to
// peak traction (+G), lateral to ±G, blended around the ellipse. Clearance is
// evaluated at every boundary direction and the worst is checked vs the buffer.
//
// Per-corner clearance = static + pitch dive + dropping-roll side + downforce
// squat — the RIDE ROLL PITCH "PASS-FAIL" geometry, parameterized by (longG,
// latG, speed). Verified vs the workbook at 0 G / 35 mph: front wing 1.748",
// diffuser 1.058" (cells L6 / L24).

import { downforceAt, type RideRollInputs, type RideRollResult } from "./rideroll";

const atanDeg = (x: number) => (Math.atan(x) * 180) / Math.PI;
const tanDeg = (deg: number) => Math.tan((deg * Math.PI) / 180);

// A single aero device's geometry + which gradients/spring it responds to.
interface Device {
  name: string;
  clearance: number;
  refHeight: number;
  width: number;
  leverH: number; // horizontal distance CG → device (>0)
  pitchSign: 1 | -1; // ahead of CG −1 (dives on braking), behind +1 (rises)
  rollGradient: number; // deg/g (with tire)
  down: (df: number) => number; // ride drop from downforce at a given total DF
}

function devicesFor(i: RideRollInputs, r: RideRollResult): Device[] {
  // Per-axle ride drop from downforce (negative = squat).
  const frontDrop = (df: number) => (i.frontDownforceDist * df) / (2 * r.frontEffSpringRate);
  const rearDrop = (df: number) => ((1 - i.frontDownforceDist) * df) / (2 * r.rearEffSpringRate);
  // Undertray pitch lever about the CG; sign from which side of the CG it sits.
  const utLever = Math.max(2, Math.abs(r.cgX - i.undertrayX));
  const utAhead = i.undertrayX < r.cgX;
  const f = Math.max(0, Math.min(1, i.undertrayX / i.wheelbase)); // station along wheelbase
  return [
    {
      name: "Front wing",
      clearance: i.frontWingClearance, refHeight: i.frontWingRefHeight, width: i.frontWingWidth,
      leverH: r.cgX + i.frontWingX, pitchSign: -1,
      rollGradient: r.frontRollGradientTire,
      down: (df) => -frontDrop(df),
    },
    {
      name: "Diffuser",
      clearance: i.diffuserClearance, refHeight: i.diffuserRefHeight, width: i.diffuserWidth,
      leverH: i.wheelbase - r.cgX + i.diffuserX, pitchSign: 1,
      rollGradient: r.rearRollGradientTire,
      down: (df) => -rearDrop(df),
    },
    {
      name: "Undertray",
      clearance: i.undertrayClearance, refHeight: i.undertrayRefHeight, width: i.undertrayWidth,
      leverH: utLever, pitchSign: utAhead ? -1 : 1,
      rollGradient: r.rollGradientTire, // overall chassis roll
      // squat interpolated between front/rear ride drop by station along wheelbase
      down: (df) => -((1 - f) * frontDrop(df) + f * rearDrop(df)),
    },
  ];
}

interface DeviceClearance { left: number; right: number; min: number; pitch: number; roll: number; down: number }

// Clearance of one device at a single g-g point (longG: + accel / − braking).
function clearanceAt(
  dev: Device, cgH: number, pitchGrad: number, longG: number, latG: number, df: number,
): DeviceClearance {
  const init = atanDeg(Math.abs(cgH - dev.refHeight) / dev.leverH);
  const pitchAngle = longG * pitchGrad;
  const pitch = -dev.refHeight + (cgH - dev.leverH * tanDeg(init + dev.pitchSign * pitchAngle));

  const rollInit = atanDeg(dev.width / 2 / (cgH - dev.refHeight));
  const rollDelta = dev.refHeight - (cgH - dev.width / (2 * tanDeg(rollInit - dev.rollGradient * latG)));

  const down = dev.down(df);

  const base = dev.clearance + pitch + down;
  return {
    left: base - rollDelta,
    right: base + rollDelta,
    min: base - Math.abs(rollDelta),
    pitch,
    roll: -Math.abs(rollDelta),
    down,
  };
}

export interface GGPoint { phi: number; ax: number; ay: number; clr: number[] } // clr[i] ↔ components[i]
export interface AeroComponent {
  name: string;
  minClearance: number; // worst over the ellipse
  worstAx: number; worstAy: number; // g-g point where it's worst
  staticClr: number; pitch: number; roll: number; down: number; // deltas at the worst point
  pass: boolean;
}
export interface AeroClearance {
  components: AeroComponent[];
  minClearance: number;
  critical: string;
  buffer: number;
  pass: boolean;
  points: GGPoint[]; // for the polar chart
  limits: { braking: number; accel: number; lateral: number };
}

interface GGLimits { braking: number; accel: number; lateral: number }
const limitsOf = (i: RideRollInputs): GGLimits => ({
  braking: Math.abs(i.passFailBrakingG),
  accel: i.passFailAccelG,
  lateral: i.passFailLateralG,
});

// A point on the friction ellipse at direction phi. cos≥0 → traction half
// (axMax = accel), cos<0 → braking half (axMax = braking). Asymmetric "egg".
function ggBoundary(L: GGLimits, phi: number): { ax: number; ay: number } {
  const c = Math.cos(phi);
  return { ax: (c >= 0 ? L.accel : L.braking) * c, ay: L.lateral * Math.sin(phi) };
}

/**
 * Sweep the friction ellipse and report each device's worst clearance + the
 * full g-g curve for plotting. `speedOverride` lets the UI slider drive speed.
 */
export function computeAeroClearance(
  i: RideRollInputs, r: RideRollResult, speedOverride?: number, steps = 72,
): AeroClearance {
  const L = limitsOf(i);
  const speed = speedOverride ?? i.passFailSpeed;
  const df = downforceAt(i, speed);
  const devs = devicesFor(i, r);

  const points: GGPoint[] = [];
  // Track worst (min) clearance + the g-g point per device.
  const worst = devs.map(() => ({ min: Infinity, ax: 0, ay: 0 }));

  for (let k = 0; k <= steps; k++) {
    const phi = (2 * Math.PI * k) / steps;
    const { ax, ay } = ggBoundary(L, phi);
    const clrs = devs.map((d) => clearanceAt(d, i.cgHeight, r.pitchGradientTire, ax, ay, df).min);
    points.push({ phi, ax, ay, clr: clrs });
    clrs.forEach((c, idx) => {
      if (c < worst[idx]!.min) worst[idx] = { min: c, ax, ay };
    });
  }

  const components: AeroComponent[] = devs.map((d, idx) => {
    const w = worst[idx]!;
    const c = clearanceAt(d, i.cgHeight, r.pitchGradientTire, w.ax, w.ay, df);
    return {
      name: d.name,
      minClearance: w.min,
      worstAx: w.ax, worstAy: w.ay,
      staticClr: d.clearance, pitch: c.pitch, roll: c.roll, down: c.down,
      pass: w.min >= i.aeroBuffer,
    };
  });

  const minClearance = Math.min(...components.map((c) => c.minClearance));
  const critical = components.reduce((a, b) => (b.minClearance < a.minClearance ? b : a)).name;
  return { components, minClearance, critical, buffer: i.aeroBuffer, pass: minClearance >= i.aeroBuffer, points, limits: L };
}

/** Per-device clearance at a single specified loadcase (long-G, lat-G, speed). */
export function aeroAt(
  i: RideRollInputs, r: RideRollResult, longG: number, latG: number, speed: number,
): { name: string; min: number }[] {
  const df = downforceAt(i, speed);
  return devicesFor(i, r).map((d) => ({
    name: d.name,
    min: clearanceAt(d, i.cgHeight, r.pitchGradientTire, longG, latG, df).min,
  }));
}

/**
 * Lightweight scalar: the minimum aero clearance over the friction ellipse for a
 * given config/result (used as a Studies metric — fewer steps to bound cost).
 */
export function minClearanceOverGG(
  i: RideRollInputs, r: RideRollResult, speed: number, steps = 16,
): number {
  const L = limitsOf(i);
  const df = downforceAt(i, speed);
  const devs = devicesFor(i, r);
  let min = Infinity;
  for (let k = 0; k < steps; k++) {
    const phi = (2 * Math.PI * k) / steps;
    const { ax, ay } = ggBoundary(L, phi);
    for (const d of devs) {
      const c = clearanceAt(d, i.cgHeight, r.pitchGradientTire, ax, ay, df).min;
      if (c < min) min = c;
    }
  }
  return min;
}
