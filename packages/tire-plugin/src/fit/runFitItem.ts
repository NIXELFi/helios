// Runs a project fit: resolves each step's collection on the main thread,
// sends the job to the worker, then writes the output model and the run
// record (one changelog entry each).

import { STAGE_BY_ID } from "@helios/tire-core";
import { fmt, r2Text } from "../lib/format";
import { addModel, recordFitRun, replaceModel } from "../project/actions";
import { collectionData } from "../project/cache";
import { findItem, getProject, select, setNote } from "../project/store";
import type { FitRun, FitStepResult } from "../project/types";
import type { JobStep } from "./execute";
import { getRunState, setRunState } from "./runState";
import { runFit } from "./runner";

export async function runFitItem(fitId: string, onlyStepId?: string): Promise<void> {
  if (getRunState()) return;
  const p = getProject();
  const fit = findItem(p, "fit", fitId);
  const start = findItem(p, "model", fit?.startModelId);
  if (!fit || !start) return;
  const out = findItem(p, "model", fit.outputModelId);
  // A single step continues from the current output; "Run all" restarts from the start model.
  const model = onlyStepId && out ? out.model : start.model;

  const chosen = fit.steps.filter((s) => (onlyStepId ? s.id === onlyStepId : s.enabled));
  const skipped: FitRun["skipped"] = [];
  const jobSteps: JobStep[] = [];
  for (const s of chosen) {
    const data = collectionData(p, s.collectionId);
    if (!data) {
      skipped.push({ stepId: s.id, reason: s.collectionId ? "Its processed data has no points." : "No processed data chosen." });
      continue;
    }
    jobSteps.push({ stepId: s.id, stageId: s.stageId, ds: data.ds, only: s.only, locked: s.locked, bounds: s.bounds });
  }
  if (jobSteps.length === 0) {
    setNote(skipped.length ? `Nothing to run: ${skipped[0].reason}` : "No steps are switched on.", "warn");
    return;
  }

  setRunState({ fitId, stepIds: jobSteps.map((j) => j.stepId), progress: null });
  try {
    const outcome = await runFit({ type: "run", model, steps: jobSteps, settings: fit.settings }, (progress) => {
      const rs = getRunState();
      if (rs) setRunState({ ...rs, progress });
    });
    const results: FitStepResult[] = outcome.results.map((r) => ({
      stepId: r.stepId,
      stageId: r.stageId,
      params: r.params,
      before: r.before,
      after: r.after,
      stdErr: r.stdErr,
      atBound: r.atBound,
      iterations: r.lm.iterations,
      reason: r.lm.reason,
      points: r.points,
      metricsBefore: r.metricsBefore,
      metricsAfter: r.metricsAfter,
      kept: r.kept,
    }));
    const allSkipped = [...skipped, ...outcome.skipped];
    if (results.length === 0) {
      setNote(`No step could run${allSkipped[0] ? `: ${allSkipped[0].reason}` : "."}`, "warn");
      return;
    }

    // Output model: created on the first run, overwritten after that (undoable).
    const now = getProject();
    const fitNow = findItem(now, "fit", fitId);
    if (!fitNow) {
      setNote(`“${fit.name}” is no longer in the project, so its result was dropped.`, "warn");
      return;
    }
    let outId = findItem(now, "model", fitNow.outputModelId)?.id ?? null;
    if (!outId) {
      const auto = fitNow.name === `Fit ${start.name}` || /^Fit( \d+)?$/.test(fitNow.name);
      outId = addModel({ ...outcome.model, name: auto ? `${start.name} · fitted` : `${start.name} · ${fitNow.name}` }, `fit “${fitNow.name}”`).id;
    } else {
      replaceModel(outId, outcome.model, { kind: "run", summary: `Updated model from fit “${fitNow.name}”` });
    }

    const prev = onlyStepId ? fitNow.lastRun : null;
    const run: FitRun = {
      at: Date.now(),
      startModel: start.name,
      results: [...(prev?.results.filter((r) => !results.some((x) => x.stepId === r.stepId)) ?? []), ...results],
      skipped: [...(prev?.skipped.filter((r) => !chosen.some((c) => c.id === r.stepId)) ?? []), ...allSkipped],
      cancelled: outcome.cancelled,
    };
    const fy = [...results].reverse().find((r) => STAGE_BY_ID.get(r.stageId)?.channel === "FY");
    const what = onlyStepId ? `step “${STAGE_BY_ID.get(results[0].stageId)?.label}”` : `${results.length} step${results.length === 1 ? "" : "s"}`;
    recordFitRun(
      fitId,
      outId,
      run,
      `Ran fit “${fitNow.name}”: ${what}${fy ? `, Fy R² ${r2Text(fy.metricsAfter.r2)}, error ${fmt(fy.metricsAfter.rmse, 3)} N` : ""}${outcome.cancelled ? " (cancelled)" : ""}${allSkipped.length ? `, ${allSkipped.length} skipped` : ""}`,
    );
    select({ kind: "fit", id: fitId });
    setNote(outcome.cancelled ? "Fit cancelled. Steps that finished were kept." : `Fit done. Output written to “${findItem(getProject(), "model", outId)?.name}”.`);
  } catch (err) {
    setNote(err instanceof Error ? err.message : String(err), "error");
  } finally {
    setRunState(null);
  }
}
