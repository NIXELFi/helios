// Unit-system display layer. The whole ride/roll model computes in its native
// (mostly imperial) units; this only converts numbers + labels for display, and
// converts user input back to the stored unit. `factor` is multiplicative:
//   displayValue = storedValue * factor   (and stored = display / factor).
// For quantities the model stores in metric already (ARB linear N/mm, ARB roll
// stiffness N·m/deg) the metric factor is 1 and the imperial factor is the
// reciprocal — so the toggle is symmetric regardless of native storage unit.

export type UnitSystem = "imperial" | "metric";

export type Quantity =
  | "length" | "mass" | "force" | "speed" | "density" | "area"
  | "springRate" | "springRateNmm" | "rollStiff" | "rollStiffNmm"
  | "frequency" | "gradient" | "ratio";

interface UnitOpt { label: string; factor: number }

const U: Record<Quantity, Record<UnitSystem, UnitOpt>> = {
  length:        { imperial: { label: "in", factor: 1 },        metric: { label: "mm", factor: 25.4 } },
  mass:          { imperial: { label: "lb", factor: 1 },        metric: { label: "kg", factor: 0.45359237 } },
  force:         { imperial: { label: "lb", factor: 1 },        metric: { label: "N", factor: 4.4482216 } },
  speed:         { imperial: { label: "mph", factor: 1 },       metric: { label: "km/h", factor: 1.609344 } },
  density:       { imperial: { label: "lb/ft³", factor: 1 },    metric: { label: "kg/m³", factor: 16.0184634 } },
  area:          { imperial: { label: "ft²", factor: 1 },       metric: { label: "m²", factor: 0.09290304 } },
  springRate:    { imperial: { label: "lb/in", factor: 1 },     metric: { label: "N/mm", factor: 0.17512684 } },
  // stored N/mm (ARB linear stiffness)
  springRateNmm: { imperial: { label: "lb/in", factor: 5.7101472 }, metric: { label: "N/mm", factor: 1 } },
  rollStiff:     { imperial: { label: "lb·in/°", factor: 1 },   metric: { label: "N·m/°", factor: 0.112985 } },
  // stored N·m/deg (ARB roll stiffness)
  rollStiffNmm:  { imperial: { label: "lb·in/°", factor: 8.8507324 }, metric: { label: "N·m/°", factor: 1 } },
  frequency:     { imperial: { label: "Hz", factor: 1 },        metric: { label: "Hz", factor: 1 } },
  gradient:      { imperial: { label: "deg/g", factor: 1 },     metric: { label: "deg/g", factor: 1 } },
  ratio:         { imperial: { label: "", factor: 1 },          metric: { label: "", factor: 1 } },
};

export const unitLabel = (q: Quantity, s: UnitSystem): string => U[q][s].label;
export const unitFactor = (q: Quantity, s: UnitSystem): number => U[q][s].factor;
export const toDisplay = (q: Quantity, stored: number, s: UnitSystem): number => stored * U[q][s].factor;
export const toStored = (q: Quantity, display: number, s: UnitSystem): number => display / U[q][s].factor;
