// SYNTHETIC fixtures only — invented coefficients, not any team's tire data
// (real .tir / TTC data is proprietary and never enters the repo).

import { newModel, type MfVariant, type TireModel } from "../src";

/** A plausible, made-up FSAE-size tire with non-trivial shifts so tests
 *  exercise every term. */
export function synthModel(variant: MfVariant = "mf61"): TireModel {
  const m = newModel(variant, `Synthetic ${variant}`);
  Object.assign(m.coeffs, {
    FNOMIN: 1100,
    UNLOADED_RADIUS: 0.26,
    LONGVL: 11.1,
    PCX1: 1.55,
    PDX1: 2.6,
    PDX2: -0.35,
    PEX1: 0.3,
    PEX2: -0.2,
    PKX1: 45,
    PKX2: 5,
    PKX3: 0.2,
    PCY1: 1.45,
    PDY1: 2.5,
    PDY2: -0.32,
    PDY3: 4,
    PEY1: -0.4,
    PEY2: 0.3,
    PKY1: -42,
    PKY2: 1.9,
    PKY3: 0.3,
    PHY1: 0.002,
    PVY1: 0.01,
    QBZ1: 9,
    QCZ1: 1.2,
    QDZ1: 0.09,
    QEZ1: -1.5,
    RBX1: 14,
    RBX2: 11,
    RBY1: 11,
    RBY2: 9,
  });
  if (variant !== "mf52") Object.assign(m.coeffs, { NOMPRES: 83000, INFLPRES: 83000, PKY4: 2, PKY6: -0.9, PKY7: 0.1, PPY1: 0.3, PPY3: -0.1, PPX3: -0.05 });
  return m;
}
