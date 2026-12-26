import { describe, it, expect } from "vitest";
import { mfEval, newModel, resolve, type MfVariant } from "../src";
import { synthModel } from "./fixtures";

const deg = Math.PI / 180;
const VARIANTS: MfVariant[] = ["mf52", "mf61", "mf62"];

function noShifts(variant: MfVariant) {
  const m = synthModel(variant);
  for (const k of ["PHY1", "PVY1", "PHX1", "PVX1"]) m.coeffs[k] = 0;
  return resolve(m);
}

describe.each(VARIANTS)("%s pure slip", (variant) => {
  it("Fy0 is odd in α with no shifts and zero camber", () => {
    const r = noShifts(variant);
    for (const a of [1, 3, 6, 10]) {
      const pos = mfEval(r, { Fz: 1100, kappa: 0, alpha: a * deg, gamma: 0 }).Fy0;
      const neg = mfEval(r, { Fz: 1100, kappa: 0, alpha: -a * deg, gamma: 0 }).Fy0;
      expect(pos).toBeCloseTo(-neg, 6);
    }
  });

  it("ISO-W sign: PKY1 < 0 gives Fy < 0 for α > 0", () => {
    const r = noShifts(variant);
    expect(mfEval(r, { Fz: 1100, kappa: 0, alpha: 4 * deg, gamma: 0 }).Fy0).toBeLessThan(0);
  });

  it("slope at the origin equals the reported cornering stiffness Kyα", () => {
    const r = noShifts(variant);
    const h = 1e-5;
    const out = mfEval(r, { Fz: 1100, kappa: 0, alpha: 0, gamma: 0 });
    const f = (a: number) => mfEval(r, { Fz: 1100, kappa: 0, alpha: a, gamma: 0 }).Fy0;
    const slope = (f(h) - f(-h)) / (2 * h);
    expect(slope / out.Kya).toBeCloseTo(1, 4);
  });

  it("slope at κ = 0 equals the reported slip stiffness Kxκ", () => {
    const r = noShifts(variant);
    const h = 1e-6;
    const out = mfEval(r, { Fz: 1100, kappa: 0, alpha: 0, gamma: 0 });
    const f = (k: number) => mfEval(r, { Fz: 1100, kappa: k, alpha: 0, gamma: 0 }).Fx0;
    expect((f(h) - f(-h)) / (2 * h) / out.Kxk).toBeCloseTo(1, 4);
  });

  it("peak |Fy0| equals D = μy·Fz at nominal load (C ≥ 1 reaches sin = 1)", () => {
    const r = noShifts(variant);
    let peak = 0;
    for (let a = 0; a <= 25; a += 0.01) peak = Math.max(peak, Math.abs(mfEval(r, { Fz: 1100, kappa: 0, alpha: a * deg, gamma: 0 }).Fy0));
    const muY = mfEval(r, { Fz: 1100, kappa: 0, alpha: 0, gamma: 0 }).muY;
    expect(peak / (muY * 1100)).toBeCloseTo(1, 3);
  });

  it("μy at nominal load and pressure is PDY1·LMUY", () => {
    const r = noShifts(variant);
    expect(mfEval(r, { Fz: 1100, kappa: 0, alpha: 0, gamma: 0 }).muY).toBeCloseTo(2.5, 9);
  });

  it("load sensitivity: μy falls with load when PDY2 < 0", () => {
    const r = noShifts(variant);
    const lo = mfEval(r, { Fz: 600, kappa: 0, alpha: 0, gamma: 0 }).muY;
    const hi = mfEval(r, { Fz: 1600, kappa: 0, alpha: 0, gamma: 0 }).muY;
    expect(lo).toBeGreaterThan(hi);
  });
});

describe.each(VARIANTS)("%s combined slip", (variant) => {
  it("reduces to pure slip when the other slip is zero", () => {
    const r = resolve(synthModel(variant));
    const a = mfEval(r, { Fz: 1100, kappa: 0, alpha: 5 * deg, gamma: 0 });
    expect(a.Fy).toBeCloseTo(a.Fy0, 9);
    const k = mfEval(r, { Fz: 1100, kappa: 0.08, alpha: 0, gamma: 0 });
    expect(k.Fx).toBeCloseTo(k.Fx0, 9);
  });

  it("weighting functions only reduce force (|Fx| ≤ |Fx0|, |Fy| ≲ |Fy0|)", () => {
    const r = resolve(synthModel(variant));
    for (const a of [2, 5, 9]) {
      for (const k of [-0.15, -0.05, 0.05, 0.15]) {
        const o = mfEval(r, { Fz: 1100, kappa: k, alpha: a * deg, gamma: 0 });
        expect(Math.abs(o.Fx)).toBeLessThanOrEqual(Math.abs(o.Fx0) + 1e-9);
        expect(Math.abs(o.Fy)).toBeLessThanOrEqual(Math.abs(o.Fy0) + 1e-6);
      }
    }
  });
});

describe("aligning moment and misc", () => {
  it("Mz0 is restoring (opposite sign to Fy) at small slip", () => {
    const r = noShifts("mf61");
    const o = mfEval(r, { Fz: 1100, kappa: 0, alpha: 2 * deg, gamma: 0 });
    expect(Math.sign(o.Mz0)).toBe(-Math.sign(o.Fy0));
  });

  it("pressure terms are inert for MF5.2 and active for MF6.1", () => {
    const at = (v: MfVariant, p: number) =>
      mfEval(resolve(synthModel(v)), { Fz: 1100, kappa: 0, alpha: 3 * deg, gamma: 0, p }).Fy0;
    expect(at("mf52", 70000)).toBeCloseTo(at("mf52", 95000), 9);
    expect(at("mf61", 70000)).not.toBeCloseTo(at("mf61", 95000), 3);
  });

  it("zero load gives zero force", () => {
    const o = mfEval(resolve(synthModel()), { Fz: 0, kappa: 0.1, alpha: 0.1, gamma: 0.02 });
    expect(o.Fx).toBeCloseTo(0, 9);
    expect(o.Fy).toBeCloseTo(0, 9);
  });

  it("newModel defaults evaluate to finite numbers everywhere", () => {
    for (const v of VARIANTS) {
      const r = resolve(newModel(v));
      for (const a of [-12, -3, 0, 3, 12]) {
        for (const k of [-0.2, 0, 0.2]) {
          const o = mfEval(r, { Fz: 900, kappa: k, alpha: a * deg, gamma: 2 * deg });
          for (const val of Object.values(o)) expect(Number.isFinite(val)).toBe(true);
        }
      }
    }
  });
});
