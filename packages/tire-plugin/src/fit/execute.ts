// The fitting job — shared by the Web Worker and the inline fallback. A job
// is a list of steps, each with its own data (the collection the user chose)
// and its own restrictions, locks and bounds; steps warm-start from the one
// before.

import { detectConditions, runStage, STAGE_BY_ID, type StageDef, type StageResult, type TireDataset, type TireModel } from "@helios/tire-core";

export interface JobStep {
  stepId: string;
  stageId: string;
  ds: TireDataset;
  only: StageDef["only"] | null;
  locked: string[];
  bounds: Record<string, [number, number]>;
}

export interface JobSettings {
  maxPoints: number;
  robust: number;
  maxIter: number;
  seed: boolean;
}

export type FitRequest = { type: "run"; jobId: number; model: TireModel; steps: JobStep[]; settings: JobSettings } | { type: "cancel" };

export interface FitProgress {
  stepId: string;
  stageId: string;
  index: number;
  total: number;
  iteration: number;
  cost: number;
}

export interface FitOutcome {
  model: TireModel;
  results: (Omit<StageResult, "model" | "improved"> & { stepId: string; kept: boolean })[];
  skipped: { stepId: string; reason: string }[];
  cancelled: boolean;
}

export async function execute(req: Extract<FitRequest, { type: "run" }>, signal: { aborted: boolean }, onProgress: (p: FitProgress) => void): Promise<FitOutcome> {
  let model = req.model;
  const results: FitOutcome["results"] = [];
  const skipped: FitOutcome["skipped"] = [];
  const s = req.settings;
  for (let k = 0; k < req.steps.length; k++) {
    if (signal.aborted) break;
    const step = req.steps[k];
    const def = STAGE_BY_ID.get(step.stageId);
    if (!def) {
      skipped.push({ stepId: step.stepId, reason: `Unknown stage ${step.stageId}` });
      continue;
    }
    try {
      const cond = detectConditions(step.ds);
      const r = await runStage(def, step.ds, cond, model, {
        maxPoints: s.maxPoints,
        robust: s.robust,
        maxIter: s.maxIter,
        seed: s.seed,
        only: step.only ?? undefined,
        locked: new Set(step.locked),
        bounds: step.bounds,
        signal,
        onIter: (iteration, cost) => onProgress({ stepId: step.stepId, stageId: def.id, index: k, total: req.steps.length, iteration, cost }),
      });
      if (signal.aborted) break;
      const { model: fitted, improved, ...rest } = r;
      // Keep a step only if it didn't make the fit worse on its own data. A step that isn't kept
      // reports what the model still has, never the numbers that were thrown away.
      if (improved) model = fitted;
      results.push({
        ...rest,
        ...(improved ? {} : { after: r.before, stdErr: {}, atBound: [], metricsAfter: r.metricsBefore }),
        kept: improved,
        stepId: step.stepId,
      });
    } catch (err) {
      skipped.push({ stepId: step.stepId, reason: err instanceof Error ? err.message.replace(`${def.label}: `, "") : String(err) });
    }
  }
  return { model, results, skipped, cancelled: signal.aborted };
}
