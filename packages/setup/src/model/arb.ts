// Anti-roll-bar stiffness model — ported from the team's ARB calculator workbook
// ("Anti-Roll Bar Stiffness Calcula" + "ARB Stiffness Adjustment Maps" sheets).
//
// Chain (all verified against the workbook):
//   torsion-bar geometry → polar J → torsional stiffness → linear stiffness @ DL
//   blade(L) + torsion bar + blade(R) in series → combined linear stiffness
//   combined linear → ARB roll stiffness (Nm/deg) referenced to the chassis
//
// Each blade is adjustable to one of 7 positions (0°–90°). The map cells match
// exactly (combined-linear) / to ≤0.05 Nm/deg (roll stiffness). The
// RSD block, torsion-bar study, and ANSYS/FEA pages are NOT ported — only the
// stiffness calculations + maps, which feed the ride/roll calculator.

export type Axle = "front" | "rear";
export type BladePos = 1 | 2 | 3 | 4 | 5 | 6 | 7;

const IN_TO_MM = 25.4;
const TAN_DEG = Math.tan(Math.PI / 180); // matches the sheet's tan(pi()/180)
// 1 lbf·in = 0.112985 N·m → invert to convert roll stiffness Nm/deg → lb·in/deg.
const LBIN_PER_NM = 1 / 0.112985;

// Blade linear stiffness (N/mm) at each adjustment position — the ARB blade FEA
// (ANSYS) result used by the maps. Fixed design constants, position 1 (0°)…7 (90°).
export const BLADE_ANGLES = [0, 15, 30, 45, 60, 75, 90] as const;
export const BLADE_STIFFNESS_NMM = [
  166.809, 177.0475, 197.1457, 240.3895, 335.3525, 604.6648, 1442.9672,
] as const;

export const BLADE_OPTIONS: { value: BladePos; label: string }[] = BLADE_ANGLES.map(
  (a, i) => ({ value: (i + 1) as BladePos, label: `${i + 1} · ${a}°` }),
);

// Torsion-bar geometry (the bar each pair of blades twists). Shear modulus
// G = 80 GPa (4130 chromoly). Defaults are the SDM26 bars from the calc sheet.
export interface TorsionBarGeom {
  outerDiaIn: number;
  wallIn: number;
  lengthIn: number;
  momentArmIn: number;
  shearModulusMPa: number;
  motionRatio: number; // ARB motion ratio (drop-link travel / wheel travel)
}

export const TORSION_BAR: Record<Axle, TorsionBarGeom> = {
  front: { outerDiaIn: 0.5, wallIn: 0.035, lengthIn: 18.725, momentArmIn: 2.4562, shearModulusMPa: 80000, motionRatio: 2.11 },
  rear: { outerDiaIn: 0.75, wallIn: 0.049, lengthIn: 20.345, momentArmIn: 2.4562, shearModulusMPa: 80000, motionRatio: 2.98 },
};

const bladeK = (pos: BladePos) => BLADE_STIFFNESS_NMM[pos - 1]!;

/** Polar moment of inertia (mm⁴) of the hollow torsion bar. */
export function torsionBarPolarJ(g: TorsionBarGeom): number {
  const od = g.outerDiaIn * IN_TO_MM;
  const id = (g.outerDiaIn - 2 * g.wallIn) * IN_TO_MM;
  return (Math.PI / 32) * (od ** 4 - id ** 4);
}

/** Torsion-bar torsional stiffness (N·m/rad). */
export function torsionBarTorsionalNmRad(g: TorsionBarGeom): number {
  const len = g.lengthIn * IN_TO_MM;
  // G[N/mm²]·J[mm⁴]/L[mm] = N·mm/rad → /1000 → N·m/rad.
  return (g.shearModulusMPa * torsionBarPolarJ(g)) / len / 1000;
}

/** Torsion-bar linear stiffness at the drop link (N/mm). */
export function torsionBarLinearNmm(g: TorsionBarGeom): number {
  const arm = g.momentArmIn * IN_TO_MM;
  // (N·m/rad · 1000 → N·mm/rad) / arm[mm]² → N/mm.
  return (torsionBarTorsionalNmRad(g) * 1000) / (arm * arm);
}

/** Combined ARB linear stiffness (N/mm): blade(L) + torsion bar + blade(R) in series. */
export function arbCombinedLinearNmm(left: BladePos, right: BladePos, axle: Axle): number {
  const tb = torsionBarLinearNmm(TORSION_BAR[axle]);
  return 1 / (1 / bladeK(left) + 1 / tb + 1 / bladeK(right));
}

/**
 * ARB-only roll stiffness (Nm/deg) referenced to the chassis:
 *   k_linear[N/mm] · 1000 · track[m]² · tan(1°) / MR².
 * Matches the "Individual Roll Stiffness" map; the chassis spring term is added
 * separately by the ride/roll calc, so this is the ARB contribution alone.
 */
export function arbRollStiffnessNmDeg(
  left: BladePos,
  right: BladePos,
  axle: Axle,
  trackIn: number,
): number {
  const kLin = arbCombinedLinearNmm(left, right, axle);
  const trackM = (trackIn * IN_TO_MM) / 1000;
  const mr = TORSION_BAR[axle].motionRatio;
  return (kLin * 1000 * trackM * trackM * TAN_DEG) / (mr * mr);
}

/** Same, converted to lb·in/deg for the ride/roll roll-rate term. */
export function arbRollRateLbInDeg(
  left: BladePos,
  right: BladePos,
  axle: Axle,
  trackIn: number,
): number {
  return arbRollStiffnessNmDeg(left, right, axle, trackIn) * LBIN_PER_NM;
}

// Everything an axle's ARB produces, for display + downstream use.
export interface ArbAxleResult {
  torsionBarLinearNmm: number;
  torsionBarTorsionalNmRad: number;
  combinedLinearNmm: number;
  rollStiffnessNmDeg: number;
  rollRateLbInDeg: number;
}

export function arbAxle(left: BladePos, right: BladePos, axle: Axle, trackIn: number): ArbAxleResult {
  return {
    torsionBarLinearNmm: torsionBarLinearNmm(TORSION_BAR[axle]),
    torsionBarTorsionalNmRad: torsionBarTorsionalNmRad(TORSION_BAR[axle]),
    combinedLinearNmm: arbCombinedLinearNmm(left, right, axle),
    rollStiffnessNmDeg: arbRollStiffnessNmDeg(left, right, axle, trackIn),
    rollRateLbInDeg: arbRollRateLbInDeg(left, right, axle, trackIn),
  };
}
