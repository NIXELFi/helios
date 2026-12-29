// A made-up project touching every item kind and every kind of reference.
// SYNTHETIC data only (real tire data never enters the repo).

import type { CollectionStep, RawTable } from "@helios/tire-core";
import { synthModel } from "../../tire-core/tests/fixtures";
import { genRun } from "../../tire-core/tests/gen";
import * as act from "../src/project/actions";
import { emptyProject, getProject, loadProject } from "../src/project/store";
import type { FitRun, TireProject } from "../src/project/types";

/** Lets everything one user action started settle, so the next action counts as its own. */
export const tick = () => new Promise<void>((r) => setTimeout(r, 0));

const runs = new Map<number, RawTable>();
export const run = (seed = 7): RawTable => runs.get(seed) ?? runs.set(seed, genRun(synthModel(), { noise: 0.01, sweepN: 40, seed, loadsN: [445, 1112], camberDeg: [0, 4] })).get(seed)!;

export const clip = (id = "clip1"): CollectionStep => ({ id, enabled: true, kind: "range", channel: "SA", min: -0.1, max: 0.1 }) as unknown as CollectionStep;

export const fitRun = (stepId: string): FitRun => {
  const m = { n: 10, rmse: 12, r2: 0.99, nrmsePct: 1, perBin: [] };
  return { at: 1, startModel: "A", skipped: [], cancelled: false, results: [{ stepId, stageId: "fy-pure", params: ["PCY1"], before: { PCY1: 1.3 }, after: { PCY1: 1.4 }, stdErr: { PCY1: 0.01 }, atBound: [], iterations: 4, reason: "converged", points: 10, metricsBefore: m, metricsAfter: m }] };
};

export interface Ids {
  data: string;
  data2: string;
  proc: string;
  model: string;
  out: string;
  fit: string;
  plot: string;
  compare: string;
  folder: string;
}

/** Loads the sample project into the store and returns the ids of its items. */
export async function sample(): Promise<Ids> {
  loadProject(emptyProject("Sample"), null);
  const data = act.addDataset("run1.dat", run(1)).id;
  await tick();
  const data2 = act.addDataset("run2.dat", run(2)).id;
  await tick();
  const proc = act.newProcessed([data, data2], "Both runs").id;
  await tick();
  act.commitStep(proc, clip());
  await tick();
  const model = act.addModel({ ...synthModel(), name: "Tire A" }, "a.tir", "import").id;
  await tick();
  const fit = act.newFit(model, proc).id;
  await tick();
  const out = act.addModel({ ...synthModel(), name: "Tire A fitted" }, "fit").id;
  act.recordFitRun(fit, out, fitRun(getProject().fits[0].steps[0].id), "Ran fit");
  await tick();
  const plot = act.newPlot("fy-alpha", [model, out], [proc]).id;
  act.editPlot(plot, (pl) => ({ ...pl, datasetIds: [data], looks: { model: { colors: { [model]: "#ff0000", [out]: "#00ff00" } } } }), ["test data"]);
  await tick();
  const compare = act.newCompare([plot]).id;
  await tick();
  const folder = act.addFolder("model", null, "Candidates");
  act.moveTo("model", [model], folder);
  await tick();
  return { data, data2, proc, model, out, fit, plot, compare, folder };
}

/** Every reference in the project that points at nothing. */
export function dangling(p: TireProject): string[] {
  const has = (list: { id: string }[], id: string) => list.some((x) => x.id === id);
  const bad: string[] = [];
  const need = (ok: boolean, what: string) => void (ok || bad.push(what));
  for (const c of p.collections) for (const s of c.sources) need(has(p.datasets, s) || has(p.collections, s), `${c.name} source`);
  for (const f of p.fits) {
    if (f.startModelId) need(has(p.models, f.startModelId), `${f.name} start model`);
    if (f.outputModelId) need(has(p.models, f.outputModelId), `${f.name} output model`);
    for (const s of f.steps) if (s.collectionId) need(has(p.collections, s.collectionId), `${f.name} step data`);
  }
  for (const pl of p.plots) {
    for (const m of pl.modelIds) need(has(p.models, m), `${pl.name} model`);
    for (const c of pl.collectionIds) need(has(p.collections, c), `${pl.name} processed data`);
    for (const d of pl.datasetIds ?? []) need(has(p.datasets, d), `${pl.name} data set`);
  }
  for (const c of p.compares) for (const x of c.plotIds) need(has(p.plots, x), `${c.name} plot`);
  const all = [p.datasets, p.collections, p.models, p.fits, p.plots, p.compares].flat() as { id: string }[];
  for (const [item, folder] of Object.entries(p.tree?.place ?? {})) {
    need(has(all, item), `placement of ${item}`);
    need(has(p.tree!.folders, folder), `folder of ${item}`);
  }
  return bad;
}
