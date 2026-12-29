import { describe, expect, it } from "vitest";
import { autoMap, buildDataset, newModel } from "@helios/tire-core";
import { synthModel } from "../../tire-core/tests/fixtures";
import { genRun } from "../../tire-core/tests/gen";
import { execute, type JobSettings } from "../src/fit/execute";

const run = genRun(synthModel(), { noise: 0.03, sweepN: 60, seed: 3 });
/** A tenth of the Fy samples pushed one way: what the robust setting is for. */
const spiked = { ...run, columns: run.columns.map((c) => (c.name === "FY" ? { ...c, data: c.data.map((v, i) => (i % 10 ? v : v + 900)) } : c)) };
const data = (t: typeof run) => buildDataset(t, autoMap(t), "SAE");
const settings: JobSettings = { maxPoints: 3000, robust: 0, maxIter: 80, seed: true };
const go = (model: ReturnType<typeof newModel>, ds: ReturnType<typeof data>, over: Partial<JobSettings> = {}, bounds = {}, stageId = "fy-load") =>
  execute({ type: "run", jobId: 1, model, settings: { ...settings, ...over }, steps: [{ stepId: "s", stageId, ds, only: null, locked: [], bounds }] }, { aborted: false }, () => {});

describe("which fit steps are kept", () => {
  it("a step that finds nothing better reports what the model still has", async () => {
    const first = await go(newModel("mf61"), data(run), {}, {}, "fy-shape");
    expect(first.results[0].kept).toBe(true);
    const again = await go(first.model, data(run), { maxIter: 0 }, {}, "fy-shape"); // stops at the seeds: worse
    const r = again.results[0];
    expect(r.kept).toBe(false);
    expect(again.model.coeffs).toEqual(first.model.coeffs);
    expect(r.metricsAfter).toEqual(r.metricsBefore);
    for (const p of r.params) expect(r.after[p]).toBe(first.model.coeffs[p]);
  });

  it("a robust refit is kept although its plain RMS error is higher", async () => {
    const plain = await go(newModel("mf61"), data(spiked));
    const robust = await go(plain.model, data(spiked), { robust: 0.05 });
    const r = robust.results[0];
    expect(r.metricsAfter.rmse).toBeGreaterThan(r.metricsBefore.rmse);
    expect(r.kept).toBe(true);
    // and it is the better model of the clean tire
    const err = async (m: typeof plain.model) => (await go(m, data(run), { maxIter: 0, seed: false })).results[0].metricsBefore.rmse;
    expect(await err(robust.model)).toBeLessThan(await err(plain.model));
  });

  it("bounds are obeyed even if the start was better outside them", async () => {
    const first = await go(newModel("mf61"), data(run));
    const cap = first.model.coeffs.PDY1 * 0.9;
    const r = await go(first.model, data(run), {}, { PDY1: [0.5, cap] });
    expect(r.results[0].kept).toBe(true);
    expect(r.model.coeffs.PDY1).toBeLessThanOrEqual(cap);
  });
});
