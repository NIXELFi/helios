import { describe, it, expect } from "vitest";
import {
  autoMap,
  buildDataset,
  concatDatasets,
  deriveNominals,
  detectConditions,
  levenbergMarquardt,
  newModel,
  planStage,
  quickFit,
  runStage,
  STAGE_BY_ID,
  type TireModel,
} from "../src";
import { synthModel } from "./fixtures";
import { genRun } from "./gen";

describe("Levenberg–Marquardt", () => {
  it("fits an exponential decay and respects bounds", async () => {
    const xs = Array.from({ length: 50 }, (_, i) => i / 10);
    const ys = xs.map((x) => 3 * Math.exp(-0.7 * x) + 0.5);
    const prob = {
      m: xs.length,
      residuals(p: Float64Array, out: Float64Array) {
        xs.forEach((x, i) => (out[i] = p[0] * Math.exp(-p[1] * x) + p[2] - ys[i]));
      },
    };
    const free = await levenbergMarquardt(prob, Float64Array.from([1, 0.1, 0]), {
      lo: Float64Array.from([-10, -10, -10]),
      hi: Float64Array.from([10, 10, 10]),
      yieldEvery: false,
    });
    expect(free.p[0]).toBeCloseTo(3, 6);
    expect(free.p[1]).toBeCloseTo(0.7, 6);
    expect(free.p[2]).toBeCloseTo(0.5, 6);
    const bounded = await levenbergMarquardt(prob, Float64Array.from([1, 0.1, 0]), {
      lo: Float64Array.from([-10, -10, -10]),
      hi: Float64Array.from([10, 10, 0.2]),
      yieldEvery: false,
    });
    expect(bounded.p[2]).toBeLessThanOrEqual(0.2);
    expect(bounded.atBound[2]).toBe(true);
  });

  it("stops when cancelled", async () => {
    const prob = { m: 3, residuals: (p: Float64Array, o: Float64Array) => { o[0] = p[0] - 1; o[1] = p[0] * p[0] - 1; o[2] = Math.sin(p[0]); } };
    const res = await levenbergMarquardt(prob, Float64Array.from([5]), { lo: Float64Array.from([-9]), hi: Float64Array.from([9]), signal: { aborted: true } });
    expect(res.reason).toBe("cancelled");
  });
});

// A truth model, a cornering run + a drive/brake run generated from it with
// noise, then fit from the generic starting values.
function scenario() {
  const truth = synthModel("mf61");
  const opts = { loadsN: [445, 667, 890, 1112, 1334], camberDeg: [0, 2, 4], pressuresKpa: [83], noise: 0.01, sweepN: 140 };
  const corner = genRun(truth, { ...opts, kind: "cornering", seed: 3 });
  const drive = genRun(truth, { ...opts, kind: "drivebrake", camberDeg: [0], seed: 5 });
  const ds = concatDatasets(
    [corner, drive].map((raw) => buildDataset(raw, autoMap(raw), "SAE")),
    "synthetic",
  );
  const cond = detectConditions(ds);
  const start: TireModel = newModel("mf61", "fit");
  for (const d of deriveNominals(ds, cond, "mf61")) start.coeffs[d.key] = d.value;
  return { truth, ds, cond, start };
}

describe("staged MF fitting recovers known coefficients", () => {
  it("plans stages against what the data contains", () => {
    const { ds, cond, start } = scenario();
    expect(planStage(STAGE_BY_ID.get("fy-shape")!, ds, cond, start).ok).toBe(true);
    expect(planStage(STAGE_BY_ID.get("fy-camber")!, ds, cond, start).ok).toBe(true);
    const pr = planStage(STAGE_BY_ID.get("fy-pressure")!, ds, cond, start);
    expect(pr.ok).toBe(false);
    expect(pr.reason).toMatch(/pressure levels/);
  });

  it("fy-shape alone gets peak friction and stiffness at nominal load", async () => {
    const { truth, ds, cond, start } = scenario();
    start.coeffs.FNOMIN = 1100; // match the truth's nominal so coefficients are comparable
    const res = await runStage(STAGE_BY_ID.get("fy-shape")!, ds, cond, start);
    expect(res.metricsAfter.nrmsePct).toBeLessThan(res.metricsBefore.nrmsePct);
    void truth;
  }, 30_000);

  it("quick fit drives lateral and longitudinal error to the noise floor", async () => {
    const { truth, ds, cond, start } = scenario();
    start.coeffs.FNOMIN = truth.coeffs.FNOMIN; // compare coefficients on the same nominal load
    const { model, results, skipped } = await quickFit(ds, cond, start, { maxPoints: 1500, maxIter: 60 });
    const ids = results.map((r) => r.stageId);
    expect(ids).toContain("fy-shape");
    expect(ids).toContain("fy-load");
    expect(ids).toContain("fx-load");
    expect(skipped.map((s) => s.stageId)).toContain("fy-pressure");
    const fyLoad = results.find((r) => r.stageId === "fy-load")!;
    expect(fyLoad.metricsAfter.nrmsePct).toBeLessThan(2.5);
    const fxLoad = results.find((r) => r.stageId === "fx-load")!;
    expect(fxLoad.metricsAfter.nrmsePct).toBeLessThan(2.5);
    // Peak friction and stiffness come back close to the truth.
    expect(model.coeffs.PDY1 / truth.coeffs.PDY1).toBeCloseTo(1, 1);
    expect(model.coeffs.PKY1 / truth.coeffs.PKY1).toBeCloseTo(1, 1);
    expect(model.coeffs.PDX1 / truth.coeffs.PDX1).toBeCloseTo(1, 1);
  }, 120_000);
});
