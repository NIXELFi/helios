/* What can be done with a run, with the reason when it cannot. One list for menus, keys and buttons. */
import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { hasTelemetry, simDeleteRun, simReadRun, type SimManifest, type SimRun } from "../../modules/sim/api";
import { bestWatchable, boardStanding, ghostCandidates, leaderWatchable } from "../../modules/sim/lib/leaderboard";
import { deleteReach } from "../../modules/sim/lib/reach";
import { isPending } from "../../modules/sim/components/pending";
import { ConfirmDialog, OS, plainError, type MenuItem } from "../kit";
import { useHub, best } from "./hub";
import { time, who, whose } from "./words";

export function useManifest(run: SimRun | null): { manifest: SimManifest | null; error: string | null } {
  const [s, set] = useState<{ id: string; manifest: SimManifest | null; error: string | null }>({ id: "", manifest: null, error: null });
  const id = run && !run.remote ? run.runId : null;
  useEffect(() => {
    if (!id) return;
    let off = false;
    simReadRun(id).then((d) => !off && set({ id, manifest: d.manifest, error: null })).catch((e) => !off && set({ id, manifest: null, error: e instanceof Error ? e.message : String(e) }));
    return () => { off = true; };
  }, [id]);
  return s.id === id ? { manifest: s.manifest, error: s.error } : { manifest: null, error: null };
}

export function useRunActions(run: SimRun | null) {
  const hub = useHub();
  const { c, driver, isMe } = hub;
  const all = c.allRuns;
  const standing = useMemo(() => (run ? boardStanding([...all], run) : null), [all, run]);
  const myBest = useMemo(() => (run && driver ? bestWatchable([...all], run, driver.id) : null), [all, run, driver]);
  const leader = useMemo(() => (run ? leaderWatchable([...all], run) : null), [all, run]);
  const ghosts = useMemo(() => (run ? ghostCandidates([...all], run, driver?.id ?? run.driverId) : []), [all, run, driver]);
  const busy = run ? isPending(c.pending, run.runId) : false;
  const { manifest, error: fileError } = useManifest(run);
  // Its folder is in the list, its file is not: nothing can be opened from it.
  const gone = !!run && !run.remote && fileError !== null && plainError(fileError) === "Its file is not on this computer.";
  const noLap = !run ? "No run" : gone ? "This run's file is not on this computer" : hasTelemetry(run) ? null : run.remote ? `${who(run, isMe) === "you" ? "You" : who(run, isMe)} shared the time, not the lap` : "This run has no log";
  const simWhy = c.update.installing ? "The simulator is being updated" : c.status && !c.status.exePath ? "The simulator is not on this computer" : !c.status ? "Reading" : null;
  const watchWhy = noLap ?? simWhy;
  const driveWhy = (r: SimRun | null): string | null => (!r ? "No lap to drive against" : best(r) === null ? "There is no time to drive against" : !hasTelemetry(r) ? `${isMe(r.driverId) ? "Your" : whose(r, isMe)} lap is not kept, only its time` : !driver ? "Sign in to drive" : simWhy);

  const compareWith = (r: SimRun, tag: string): MenuItem => ({ label: `${isMe(r.driverId) ? "Your" : whose(r, isMe)} ${time(best(r))}`, run: () => run && c.compareRuns(run, r, tag) });
  const compare: MenuItem[] = run && !noLap ? [
    myBest && myBest.runId !== run.runId && compareWith(myBest, "my PB"),
    leader && leader.runId !== run.runId && leader.runId !== myBest?.runId && compareWith(leader, "leader"),
    ...ghosts.filter((g) => g.runId !== myBest?.runId && g.runId !== leader?.runId).slice(0, 8).map((g) => compareWith(g, "")),
  ].filter(Boolean) as MenuItem[] : [];
  const drive: MenuItem[] = run ? [
    { label: `This lap, ${time(best(run))}`, why: driveWhy(run), run: () => c.chase(run) },
    { label: myBest ? `Your best, ${time(best(myBest))}` : "Your best", why: driveWhy(myBest), run: () => myBest && c.chase(myBest) },
    { label: leader ? `The record, ${time(best(leader))}` : "The record", why: driveWhy(leader), run: () => leader && c.chase(leader) },
  ] : [];
  const canDelete = !!run && (!run.remote || isMe(run.driverId));
  const reveal = useCallback(() => {
    if (!run || run.remote) return;
    invoke("reveal_in_explorer", { path: run.dir }).catch((e) => hub.note.show({ text: `The folder did not open. ${e instanceof Error ? e.message : String(e)}`, tone: "error" }));
  }, [run, hub.note]);

  const menu = (del: () => void): MenuItem[] => run ? [
    { label: "Open run", keys: "Enter", run: () => hub.go({ at: "run", run: run.runId }) },
    { label: "Open in Logs", why: noLap, run: () => c.openInLogs(run) },
    { label: "Compare in Logs with", items: compare.length ? compare : [{ label: "Nothing to compare with", why: "No other lap is kept on this board" }] },
    "-",
    { label: "Watch replay", why: watchWhy, run: () => c.replay(run.runId, null) },
    { label: "Watch against", items: ghosts.length ? ghosts.slice(0, 12).map((g) => ({ label: `${isMe(g.driverId) ? "Your" : whose(g, isMe)} ${time(best(g))}`, why: watchWhy, run: () => c.replay(run.runId, g.runId) })) : [{ label: "Nobody", why: "No other lap is kept on this board" }] },
    { label: "Drive against", items: drive },
    "-",
    { label: OS === "win" ? "Show in File Explorer" : "Show in Finder", why: run.remote ? "It is not on this computer" : null, run: reveal },
    { label: "Delete...", why: canDelete ? null : "Only its driver can take it down", run: del },
  ] : [];
  return { manifest, fileError, gone, standing, myBest, leader, ghosts, busy, noLap, simWhy, watchWhy, driveWhy, compare, drive, menu, reveal, canDelete, pendingIs: (a: "replay" | "logs" | "chase" | "compare") => !!run && isPending(c.pending, run.runId, a) };
}

/** Cannot be undone, so it asks, and says exactly how far it reaches. */
export function DeleteRun({ run, onClose, onGone }: { run: SimRun; onClose: () => void; onGone?: () => void }) {
  const hub = useHub();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      if (!run.remote) await simDeleteRun(run.runId);
      hub.c.removed(run.runId);
      onGone?.();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  return (
    <ConfirmDialog title="Delete this run?" confirm="Delete run" cancel="Keep it" destructive busy={busy} error={error && <>It was not deleted. {error}</>} onConfirm={() => void go()} onClose={onClose} list={[`${run.driver}, ${run.trackName}, ${time(best(run)) || "no time"}`]}>
      <p>{deleteReach(run, hub.driver?.id ?? null).replace("this machine", "this computer")}</p>
    </ConfirmDialog>
  );
}
