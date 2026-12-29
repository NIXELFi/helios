// Runs fit jobs in an inlined Web Worker (blob: URL — allowed by the plugin
// CSP's worker-src blob:). If the sandbox refuses the worker, the same job
// runs on the main thread; the LM loop yields every iteration, so the UI
// still repaints and cancel still works, just less smoothly.

import FitWorker from "../worker/fit.worker?worker&inline";
import { execute, type FitOutcome, type FitProgress, type FitRequest } from "./execute";

type Job = Extract<FitRequest, { type: "run" }>;
type JobInput = Omit<Job, "jobId">;

let worker: Worker | null = null;
let workerBroken = false;
let jobSeq = 1;
let inlineSignal: { aborted: boolean } | null = null;

function getWorker(): Worker | null {
  if (workerBroken) return null;
  if (worker) return worker;
  try {
    worker = new FitWorker();
    worker.addEventListener("error", () => {
      workerBroken = true;
      worker = null;
    });
    return worker;
  } catch {
    workerBroken = true;
    return null;
  }
}

export function usingWorker(): boolean {
  return !workerBroken && worker !== null;
}

export function runFit(input: JobInput, onProgress: (p: FitProgress) => void): Promise<FitOutcome> {
  const jobId = jobSeq++;
  const req = { ...input, jobId } as Job;
  const w = getWorker();
  if (!w) return runInline(req, onProgress);
  return new Promise((resolve, reject) => {
    const onMsg = (e: MessageEvent) => {
      const m = e.data as { kind: string; jobId: number; progress?: FitProgress; outcome?: FitOutcome; message?: string };
      if (m.jobId !== jobId) return;
      if (m.kind === "progress" && m.progress) onProgress(m.progress);
      else if (m.kind === "done" && m.outcome) {
        cleanup();
        resolve(m.outcome);
      } else if (m.kind === "error") {
        cleanup();
        reject(new Error(m.message));
      }
    };
    const onErr = () => {
      // Worker failed to start (sandbox policy): retry inline.
      cleanup();
      workerBroken = true;
      worker = null;
      runInline(req, onProgress).then(resolve, reject);
    };
    const cleanup = () => {
      w.removeEventListener("message", onMsg);
      w.removeEventListener("error", onErr);
    };
    w.addEventListener("message", onMsg);
    w.addEventListener("error", onErr);
    w.postMessage(req);
  });
}

async function runInline(req: Job, onProgress: (p: FitProgress) => void): Promise<FitOutcome> {
  inlineSignal = { aborted: false };
  try {
    return await execute(req, inlineSignal, onProgress);
  } finally {
    inlineSignal = null;
  }
}

export function cancelFit(): void {
  if (inlineSignal) inlineSignal.aborted = true;
  worker?.postMessage({ type: "cancel" } satisfies FitRequest);
}
