/// <reference lib="webworker" />
// Fitting runs here so the UI stays responsive. The LM loop yields to the
// event loop every iteration, so a "cancel" message lands mid-fit.

import { execute, type FitRequest } from "../fit/execute";

const ctx = self as unknown as DedicatedWorkerGlobalScope;
let signal = { aborted: false };

ctx.onmessage = async (e: MessageEvent<FitRequest>) => {
  const msg = e.data;
  if (msg.type === "cancel") {
    signal.aborted = true;
    return;
  }
  signal = { aborted: false };
  const jobId = msg.jobId;
  try {
    const outcome = await execute(msg, signal, (p) => ctx.postMessage({ kind: "progress", jobId, progress: p }));
    ctx.postMessage({ kind: "done", jobId, outcome });
  } catch (err) {
    ctx.postMessage({ kind: "error", jobId, message: err instanceof Error ? err.message : String(err) });
  }
};
