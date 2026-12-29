/** Magic Formula variants supported in v1. Selected by FITTYP in a .tir:
 *  6 / 21 → mf52 (MF5.2 / PAC2002), 61 → mf61, 62 → mf62. */
export type MfVariant = "mf52" | "mf61" | "mf62";

export const VARIANT_LABEL: Record<MfVariant, string> = {
  mf52: "MF 5.2 / PAC2002",
  mf61: "MF 6.1",
  mf62: "MF 6.2",
};

export const VARIANT_FITTYP: Record<MfVariant, number> = { mf52: 6, mf61: 61, mf62: 62 };

export function variantFromFittyp(fittyp: number | undefined): MfVariant | null {
  if (fittyp === 6 || fittyp === 21 || fittyp === 52) return "mf52";
  if (fittyp === 61) return "mf61";
  if (fittyp === 62) return "mf62";
  return null;
}

/** A tire model: variant + numeric coefficients (SI units, ISO-W sign
 *  convention) + any non-numeric .tir entries kept verbatim for round-trip. */
export interface TireModel {
  name: string;
  variant: MfVariant;
  coeffs: Record<string, number>;
  strings: Record<string, string>;
  /** Original .tir section of entries the registry doesn't know (turn slip,
   *  structural, ...), so the writer can put them back where they came from. */
  sections?: Record<string, string>;
}

/** One operating point. SI units, ISO-W axes: alpha and gamma in rad,
 *  Fz positive (N), Vx in m/s, p in Pa. `p` and `Vx` fall back to the
 *  model's INFLPRES/NOMPRES and LONGVL when omitted. */
export interface MfInput {
  Fz: number;
  kappa: number;
  alpha: number;
  gamma: number;
  Vx?: number;
  p?: number;
}

export interface MfOutput {
  Fx: number;
  Fy: number;
  Mz: number;
  Mx: number;
  My: number;
  /** Pure-slip forces (before combined-slip weighting). */
  Fx0: number;
  Fy0: number;
  Mz0: number;
  /** Longitudinal slip stiffness dFx0/dκ at κ = −SHx (N). */
  Kxk: number;
  /** Cornering stiffness dFy0/dα at α = −SHy (N/rad). */
  Kya: number;
  /** Camber stiffness (N/rad), MF6.x only (0 for MF5.2). */
  Kyg: number;
  muX: number;
  muY: number;
  /** Pneumatic trail t and residual torque Mzr. */
  t: number;
  Mzr: number;
  /** Effective rolling radius (approximate, m). */
  Re: number;
}
