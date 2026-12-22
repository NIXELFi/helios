import type { SimRun } from "../api";

/**
 * Everything, local and shared, by run id. The local copy wins: it has the files
 * behind it. Unless its telemetry is missing (an import that was cut off) and the
 * team has it: then the shared one is shown, and opening it fetches the lap again.
 */
export function mergeRuns(local: readonly SimRun[], shared: readonly SimRun[]): SimRun[] {
  const byId = new Map(shared.map((r) => [r.runId, r]));
  for (const r of local) if (r.telemetryBytes > 0 || !byId.get(r.runId)?.telemetryObject) byId.set(r.runId, r);
  return [...byId.values()];
}
