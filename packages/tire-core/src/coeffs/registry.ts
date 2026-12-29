// Coefficient registry: one entry per .tir parameter the tool understands.
//
// This table drives four things at once: the Learn view (what a coefficient
// does, its typical range), the default fit bounds, the "looks implausible"
// warnings after a fit, and the comments the .tir writer emits.
//
// Typical ranges are generic GUIDANCE for FSAE-size tires (10"–13" rims,
// 500–2500 N corner loads) in the ISO-W sign convention MF uses. They are
// textbook/engineering-judgement bands, not derived from any team's data.
// `hard` limits are physical/numerical limits the model needs (e.g. C > 0).
// `absTypical` means the typical band applies to |value| (sign depends on the
// fit's convention, e.g. PDY1 and PKY1).

import type { MfVariant } from "../model/types";

export type CoeffGroup =
  | "model"
  | "dimension"
  | "operating"
  | "vertical"
  | "limits"
  | "scaling"
  | "Fx0"
  | "Fy0"
  | "Mz0"
  | "Fxc"
  | "Fyc"
  | "Mzc"
  | "Mx"
  | "My";

export type VariantSet = "all" | "6x" | "52";

export interface CoeffInfo {
  name: string;
  section: string;
  group: CoeffGroup;
  variants: VariantSet;
  def: number;
  unit: string;
  desc: string;
  typical?: [number, number];
  hard?: [number, number];
  absTypical?: boolean;
}

type Row = [
  name: string,
  section: string,
  group: CoeffGroup,
  variants: VariantSet,
  def: number,
  unit: string,
  desc: string,
  typical?: [number, number] | null,
  hard?: [number, number] | null,
  absTypical?: boolean,
];

const INF = Number.POSITIVE_INFINITY;

// prettier-ignore
const ROWS: Row[] = [
  // ── dimensions / operating conditions ──────────────────────────────────
  ["UNLOADED_RADIUS", "DIMENSION", "dimension", "all", 0.26, "m", "Free (unloaded) tire radius R0. Scales moments (Mz trail, Mx, My) and the effective rolling radius.", [0.18, 0.35], [0.05, 2]],
  ["WIDTH", "DIMENSION", "dimension", "all", 0.19, "m", "Nominal section width. Informational for the steady-state model.", [0.12, 0.3], [0, 2]],
  ["RIM_RADIUS", "DIMENSION", "dimension", "all", 0.165, "m", "Rim radius. Informational for the steady-state model.", [0.12, 0.2], [0, 2]],
  ["ASPECT_RATIO", "DIMENSION", "dimension", "all", 0.4, "-", "Sidewall height / width. Informational.", [0.2, 0.7], [0, 2]],
  ["INFLPRES", "OPERATING_CONDITIONS", "operating", "6x", 83000, "Pa", "Inflation pressure the model is evaluated at by default (MF6.x).", [55000, 140000], [10000, 500000]],
  ["NOMPRES", "OPERATING_CONDITIONS", "operating", "6x", 83000, "Pa", "Nominal pressure p0. Pressure effects are expressed through dpi = (p − p0)/p0, so PPX/PPY/PPZ terms are zero-effect at this pressure. Usually the most-tested pressure.", [55000, 140000], [10000, 500000]],
  ["FNOMIN", "VERTICAL", "vertical", "all", 1100, "N", "Nominal load Fz0. All load dependence is written in dfz = (Fz − Fz0')/Fz0', so PDY1/PKX1 etc. describe the tire AT this load. Pick a load in the middle of the tested range (or the car's static corner load).", [400, 2500], [1, 50000]],
  ["VERTICAL_STIFFNESS", "VERTICAL", "vertical", "all", 120000, "N/m", "Vertical stiffness Cz: load per unit deflection. Used for loaded and effective rolling radius.", [50000, 300000], [1000, 5e6]],
  ["VERTICAL_DAMPING", "VERTICAL", "vertical", "all", 50, "N·s/m", "Vertical damping. Not used by the steady-state model.", null, [0, INF]],
  ["BREFF", "VERTICAL", "vertical", "all", 8.4, "-", "Effective rolling radius: low-load stiffness factor.", [0, 20], null],
  ["DREFF", "VERTICAL", "vertical", "all", 0.27, "-", "Effective rolling radius: peak value.", [0, 1], null],
  ["FREFF", "VERTICAL", "vertical", "all", 0.07, "-", "Effective rolling radius: high-load stiffness factor.", [0, 1], null],
  ["Q_RE0", "VERTICAL", "vertical", "6x", 1, "-", "Ratio of free radius to nominal radius (MF6.x).", [0.9, 1.1], [0.5, 1.5]],
  ["Q_V1", "VERTICAL", "vertical", "6x", 0, "-", "Tire radius growth with speed (MF6.x).", [0, 0.01], null],
  ["PFZ1", "VERTICAL", "vertical", "6x", 0, "-", "Pressure effect on vertical stiffness (MF6.x).", [-1, 2], null],
  ["LONGVL", "MODEL", "operating", "all", 11.1, "m/s", "Reference velocity V0 (the test speed). Used by rolling resistance and speed-dependent friction.", [5, 30], [0.1, 200]],

  // ── validity ranges (filled automatically from the data) ───────────────
  ["FZMIN", "VERTICAL_FORCE_RANGE", "limits", "all", 100, "N", "Lowest load the fit is valid for.", null, [0, INF]],
  ["FZMAX", "VERTICAL_FORCE_RANGE", "limits", "all", 3000, "N", "Highest load the fit is valid for.", null, [0, INF]],
  ["KPUMIN", "LONG_SLIP_RANGE", "limits", "all", -0.25, "-", "Lowest slip ratio the fit is valid for.", null, null],
  ["KPUMAX", "LONG_SLIP_RANGE", "limits", "all", 0.25, "-", "Highest slip ratio the fit is valid for.", null, null],
  ["ALPMIN", "SLIP_ANGLE_RANGE", "limits", "all", -0.21, "rad", "Lowest slip angle the fit is valid for.", null, null],
  ["ALPMAX", "SLIP_ANGLE_RANGE", "limits", "all", 0.21, "rad", "Highest slip angle the fit is valid for.", null, null],
  ["CAMMIN", "INCLINATION_ANGLE_RANGE", "limits", "all", -0.07, "rad", "Lowest inclination angle the fit is valid for.", null, null],
  ["CAMMAX", "INCLINATION_ANGLE_RANGE", "limits", "all", 0.07, "rad", "Highest inclination angle the fit is valid for.", null, null],
  ["PRESMIN", "INFLATION_PRESSURE_RANGE", "limits", "6x", 55000, "Pa", "Lowest pressure the fit is valid for (MF6.x).", null, [0, INF]],
  ["PRESMAX", "INFLATION_PRESSURE_RANGE", "limits", "6x", 100000, "Pa", "Highest pressure the fit is valid for (MF6.x).", null, [0, INF]],

  // ── scaling factors (λ) ─────────────────────────────────────────────────
  ["LFZO", "SCALING_COEFFICIENTS", "scaling", "all", 1, "-", "Scale on nominal load: Fz0' = FNOMIN·LFZO.", [0.5, 1.5], [0.01, 100]],
  ["LCX", "SCALING_COEFFICIENTS", "scaling", "all", 1, "-", "Scale on Fx shape factor Cx.", [0.5, 1.5], null],
  ["LMUX", "SCALING_COEFFICIENTS", "scaling", "all", 1, "-", "Scale on peak longitudinal friction. The usual knob for TTC belt → track surface correction (0.6–0.75 typical).", [0.5, 1.5], [0, 10]],
  ["LEX", "SCALING_COEFFICIENTS", "scaling", "all", 1, "-", "Scale on Fx curvature Ex.", [0.5, 1.5], null],
  ["LKX", "SCALING_COEFFICIENTS", "scaling", "all", 1, "-", "Scale on longitudinal slip stiffness.", [0.5, 1.5], null],
  ["LHX", "SCALING_COEFFICIENTS", "scaling", "all", 1, "-", "Scale on Fx horizontal shift.", [0, 2], null],
  ["LVX", "SCALING_COEFFICIENTS", "scaling", "all", 1, "-", "Scale on Fx vertical shift.", [0, 2], null],
  ["LCY", "SCALING_COEFFICIENTS", "scaling", "all", 1, "-", "Scale on Fy shape factor Cy.", [0.5, 1.5], null],
  ["LMUY", "SCALING_COEFFICIENTS", "scaling", "all", 1, "-", "Scale on peak lateral friction. The usual knob for TTC belt → track surface correction.", [0.5, 1.5], [0, 10]],
  ["LEY", "SCALING_COEFFICIENTS", "scaling", "all", 1, "-", "Scale on Fy curvature Ey.", [0.5, 1.5], null],
  ["LKY", "SCALING_COEFFICIENTS", "scaling", "all", 1, "-", "Scale on cornering stiffness.", [0.5, 1.5], null],
  ["LKYC", "SCALING_COEFFICIENTS", "scaling", "all", 1, "-", "Scale on camber stiffness.", [0, 2], null],
  ["LKZC", "SCALING_COEFFICIENTS", "scaling", "all", 1, "-", "Scale on camber moment stiffness.", [0, 2], null],
  ["LHY", "SCALING_COEFFICIENTS", "scaling", "all", 1, "-", "Scale on Fy horizontal shift.", [0, 2], null],
  ["LVY", "SCALING_COEFFICIENTS", "scaling", "all", 1, "-", "Scale on Fy vertical shift.", [0, 2], null],
  ["LTR", "SCALING_COEFFICIENTS", "scaling", "all", 1, "-", "Scale on pneumatic trail peak.", [0.5, 1.5], null],
  ["LRES", "SCALING_COEFFICIENTS", "scaling", "all", 1, "-", "Scale on residual aligning torque offset.", [0, 2], null],
  ["LXAL", "SCALING_COEFFICIENTS", "scaling", "all", 1, "-", "Scale on α influence on Fx (combined slip).", [0.5, 1.5], null],
  ["LYKA", "SCALING_COEFFICIENTS", "scaling", "all", 1, "-", "Scale on κ influence on Fy (combined slip).", [0.5, 1.5], null],
  ["LVYKA", "SCALING_COEFFICIENTS", "scaling", "all", 1, "-", "Scale on κ-induced side force Svyκ.", [0, 2], null],
  ["LS", "SCALING_COEFFICIENTS", "scaling", "all", 1, "-", "Scale on moment arm of Fx in Mz.", [0, 2], null],
  ["LMX", "SCALING_COEFFICIENTS", "scaling", "all", 1, "-", "Scale on overturning moment.", [0, 2], null],
  ["LVMX", "SCALING_COEFFICIENTS", "scaling", "all", 1, "-", "Scale on overturning moment vertical shift.", [0, 2], null],
  ["LMY", "SCALING_COEFFICIENTS", "scaling", "all", 1, "-", "Scale on rolling resistance moment.", [0, 2], null],
  ["LMUV", "SCALING_COEFFICIENTS", "scaling", "all", 0, "-", "Friction decay with slip speed (0 = off).", [0, 0.1], [0, INF]],

  // ── pure longitudinal Fx0 ───────────────────────────────────────────────
  ["PCX1", "LONGITUDINAL_COEFFICIENTS", "Fx0", "all", 1.6, "-", "Shape factor Cx. Sets how 'pointy' the Fx–κ curve is around the peak. Must be > 0; ~1.4–1.8 for most tires.", [1.2, 2.0], [0.05, 5]],
  ["PDX1", "LONGITUDINAL_COEFFICIENTS", "Fx0", "all", 2.4, "-", "Peak longitudinal friction μx at FNOMIN. TTC belt values for FSAE tires are high (2–3); track surfaces are lower — use LMUX for that.", [1.4, 3.4], [0.01, 10]],
  ["PDX2", "LONGITUDINAL_COEFFICIENTS", "Fx0", "all", -0.3, "-", "Load sensitivity of μx: μx falls as load rises, so this is usually negative.", [-0.8, 0.05], null],
  ["PDX3", "LONGITUDINAL_COEFFICIENTS", "Fx0", "all", 0, "1/rad²", "Camber effect on μx: μx·(1 − PDX3·γ²). ≥ 0 means camber costs longitudinal grip.", [0, 30], null],
  ["PEX1", "LONGITUDINAL_COEFFICIENTS", "Fx0", "all", 0.2, "-", "Curvature Ex at FNOMIN. Controls how quickly Fx falls after the peak. Ex must stay ≤ 1.", [-3, 1], null],
  ["PEX2", "LONGITUDINAL_COEFFICIENTS", "Fx0", "all", 0, "-", "Load effect on curvature Ex (linear in dfz).", [-2, 2], null],
  ["PEX3", "LONGITUDINAL_COEFFICIENTS", "Fx0", "all", 0, "-", "Load effect on curvature Ex (quadratic in dfz).", [-2, 2], null],
  ["PEX4", "LONGITUDINAL_COEFFICIENTS", "Fx0", "all", 0, "-", "Drive/brake asymmetry of curvature: Ex·(1 − PEX4·sgn κ).", [-1, 1], null],
  ["PKX1", "LONGITUDINAL_COEFFICIENTS", "Fx0", "all", 40, "-", "Longitudinal slip stiffness Kxκ/Fz at FNOMIN (initial slope of Fx–κ divided by load).", [15, 90], [0.1, 500]],
  ["PKX2", "LONGITUDINAL_COEFFICIENTS", "Fx0", "all", 0, "-", "Load effect on slip stiffness (linear).", [-30, 30], null],
  ["PKX3", "LONGITUDINAL_COEFFICIENTS", "Fx0", "all", 0, "-", "Load effect on slip stiffness (exponential).", [-2, 2], null],
  ["PHX1", "LONGITUDINAL_COEFFICIENTS", "Fx0", "all", 0, "-", "Horizontal shift of Fx–κ at FNOMIN (κ at which Fx ≈ 0 before the vertical shift).", [-0.02, 0.02], null],
  ["PHX2", "LONGITUDINAL_COEFFICIENTS", "Fx0", "all", 0, "-", "Load effect on horizontal shift.", [-0.02, 0.02], null],
  ["PVX1", "LONGITUDINAL_COEFFICIENTS", "Fx0", "all", 0, "-", "Vertical shift Svx/Fz at FNOMIN (rolling-resistance-like offset).", [-0.1, 0.1], null],
  ["PVX2", "LONGITUDINAL_COEFFICIENTS", "Fx0", "all", 0, "-", "Load effect on vertical shift.", [-0.1, 0.1], null],
  ["PPX1", "LONGITUDINAL_COEFFICIENTS", "Fx0", "6x", 0, "-", "Pressure effect on slip stiffness (linear in dpi).", [-1.5, 1.5], null],
  ["PPX2", "LONGITUDINAL_COEFFICIENTS", "Fx0", "6x", 0, "-", "Pressure effect on slip stiffness (quadratic).", [-1.5, 1.5], null],
  ["PPX3", "LONGITUDINAL_COEFFICIENTS", "Fx0", "6x", 0, "-", "Pressure effect on μx (linear).", [-1, 1], null],
  ["PPX4", "LONGITUDINAL_COEFFICIENTS", "Fx0", "6x", 0, "-", "Pressure effect on μx (quadratic).", [-1, 1], null],

  // ── combined slip Fx ────────────────────────────────────────────────────
  ["RBX1", "LONGITUDINAL_COEFFICIENTS", "Fxc", "all", 12, "-", "Combined slip: how fast slip angle reduces Fx (stiffness of the Gxα weighting).", [4, 40], null],
  ["RBX2", "LONGITUDINAL_COEFFICIENTS", "Fxc", "all", 10, "-", "Combined slip: variation of that reduction with κ.", [2, 40], null],
  ["RBX3", "LONGITUDINAL_COEFFICIENTS", "Fxc", "6x", 0, "1/rad²", "Combined slip: camber effect on the Fx reduction (MF6.x).", [-100, 100], null],
  ["RCX1", "LONGITUDINAL_COEFFICIENTS", "Fxc", "all", 1, "-", "Combined slip: shape of the Gxα weighting.", [0.7, 1.4], [0.01, 5]],
  ["REX1", "LONGITUDINAL_COEFFICIENTS", "Fxc", "all", 0, "-", "Combined slip: curvature of the Gxα weighting.", [-3, 1], null],
  ["REX2", "LONGITUDINAL_COEFFICIENTS", "Fxc", "all", 0, "-", "Combined slip: load effect on that curvature.", [-2, 2], null],
  ["RHX1", "LONGITUDINAL_COEFFICIENTS", "Fxc", "all", 0, "-", "Combined slip: horizontal shift of the Gxα weighting.", [-0.05, 0.05], null],

  // ── overturning moment Mx ───────────────────────────────────────────────
  ["QSX1", "OVERTURNING_COEFFICIENTS", "Mx", "all", 0, "-", "Mx vertical shift (offset at zero load-normalized side force).", [-0.1, 0.1], null],
  ["QSX2", "OVERTURNING_COEFFICIENTS", "Mx", "all", 0, "-", "Mx due to camber.", [-3, 3], null],
  ["QSX3", "OVERTURNING_COEFFICIENTS", "Mx", "all", 0, "-", "Mx due to side force (lateral shift of the contact center).", [-0.5, 0.5], null],
  ["QSX4", "OVERTURNING_COEFFICIENTS", "Mx", "6x", 0, "-", "Mx combined load/camber/side-force term: amplitude.", [-2, 2], null],
  ["QSX5", "OVERTURNING_COEFFICIENTS", "Mx", "6x", 0, "-", "Mx combined term: load shape.", [-5, 5], null],
  ["QSX6", "OVERTURNING_COEFFICIENTS", "Mx", "6x", 0, "-", "Mx combined term: load curvature.", [-5, 5], null],
  ["QSX7", "OVERTURNING_COEFFICIENTS", "Mx", "6x", 0, "-", "Mx combined term: camber factor.", [-5, 5], null],
  ["QSX8", "OVERTURNING_COEFFICIENTS", "Mx", "6x", 0, "-", "Mx combined term: side-force factor.", [-5, 5], null],
  ["QSX9", "OVERTURNING_COEFFICIENTS", "Mx", "6x", 0, "-", "Mx combined term: side-force shape.", [-5, 5], null],
  ["QSX10", "OVERTURNING_COEFFICIENTS", "Mx", "6x", 0, "-", "Mx camber × load term: amplitude.", [-2, 2], null],
  ["QSX11", "OVERTURNING_COEFFICIENTS", "Mx", "6x", 0, "-", "Mx camber × load term: load shape.", [-5, 5], null],
  ["QSX12", "OVERTURNING_COEFFICIENTS", "Mx", "6x", 0, "-", "Mx camber squared term.", [-5, 5], null],
  ["QSX13", "OVERTURNING_COEFFICIENTS", "Mx", "6x", 0, "-", "Mx side-force term.", [-1, 1], null],
  ["QSX14", "OVERTURNING_COEFFICIENTS", "Mx", "6x", 0, "-", "Mx side-force × |camber| term.", [-5, 5], null],
  ["PPMX1", "OVERTURNING_COEFFICIENTS", "Mx", "6x", 0, "-", "Pressure effect on Mx camber term.", [-2, 2], null],

  // ── pure lateral Fy0 ────────────────────────────────────────────────────
  ["PCY1", "LATERAL_COEFFICIENTS", "Fy0", "all", 1.4, "-", "Shape factor Cy. Controls the overall shape of Fy–α; ~1.2–1.6 typical. Must be > 0.", [1.1, 1.9], [0.05, 5]],
  ["PDY1", "LATERAL_COEFFICIENTS", "Fy0", "all", 2.4, "-", "Peak lateral friction μy at FNOMIN (sign follows the fit's convention; magnitude is what matters). TTC belt values for FSAE tires are 2–3.", [1.4, 3.4], null, true],
  ["PDY2", "LATERAL_COEFFICIENTS", "Fy0", "all", -0.3, "-", "Load sensitivity of μy. Same sign as −PDY1 for normal load sensitivity (|μy| falls with load).", [-0.8, 0.8], null],
  ["PDY3", "LATERAL_COEFFICIENTS", "Fy0", "all", 0, "1/rad²", "Camber effect on μy: μy·(1 − PDY3·γ²).", [-10, 30], null],
  ["PEY1", "LATERAL_COEFFICIENTS", "Fy0", "all", 0, "-", "Curvature Ey at FNOMIN. Controls the fall-off after the peak; must stay ≤ 1. Negative = sharper drop.", [-3, 1], null],
  ["PEY2", "LATERAL_COEFFICIENTS", "Fy0", "all", 0, "-", "Load effect on curvature Ey.", [-2, 2], null],
  ["PEY3", "LATERAL_COEFFICIENTS", "Fy0", "all", 0, "-", "Asymmetry of curvature between positive and negative slip angles.", [-1, 1], null],
  ["PEY4", "LATERAL_COEFFICIENTS", "Fy0", "all", 0, "1/rad", "Camber effect on curvature asymmetry.", [-20, 20], null],
  ["PEY5", "LATERAL_COEFFICIENTS", "Fy0", "6x", 0, "1/rad²", "Camber squared effect on curvature (MF6.x).", [-50, 50], null],
  ["PKY1", "LATERAL_COEFFICIENTS", "Fy0", "all", -40, "-", "Peak cornering stiffness Kyα/Fz0 (ISO-W: negative). The largest load-normalized slope of Fy–α over load.", [10, 120], null, true],
  ["PKY2", "LATERAL_COEFFICIENTS", "Fy0", "all", 1.8, "-", "Load at which cornering stiffness peaks, as a multiple of Fz0 (MF6.1 with PKY4 = 2).", [0.6, 5], [0.01, 50]],
  ["PKY3", "LATERAL_COEFFICIENTS", "Fy0", "all", 0, "1/rad", "Camber effect on cornering stiffness: ·(1 − PKY3·|γ|).", [-2, 2], null],
  ["PKY4", "LATERAL_COEFFICIENTS", "Fy0", "6x", 2, "-", "Shape of cornering stiffness vs load (MF6.x). 2 reproduces the classic MF5.2 curve.", [1, 3], [0.01, 10]],
  ["PKY5", "LATERAL_COEFFICIENTS", "Fy0", "6x", 0, "1/rad²", "Camber effect on the stiffness peak load (MF6.x).", [-20, 20], null],
  ["PKY6", "LATERAL_COEFFICIENTS", "Fy0", "6x", -1, "-", "Camber stiffness Kyγ/Fz at FNOMIN (MF6.x). Side force per radian of camber, normalized.", [-4, 4], null],
  ["PKY7", "LATERAL_COEFFICIENTS", "Fy0", "6x", 0, "-", "Load effect on camber stiffness (MF6.x).", [-3, 3], null],
  ["PHY1", "LATERAL_COEFFICIENTS", "Fy0", "all", 0, "-", "Horizontal shift of Fy–α at FNOMIN (conicity/ply-steer offset in slip angle).", [-0.02, 0.02], null],
  ["PHY2", "LATERAL_COEFFICIENTS", "Fy0", "all", 0, "-", "Load effect on horizontal shift.", [-0.02, 0.02], null],
  ["PHY3", "LATERAL_COEFFICIENTS", "Fy0", "52", 0, "-", "Camber effect on horizontal shift (MF5.2 only; MF6.x models camber via PKY6/7).", [-1, 1], null],
  ["PVY1", "LATERAL_COEFFICIENTS", "Fy0", "all", 0, "-", "Vertical shift Svy/Fz at FNOMIN (side force at zero slip).", [-0.1, 0.1], null],
  ["PVY2", "LATERAL_COEFFICIENTS", "Fy0", "all", 0, "-", "Load effect on vertical shift.", [-0.1, 0.1], null],
  ["PVY3", "LATERAL_COEFFICIENTS", "Fy0", "all", 0, "1/rad", "Camber-induced vertical shift (camber thrust) at FNOMIN.", [-4, 4], null],
  ["PVY4", "LATERAL_COEFFICIENTS", "Fy0", "all", 0, "1/rad", "Load effect on camber thrust.", [-4, 4], null],
  ["PPY1", "LATERAL_COEFFICIENTS", "Fy0", "6x", 0, "-", "Pressure effect on cornering stiffness magnitude.", [-1.5, 1.5], null],
  ["PPY2", "LATERAL_COEFFICIENTS", "Fy0", "6x", 0, "-", "Pressure effect on the stiffness peak load.", [-1.5, 1.5], null],
  ["PPY3", "LATERAL_COEFFICIENTS", "Fy0", "6x", 0, "-", "Pressure effect on μy (linear).", [-1, 1], null],
  ["PPY4", "LATERAL_COEFFICIENTS", "Fy0", "6x", 0, "-", "Pressure effect on μy (quadratic).", [-1, 1], null],
  ["PPY5", "LATERAL_COEFFICIENTS", "Fy0", "6x", 0, "-", "Pressure effect on camber stiffness.", [-1.5, 1.5], null],

  // ── combined slip Fy ────────────────────────────────────────────────────
  ["RBY1", "LATERAL_COEFFICIENTS", "Fyc", "all", 10, "-", "Combined slip: how fast slip ratio reduces Fy.", [4, 40], null],
  ["RBY2", "LATERAL_COEFFICIENTS", "Fyc", "all", 8, "-", "Combined slip: variation of that reduction with α.", [2, 40], null],
  ["RBY3", "LATERAL_COEFFICIENTS", "Fyc", "all", 0, "rad", "Combined slip: α shift of that variation.", [-0.05, 0.05], null],
  ["RBY4", "LATERAL_COEFFICIENTS", "Fyc", "6x", 0, "1/rad²", "Combined slip: camber effect on the Fy reduction (MF6.x).", [-100, 100], null],
  ["RCY1", "LATERAL_COEFFICIENTS", "Fyc", "all", 1, "-", "Combined slip: shape of the Gyκ weighting.", [0.7, 1.4], [0.01, 5]],
  ["REY1", "LATERAL_COEFFICIENTS", "Fyc", "all", 0, "-", "Combined slip: curvature of the Gyκ weighting.", [-3, 1], null],
  ["REY2", "LATERAL_COEFFICIENTS", "Fyc", "all", 0, "-", "Combined slip: load effect on that curvature.", [-2, 2], null],
  ["RHY1", "LATERAL_COEFFICIENTS", "Fyc", "all", 0, "-", "Combined slip: horizontal shift of the Gyκ weighting.", [-0.05, 0.05], null],
  ["RHY2", "LATERAL_COEFFICIENTS", "Fyc", "all", 0, "-", "Combined slip: load effect on that shift.", [-0.05, 0.05], null],
  ["RVY1", "LATERAL_COEFFICIENTS", "Fyc", "all", 0, "-", "κ-induced side force Svyκ: amplitude at FNOMIN.", [-1, 1], null],
  ["RVY2", "LATERAL_COEFFICIENTS", "Fyc", "all", 0, "-", "κ-induced side force: load effect.", [-1, 1], null],
  ["RVY3", "LATERAL_COEFFICIENTS", "Fyc", "all", 0, "1/rad", "κ-induced side force: camber effect.", [-10, 10], null],
  ["RVY4", "LATERAL_COEFFICIENTS", "Fyc", "all", 0, "-", "κ-induced side force: α dependence.", [0, 100], null],
  ["RVY5", "LATERAL_COEFFICIENTS", "Fyc", "all", 1.9, "-", "κ-induced side force: κ shape.", [0, 4], null],
  ["RVY6", "LATERAL_COEFFICIENTS", "Fyc", "all", 0, "-", "κ-induced side force: κ stiffness.", [0, 100], null],

  // ── rolling resistance My ───────────────────────────────────────────────
  ["QSY1", "ROLLING_COEFFICIENTS", "My", "all", 0.01, "-", "Rolling resistance coefficient (My/(Fz0·R0) at low speed). ~0.008–0.02.", [0, 0.04], null],
  ["QSY2", "ROLLING_COEFFICIENTS", "My", "all", 0, "-", "Rolling resistance due to Fx.", [-0.1, 0.1], null],
  ["QSY3", "ROLLING_COEFFICIENTS", "My", "all", 0, "-", "Rolling resistance growth with speed (linear).", [0, 0.02], null],
  ["QSY4", "ROLLING_COEFFICIENTS", "My", "all", 0, "-", "Rolling resistance growth with speed (4th power).", [0, 0.002], null],
  ["QSY5", "ROLLING_COEFFICIENTS", "My", "6x", 0, "1/rad²", "Rolling resistance due to camber squared (MF6.x).", [-1, 1], null],
  ["QSY6", "ROLLING_COEFFICIENTS", "My", "6x", 0, "1/rad²", "Rolling resistance camber × load (MF6.x).", [-1, 1], null],
  ["QSY7", "ROLLING_COEFFICIENTS", "My", "6x", 1, "-", "Rolling resistance load exponent (MF6.x).", [0.5, 1.5], null],
  ["QSY8", "ROLLING_COEFFICIENTS", "My", "6x", 0, "-", "Rolling resistance pressure exponent (MF6.x).", [-1, 0.5], null],

  // ── pure aligning moment Mz0 ────────────────────────────────────────────
  ["QBZ1", "ALIGNING_COEFFICIENTS", "Mz0", "all", 10, "-", "Pneumatic trail stiffness Bt at FNOMIN: how quickly trail collapses with slip angle.", [4, 20], [0.01, 100]],
  ["QBZ2", "ALIGNING_COEFFICIENTS", "Mz0", "all", 0, "-", "Load effect on Bt (linear).", [-5, 5], null],
  ["QBZ3", "ALIGNING_COEFFICIENTS", "Mz0", "all", 0, "-", "Load effect on Bt (quadratic).", [-5, 5], null],
  ["QBZ4", "ALIGNING_COEFFICIENTS", "Mz0", "52", 0, "1/rad", "Camber effect on Bt (MF5.2).", [-5, 5], null],
  ["QBZ5", "ALIGNING_COEFFICIENTS", "Mz0", "all", 0, "1/rad", "|Camber| effect on Bt.", [-5, 5], null],
  ["QBZ6", "ALIGNING_COEFFICIENTS", "Mz0", "6x", 0, "1/rad²", "Camber squared effect on Bt (MF6.x).", [-20, 20], null],
  ["QBZ9", "ALIGNING_COEFFICIENTS", "Mz0", "all", 0, "-", "Residual torque stiffness Br (part 1).", [0, 40], null],
  ["QBZ10", "ALIGNING_COEFFICIENTS", "Mz0", "all", 0, "-", "Residual torque stiffness Br as a multiple of By·Cy.", [0, 3], null],
  ["QCZ1", "ALIGNING_COEFFICIENTS", "Mz0", "all", 1.2, "-", "Shape factor Ct of the pneumatic trail.", [1, 1.6], [0.05, 5]],
  ["QDZ1", "ALIGNING_COEFFICIENTS", "Mz0", "all", 0.1, "-", "Peak pneumatic trail Dt/R0 at FNOMIN. Trail at zero slip ≈ QDZ1·R0.", [0.03, 0.3], null],
  ["QDZ2", "ALIGNING_COEFFICIENTS", "Mz0", "all", 0, "-", "Load effect on peak trail.", [-0.2, 0.2], null],
  ["QDZ3", "ALIGNING_COEFFICIENTS", "Mz0", "all", 0, "1/rad", "Camber effect on peak trail.", [-2, 2], null],
  ["QDZ4", "ALIGNING_COEFFICIENTS", "Mz0", "all", 0, "1/rad²", "Camber squared effect on peak trail.", [-20, 20], null],
  ["QDZ6", "ALIGNING_COEFFICIENTS", "Mz0", "all", 0, "-", "Residual torque Mzr peak at FNOMIN (offset).", [-0.05, 0.05], null],
  ["QDZ7", "ALIGNING_COEFFICIENTS", "Mz0", "all", 0, "-", "Load effect on residual torque.", [-0.05, 0.05], null],
  ["QDZ8", "ALIGNING_COEFFICIENTS", "Mz0", "all", 0, "1/rad", "Camber-induced residual torque.", [-2, 2], null],
  ["QDZ9", "ALIGNING_COEFFICIENTS", "Mz0", "all", 0, "1/rad", "Load effect on camber-induced residual torque.", [-2, 2], null],
  ["QDZ10", "ALIGNING_COEFFICIENTS", "Mz0", "6x", 0, "1/rad²", "Camber squared residual torque (MF6.x).", [-5, 5], null],
  ["QDZ11", "ALIGNING_COEFFICIENTS", "Mz0", "6x", 0, "1/rad²", "Load × camber squared residual torque (MF6.x).", [-5, 5], null],
  ["QEZ1", "ALIGNING_COEFFICIENTS", "Mz0", "all", -1, "-", "Trail curvature Et at FNOMIN (≤ 1).", [-10, 1], null],
  ["QEZ2", "ALIGNING_COEFFICIENTS", "Mz0", "all", 0, "-", "Load effect on trail curvature (linear).", [-5, 5], null],
  ["QEZ3", "ALIGNING_COEFFICIENTS", "Mz0", "all", 0, "-", "Load effect on trail curvature (quadratic).", [-5, 5], null],
  ["QEZ4", "ALIGNING_COEFFICIENTS", "Mz0", "all", 0, "-", "Slip-angle asymmetry of trail curvature.", [-1, 1], null],
  ["QEZ5", "ALIGNING_COEFFICIENTS", "Mz0", "all", 0, "1/rad", "Camber effect on that asymmetry.", [-10, 10], null],
  ["QHZ1", "ALIGNING_COEFFICIENTS", "Mz0", "all", 0, "-", "Trail horizontal shift at FNOMIN.", [-0.02, 0.02], null],
  ["QHZ2", "ALIGNING_COEFFICIENTS", "Mz0", "all", 0, "-", "Load effect on trail horizontal shift.", [-0.02, 0.02], null],
  ["QHZ3", "ALIGNING_COEFFICIENTS", "Mz0", "all", 0, "1/rad", "Camber effect on trail horizontal shift.", [-1, 1], null],
  ["QHZ4", "ALIGNING_COEFFICIENTS", "Mz0", "all", 0, "1/rad", "Load × camber effect on trail horizontal shift.", [-1, 1], null],
  ["PPZ1", "ALIGNING_COEFFICIENTS", "Mz0", "6x", 0, "-", "Pressure effect on pneumatic trail (MF6.x).", [-1, 1], null],
  ["PPZ2", "ALIGNING_COEFFICIENTS", "Mz0", "6x", 0, "-", "Pressure effect on camber residual torque (MF6.x).", [-1, 1], null],

  // ── combined slip Mz ────────────────────────────────────────────────────
  ["SSZ1", "ALIGNING_COEFFICIENTS", "Mzc", "all", 0, "-", "Moment arm of Fx in Mz (offset), as a fraction of R0.", [-0.1, 0.1], null],
  ["SSZ2", "ALIGNING_COEFFICIENTS", "Mzc", "all", 0, "-", "Moment arm of Fx: side-force dependence.", [-0.1, 0.1], null],
  ["SSZ3", "ALIGNING_COEFFICIENTS", "Mzc", "all", 0, "1/rad", "Moment arm of Fx: camber dependence.", [-1, 1], null],
  ["SSZ4", "ALIGNING_COEFFICIENTS", "Mzc", "all", 0, "1/rad", "Moment arm of Fx: load × camber dependence.", [-1, 1], null],
];

export const COEFFS: CoeffInfo[] = ROWS.map(
  ([name, section, group, variants, def, unit, desc, typical, hard, absTypical]) => ({
    name,
    section,
    group,
    variants,
    def,
    unit,
    desc,
    ...(typical ? { typical } : {}),
    ...(hard ? { hard } : {}),
    ...(absTypical ? { absTypical } : {}),
  }),
);

export const COEFF_BY_NAME: ReadonlyMap<string, CoeffInfo> = new Map(COEFFS.map((c) => [c.name, c]));

export function usedBy(info: CoeffInfo, variant: MfVariant): boolean {
  if (info.variants === "all") return true;
  if (info.variants === "52") return variant === "mf52";
  return variant !== "mf52";
}

export function coeffsFor(variant: MfVariant, group?: CoeffGroup): CoeffInfo[] {
  return COEFFS.filter((c) => usedBy(c, variant) && (group === undefined || c.group === group));
}

export const GROUP_LABEL: Record<CoeffGroup, string> = {
  model: "Model",
  dimension: "Dimensions",
  operating: "Operating conditions",
  vertical: "Vertical",
  limits: "Validity ranges",
  scaling: "Scaling factors (λ)",
  Fx0: "Pure longitudinal (Fx0)",
  Fy0: "Pure lateral (Fy0)",
  Mz0: "Pure aligning moment (Mz0)",
  Fxc: "Combined slip Fx",
  Fyc: "Combined slip Fy",
  Mzc: "Combined slip Mz",
  Mx: "Overturning moment (Mx)",
  My: "Rolling resistance (My)",
};

export type Plausibility = "ok" | "atypical" | "invalid";

/** Is a value inside the registry's typical band / hard limits? */
export function plausibility(name: string, value: number): Plausibility {
  const info = COEFF_BY_NAME.get(name);
  if (!info || !Number.isFinite(value)) return Number.isFinite(value) ? "ok" : "invalid";
  if (info.hard && (value < info.hard[0] || value > info.hard[1])) return "invalid";
  if (info.typical) {
    const v = info.absTypical ? Math.abs(value) : value;
    if (v < info.typical[0] || v > info.typical[1]) return "atypical";
  }
  return "ok";
}
