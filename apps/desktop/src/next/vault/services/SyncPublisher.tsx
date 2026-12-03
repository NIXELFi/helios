/** The toolbar's sync button and the bell's Vault part. */
import { useMemo } from "react";
import { usePublishSync, type SyncStatus } from "../../shell";
import { useRuns } from "./jobs";
import { useVaultServices, useVaultSync } from "./store";
import { useNoticeList } from "./notices";
import { SyncPanel } from "./SyncPanel";

export function SyncPublisher() {
  const v = useVaultServices();
  const sync = useVaultSync();
  const runs = useRuns();
  const notices = useNoticeList();
  const st = sync?.status;

  const status = useMemo<SyncStatus | null>(() => {
    if (!v || v.access.status !== "member" || !v.vaultId) return null;
    const panel = (close: () => void) => <SyncPanel close={close} />;
    // New files waiting for a yes need somebody to look.
    const attention = notices.some((n) => n.attention) || !!v.autoAdd.held;
    const active = runs.find((r) => r.phase !== "done");
    const make = (state: SyncStatus["state"]): SyncStatus => ({ state, panel, attention });
    if (v.offlineSince) return make({ kind: "offline", since: v.offlineSince });
    if (active) return make({ kind: "moving", done: active.progress?.done ?? 0, total: active.ids.length, text: `${active.progress?.done ?? 0} of ${active.ids.length}` });
    if (st?.busy && st.totalTasks > 0) return make({ kind: "moving", done: st.completedTasks, total: st.totalTasks, text: `${st.completedTasks} of ${st.totalTasks}` });
    const bad = v.filesError ?? v.foldersError ?? v.locksError;
    if (bad === "Asking the vault again") return make({ kind: "asking" });
    if (bad) return make({ kind: "problem", text: "The vault answered with an error" });
    if (v.rootMissing) return make({ kind: "problem", text: "The Helios folder cannot be reached" });
    if (st?.pausedOverBudget) return make({ kind: "paused", reason: "Getting files is paused: far more than usual today" });
    if (v.locks === null) return make({ kind: "asking" });
    if (v.mode === "auto" && !v.vaultPath) return make({ kind: "paused", reason: "No Helios folder is chosen" });
    if (st && st.lastFailed > 0) return make({ kind: "problem", text: `${st.lastFailed} did not arrive` });
    if (v.lookups.failed > 0) return make({ kind: "problem", text: `${v.lookups.failed} could not be looked up` });
    // Below every problem: a failed Get matters more than a question.
    if (v.autoAdd.held) return make({ kind: "paused", reason: v.autoAdd.held.count === 1 ? "A new file waits to be added" : `${v.autoAdd.held.count} new files wait to be added` });
    return make({ kind: "idle", at: v.mode === "auto" ? (st?.lastRunAt ? new Date(st.lastRunAt) : null) : v.loadedAt });
  }, [v, st, runs, notices]);
  usePublishSync(status);
  return null;
}
