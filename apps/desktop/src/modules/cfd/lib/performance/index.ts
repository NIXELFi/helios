// Public API for the CFD performance / competition-scoring module (frontend).
//
// The lap-sim physics is @helios/lapsim-core, which the Lap Sim add-on uses too.
// Only what the add-on doesn't have lives here.

export * from "@helios/lapsim-core";

export { parseAeroMap, sampleAero, distillAero, type AeroMap, type AeroNominal } from "./aeroMap";
export { loadTeamData, type TeamData } from "./teamData";
export { designSensitivities, type SensitivityRow } from "./sensitivity";
export { cachedTrialEvents } from "./eventsCache";
export {
  skidpad,
  SKIDPAD_INNER_RADIUS_M,
  type SkidpadResult,
  type SkidpadGear,
  type SkidpadOpts,
} from "./skidpad";
export {
  attributeGap,
  stepDeltas,
  type CompareDesign,
  type GapStep,
  type GapStepKey,
} from "./compare";
export {
  sprocketOptions,
  sweepFinalDrive,
  comboLabel,
  type FdOption,
  type FdSweepRow,
  type SprocketCombo,
} from "./fdOptimizer";
