/* Everything the Sim module does, apart from drawing it: the archive on this
 * disk, the team's copy, syncing the two, fetching a teammate's lap, and
 * starting the simulator. Both the classic home and the new one call this, and
 * only one of them is ever mounted. Moved out of SimHome unchanged. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import type { useHeliosAuth } from "../../../auth/AuthShell";
import { requestOpenInLogs } from "../../../lib/open-in-logs";
import { readLaunchPrefs } from "./launchForm";
import { useSimAutoUpdate } from "../components/useSimAutoUpdate";
import { runsInSession, type SessionWindow } from "../components/SessionSummary";
import type { SyncState } from "../components/SyncPill";
import type { Pending, PendingAction } from "../components/pending";
import { deleteSharedRun, fetchSharedRuns, fetchSharedTelemetry, pushRuns, telemetryToKeep } from "../lib/share";
import { simError, simInfo } from "../lib/toast";
import { readRunTelemetry, simImportRun, simLaunch, simListRuns, simStatus, simTelemetryPath,
  fmtTime, runBest,
  type SimManifest, type SimRun, type SimStatus, type VehicleModel,
  TRACKS, VEHICLE_MODELS, isTrackId, trackName, vehicleModelOf,
} from "../api";
import { courseName, sectorWindowS, type SectorComparison } from "../lib/leaderboard";

export interface SimCenterOptions {
  active: boolean;
  client: ReturnType<typeof useHeliosAuth>["client"];
  driver: { id: string; name: string } | null;
  /** A simulator Helios launched has closed and its runs are in the list. */
  onSession?: () => void;
  /** Between a driver and the course in the names Logs gives the laps. */
  labelJoin?: string;
}

export function useSimCenter({ active, client, driver, onSession, labelJoin = " \u2014 " }: SimCenterOptions) {
  const onSessionRef = useRef(onSession);
  onSessionRef.current = onSession;
  /** The archive has been read at least once: before that, no runs is not empty. */
  const [everRead, setEverRead] = useState(false);
  /** Why the last reading of the archive failed, until one succeeds. */
  const [archiveError, setArchiveError] = useState<string | null>(null);
  /** Why this machine's runs did not reach the team, until a sync succeeds. */
  const [shareError, setShareError] = useState<string | null>(null);
  const [status, setStatus] = useState<SimStatus | null>(null);
  /**
   * The simulator is kept on the feed's build without anybody asking. Owned
   * here rather than by the Launch tab, because the default tab is Runs and
   * an update that only happened on a tab nobody opened is an update that
   * never happened.
   */
  const update = useSimAutoUpdate(status, setStatus);
  /** What is on this machine's disk. */
  const [runs, setRuns] = useState<SimRun[]>([]);
  /** What the rest of the team has shared. Empty when signed out. */
  const [shared, setShared] = useState<SimRun[]>([]);
  /** Where the team's half stands, for the header pill. See `SyncPill`. */
  const [sync, setSync] = useState<SyncState>(() => (client && driver ? { kind: "syncing", at: null } : { kind: "signed-out" }));
  /** "Fetching Jordan's lap…" while a shared run is being brought here. */
  const [fetching, setFetching] = useState<string | null>(null);
  /** The button waiting on that, so it can say so. */
  const [pending, setPending] = useState<Pending | null>(null);
  const [loading, setLoading] = useState(true);
  /** Set when a simulator Helios launched has just exited; drives the summary. */
  const [session, setSession] = useState<SessionWindow | null>(null);
  /** What the simulator Helios started is doing, until it exits. */
  const [running, setRunning] = useState<string | null>(null);

  // Every refresh takes a ticket; only the newest one may write. Without it
  // the 6-second poll resurrects a run the user has just deleted -- the request
  // went out before the delete, lands after it, and puts the row back with a
  // run id that no longer exists on disk.
  const seq = useRef(0);
  // The archive read fails the same way every six seconds when it fails at
  // all. Said once per distinct failure, not once per poll -- and the toast
  // stays up after a later poll succeeds, which is the point: it used to be a
  // header line the next good poll erased before anyone had read it.
  const lastRefreshError = useRef<string | null>(null);
  const refresh = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const [s, list] = await Promise.all([simStatus(), simListRuns()]);
      if (mine !== seq.current) return;
      setStatus(s);
      setRuns(list);
      lastRefreshError.current = null;
      setEverRead(true);
      setArchiveError(null);
    } catch (e) {
      if (mine !== seq.current) return;
      const msg = `Could not read the run archive: ${e instanceof Error ? e.message : String(e)}`;
      setArchiveError(e instanceof Error ? e.message : String(e));
      if (lastRefreshError.current !== msg) {
        lastRefreshError.current = msg;
        simError(msg);
      }
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, []);

  /**
   * Read the team's runs, and push the ones this machine has that it has not.
   *
   * Deliberately separate from `refresh`, which reads a directory and must
   * stay instant and never fail because a rig is offline. This half is the
   * network, and everything it does is optional: signed out, or with no
   * connection, the module carries on showing what is on this disk -- and the
   * header pill says that is what it is doing.
   */
  const syncShared = useCallback(async (local: SimRun[]) => {
    if (!client || !driver) { setShared([]); setSync({ kind: "signed-out" }); return; }
    setSync((s) => ({ kind: "syncing", at: s.kind === "ok" || s.kind === "syncing" || s.kind === "offline" ? s.at : null }));
    try {
      const theirs = await fetchSharedRuns(client);
      setShared(theirs);
      setSync({ kind: "ok", at: Date.now() });
      const res = await pushRuns(client, driver.id, local, async (run) => {
        // Read straight off disk. The telemetry never passes through the
        // simulator or a temp copy; it is the file that was recorded.
        const text = await readRunTelemetry(run.runId);
        return text == null ? null : new TextEncoder().encode(text);
      }, theirs);
      if (res.pushed || res.telemetryPushed) {
        const again = await fetchSharedRuns(client);
        setShared(again);
      }
      // Reading worked, so the board is live; sharing this machine's runs did
      // not. Said once, and left up: a run that never reached the team is
      // exactly the thing a driver would not otherwise find out about.
      setShareError(res.error ?? null);
      if (res.error) simError(`Could not share this machine's runs with the team: ${res.error}`);
    } catch (e) {
      // Offline at a test day is the normal state of a rig, not an error: the
      // pill says so, and the reason is on its tooltip.
      setSync((s) => ({
        kind: "offline",
        at: s.kind === "ok" || s.kind === "syncing" || s.kind === "offline" ? s.at : null,
        message: e instanceof Error ? e.message : String(e),
      }));
    }
  }, [client, driver]);

  /**
   * WHEN to sync.
   *
   * Not on every listing. `refresh` hands back a fresh array every six
   * seconds whether or not anything changed, and syncing on the array's
   * identity meant a whole-table read, a per-user read and possibly a
   * fifty-row upsert every six seconds per open client -- two hundred
   * whole-table selects a minute across twenty of them. Worse, one row the
   * server will not take (a manifest whose `startedAt` does not parse as a
   * timestamp, say) failed the whole batch every six seconds, and nothing
   * ever pushed for anyone.
   *
   * So: on sign-in, and when the SET of local run ids changes. A run being
   * written or deleted is what changes the listing, and the ids are what say
   * so; the simulator exiting lands here through the run it wrote, and an
   * exit that wrote nothing has nothing to push.
   */
  const localIds = useMemo(() => runs.map((r) => r.runId).sort().join("\n"), [runs]);
  const runsRef = useRef(runs);
  runsRef.current = runs;
  // One at a time. Two syncs overlapping would both read the same rows and
  // both decide to push them; a request that lands mid-sync runs once more
  // afterwards rather than alongside.
  const syncing = useRef(false);
  const syncAgain = useRef(false);
  const requestSync = useCallback(() => {
    if (syncing.current) { syncAgain.current = true; return; }
    syncing.current = true;
    void (async () => {
      do {
        syncAgain.current = false;
        await syncShared(runsRef.current);
      } while (syncAgain.current);
      syncing.current = false;
    })();
  }, [syncShared]);

  // `requestSync` changes identity with `syncShared`, which changes with the
  // signed-in account: that is the sign-in trigger. Waits for the first
  // listing, because pushing runs that have not been listed yet would be
  // pushing nothing.
  useEffect(() => {
    if (loading) return;
    requestSync();
  }, [loading, localIds, requestSync]);

  // The board stays live for somebody only watching it, without the write
  // half: a teammate's new time is a row they pushed, and reading the table
  // once a minute is cheap where syncing it every six seconds was not.
  useEffect(() => {
    if (!active || !client || !driver) return;
    const id = window.setInterval(() => {
      fetchSharedRuns(client)
        .then((theirs) => { setShared(theirs); setSync({ kind: "ok", at: Date.now() }); })
        .catch((e) => {
          setSync((s) => ({
            kind: "offline",
            at: s.kind === "ok" || s.kind === "syncing" || s.kind === "offline" ? s.at : null,
            message: e instanceof Error ? e.message : String(e),
          }));
        });
    }, 60_000);
    return () => window.clearInterval(id);
  }, [active, client, driver]);

  /**
   * Everything, local and shared, with the local copy winning.
   *
   * By run id, and local first on purpose: the same run is on this disk AND
   * in the team archive once it has been pushed, and the local one is the one
   * with files behind it -- it can be replayed and opened in Logs, and its
   * shared twin cannot.
   */
  /** The merged list, for callbacks that must not close over a stale copy. */
  const allRunsRef = useRef<SimRun[]>([]);
  const allRuns = useMemo(() => {
    const byId = new Map<string, SimRun>();
    for (const r of shared) byId.set(r.runId, r);
    for (const r of runs) byId.set(r.runId, r);
    const merged = [...byId.values()];
    allRunsRef.current = merged;
    return merged;
  }, [runs, shared]);

  useEffect(() => { void refresh(); }, [refresh]);

  // Poll only while this module is on screen. A run finishing in the
  // simulator should show up here on its own, but a hidden module has no
  // business reading a directory every few seconds.
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => { void refresh(); }, 6000);
    return () => window.clearInterval(id);
  }, [active, refresh]);

  // Nothing launches while the executable is being replaced.
  const canReplay = !!status?.exePath && !update.installing;

  /**
   * Which of the signed-in driver's runs currently have their lap (the
   * telemetry) in the team's copy, so a run can say whether it is one of
   * them. The same rule `pushRuns` prunes by, evaluated on the same list.
   */
  const sharedLapIds = useMemo(
    () => (driver ? telemetryToKeep(allRuns, driver.id) : new Set<string>()),
    [allRuns, driver],
  );

  /**
   * Run `fn` with the clicked button marked as working. One at a time: a
   * second click on anything while a fetch is in flight waits for nothing,
   * it simply does not start a second download.
   */
  const pendingRef = useRef<Pending | null>(null);
  const withPending = useCallback(async (runId: string, action: PendingAction, fn: () => Promise<void>) => {
    if (pendingRef.current) return;
    pendingRef.current = { runId, action };
    setPending(pendingRef.current);
    try {
      await fn();
    } finally {
      pendingRef.current = null;
      setPending(null);
    }
  }, []);

  /**
   * Bring a shared run onto this machine so it can be opened.
   *
   * The simulator replays a DIRECTORY and Logs reads a FILE; a teammate's run
   * is a row and a storage object. Rather than teach either of them about the
   * network, the run is written into the local archive once and is then an
   * ordinary run -- replayable, openable, deletable, indistinguishable from
   * one driven here. Returns false when there is nothing to fetch, which is
   * most runs: only a personal best carries its telemetry.
   */
  const materialise = useCallback(async (run: SimRun): Promise<boolean> => {
    if (!run.remote) return true;
    if (!client) { simError("Sign in to Helios to open a shared run."); return false; }
    if (!run.telemetryObject) {
      simError(`${run.driver} shared that run's time but not the lap itself.`);
      return false;
    }
    try {
      setFetching(`Fetching ${run.driver}'s lap…`);
      const csv = await fetchSharedTelemetry(client, run);
      // The manifest the simulator will read back. Rebuilt from the row
      // rather than shared as a blob: the row IS the manifest's fields, and
      // storing it twice is how the two come to disagree.
      await simImportRun(run.runId, {
        ...run,
        dir: undefined,
        telemetryPath: undefined,
        telemetryBytes: undefined,
        remote: undefined,
      } as unknown as SimManifest, csv);
      await refresh();
      return true;
    } catch (e) {
      simError(`Could not fetch ${run.driver}'s lap: ${e instanceof Error ? e.message : String(e)}`);
      return false;
    } finally {
      setFetching(null);
    }
  }, [client, refresh]);

  /** A run's local telemetry path, asking the backend when it has only just
   *  been fetched and this render's listing has not caught up. */
  const localPath = useCallback(
    (run: SimRun): Promise<string> =>
      run.remote ? simTelemetryPath(run.runId) : Promise.resolve(run.telemetryPath),
    [],
  );

  /**
   * Open a replay, and its ghost, bringing BOTH onto this machine first.
   *
   * The simulator reads the ghost out of the runs directory exactly as it
   * reads the replay. Only the replay used to be fetched, so a teammate's lap
   * offered as a ghost launched into "GHOST NOT LOADED": the id was on the
   * command line and nothing was on disk behind it. A ghost that cannot be
   * fetched now drops out and the replay opens without it -- the reason is
   * already on screen from `materialise`.
   */
  const launchReplay = useCallback(async (req: {
    replay: string; ghost?: string | null; replayLap?: number | null; ghostLap?: number | null; sector?: number | null;
  }) => {
    const find = (id: string) => allRunsRef.current.find((r) => r.runId === id);
    await withPending(req.replay, "replay", async () => {
      const run = find(req.replay);
      if (run && !(await materialise(run))) return;
      let ghost = req.ghost ?? null;
      const g = ghost ? find(ghost) : undefined;
      if (ghost && g && !(await materialise(g))) ghost = null;
      try {
        await simLaunch({
          replay: req.replay,
          ghost: ghost ?? undefined,
          replayLap: req.replayLap ?? undefined,
          ghostLap: ghost ? req.ghostLap ?? undefined : undefined,
          sector: req.replayLap != null ? req.sector ?? undefined : undefined,
        });
        if (run) simInfo(`Opening the replay of ${run.driver}'s ${trackName(run.track)} run${g && ghost ? `, ${g.driver} as the ghost` : ""}`, "info");
      } catch (e) {
        simError(e);
      }
    });
  }, [materialise, withPending]);

  const replay = useCallback((runId: string, ghostId: string | null) => {
    void launchReplay({ replay: runId, ghost: ghostId });
  }, [launchReplay]);

  /** Watch a sector: its lap, starting at the sector, the driver's own lap as the ghost. */
  const watchSector = useCallback((c: SectorComparison) => {
    void launchReplay({
      replay: c.target.runId,
      replayLap: c.target.lap,
      ghost: c.against?.runId ?? null,
      ghostLap: c.against?.lap ?? null,
      sector: c.sector + 1,
    });
  }, [launchReplay]);

  /**
   * Open one lap, or two side by side, in Logs: `target` as Main and
   * `against` as Ref, in the lap-analysis workspace, optionally zoomed.
   *
   * Every "open in Logs" goes through here now. The runs table and the detail
   * panel used to send the path alone, so Logs opened the file and left the
   * user to find the lap; the sector compare already sent Main/Ref and the
   * workspace, and there is no reason one door into Logs should be better
   * furnished than another.
   */
  const openLaps = useCallback(async (
    target: { run: SimRun; lap: number | null; tag?: string },
    against: { run: SimRun; lap: number | null; tag?: string } | null,
    zoom?: (targetPath: string) => { path: string; startS: number; endS: number } | undefined,
  ) => {
    if (!(await materialise(target.run))) return;
    if (against && !(await materialise(against.run))) return;
    let targetPath: string, againstPath: string | null;
    try {
      [targetPath, againstPath] = await Promise.all([
        localPath(target.run),
        against ? localPath(against.run) : Promise.resolve(null),
      ]);
    } catch (e) {
      simError(e);
      return;
    }
    const lapTag = (lap: number | null) => (lap != null ? ` L${lap}` : "");
    const sameRun = againstPath == null || targetPath === againstPath;
    const paths = sameRun ? [targetPath] : [targetPath, againstPath!];
    const labels = sameRun
      ? [`${target.run.driver}${labelJoin}${target.run.trackName}`]
      : [
          `${target.run.driver}${lapTag(target.lap)}${labelJoin}${target.run.trackName}${target.tag ? ` (${target.tag})` : ""}`,
          `${against!.run.driver}${lapTag(against!.lap)}${labelJoin}${against!.run.trackName}${against!.tag ? ` (${against!.tag})` : ""}`,
        ];
    requestOpenInLogs(paths, undefined, {
      labels,
      selection: {
        main: target.lap != null ? { path: targetPath, lap: target.lap } : undefined,
        ref: against && againstPath && against.lap != null ? { path: againstPath, lap: against.lap } : undefined,
        zoom: zoom?.(targetPath),
        workspace: "lap-analysis",
      },
    });
  }, [materialise, localPath, labelJoin]);

  /**
   * Put a sector's lap and the driver's own side by side in Logs: the sector's
   * as Main, theirs as Ref, zoomed to the sector.
   */
  const compareSector = useCallback((c: SectorComparison) => {
    if (!c.against) return;
    const against = c.against;
    const find = (id: string) => allRunsRef.current.find((r) => r.runId === id);
    const target = find(c.target.runId);
    const mine = find(against.runId);
    if (!target || !mine) return;
    void withPending(target.runId, "compare", () => openLaps(
      { run: target, lap: c.target.lap, tag: `S${c.sector + 1}` },
      { run: mine, lap: against.lap, tag: "mine" },
      (targetPath) => {
        const win = sectorWindowS(target, c.target.lap, c.sector);
        return win ? { path: targetPath, startS: win.startS, endS: win.endS } : undefined;
      },
    ));
  }, [openLaps, withPending]);

  /** One run's best lap in Logs, as Main, in the lap-analysis workspace. */
  const openInLogs = useCallback((run: SimRun) => {
    void withPending(run.runId, "logs", () => openLaps({ run, lap: run.stats.bestLapNumber ?? null }, null));
  }, [openLaps, withPending]);

  /** Two runs' best laps in Logs: `run` as Main, `against` as Ref. */
  const compareRuns = useCallback((run: SimRun, against: SimRun, againstTag: string) => {
    void withPending(run.runId, "compare", () => openLaps(
      { run, lap: run.stats.bestLapNumber ?? null },
      { run: against, lap: against.stats.bestLapNumber ?? null, tag: againstTag },
    ));
  }, [openLaps, withPending]);

  /** Drive a course on a given car model, with the launcher's other
   *  settings -- the leaderboard's "Launch 4-wheel". */
  const launchCourse = useCallback((track: string, model: VehicleModel) => {
    if (!driver) { simError("Sign in to Helios to start a run."); return; }
    if (update.installing) { simError("The simulator is being updated; try again in a moment."); return; }
    const prefs = readLaunchPrefs();
    const course = isTrackId(track) ? track : TRACKS[0]!.id;
    const what = `${courseName(course)} · ${VEHICLE_MODELS.find((m) => m.id === model)?.name ?? "car"}`;
    void simLaunch({
      track: course,
      vehicleModel: model,
      profile: prefs.profile || undefined,
      driver: driver.name,
      driverId: driver.id,
      session: prefs.session || undefined,
      traction: prefs.traction,
      abs: prefs.abs,
      autoShift: prefs.autoShift,
      autostart: prefs.autostart,
      windowed: prefs.windowed,
      noRecord: !prefs.record,
    }).then(() => {
      simInfo(`Sent to simulator: ${what}`);
      setRunning(what);
    }).catch(simError);
  }, [driver, update.installing]);

  /**
   * Start a drive with this run's best lap as the live delta's reference.
   *
   * Everything else about the launch comes from whatever the Launch tab is
   * set to, so "drive against this lap" changes one thing and leaves the
   * driver's own course, controls and aids alone -- except the course and
   * the car, which have to be the ones the reference was set on or the
   * reference is nonsense.
   */
  const chase = useCallback((run: SimRun) => {
    if (!driver) { simError("Sign in to Helios to start a run."); return; }
    if (update.installing) { simError("The simulator is being updated; try again in a moment."); return; }
    // The launcher's own reader, not a second copy of it here.
    const prefs = readLaunchPrefs();
    // `run.track` comes off a manifest and can be anything -- a run whose
    // manifest had no track at all is listed as "unknown", and `as never`
    // walked that straight into `sim_launch`, which rejects it with an error
    // about a course nobody asked for. Fall back to the course the launcher
    // defaults to and let the driver pick.
    const track = isTrackId(run.track) ? run.track : TRACKS[0]!.id;
    const whose = run.driverId === driver.id ? "your" : `${run.driver}'s`;
    const what = `${courseName(track)} against ${whose} ${fmtTime(runBest(run))}`;
    void withPending(run.runId, "chase", async () => {
      // The simulator reads the reference out of the runs directory -- it
      // builds its time-at-distance table from the lap's telemetry -- so a
      // shared run has to be brought here first, exactly as a replay does.
      if (!(await materialise(run))) return;
      try {
        await simLaunch({
          track,
          profile: prefs.profile || undefined,
          driver: driver.name,
          driverId: driver.id,
          session: prefs.session || undefined,
          traction: prefs.traction,
          abs: prefs.abs,
          autoShift: prefs.autoShift,
          autostart: prefs.autostart,
          windowed: prefs.windowed,
          noRecord: !prefs.record,
          reference: run.runId,
          // Chasing a lap means driving the car it was set on.
          vehicleModel: vehicleModelOf(run),
        });
        simInfo(`Sent to simulator: ${what}`);
        setRunning(what);
      } catch (e) {
        simError(e);
      }
    });
  }, [driver, materialise, update.installing, withPending]);

  /**
   * The simulator Helios started has closed.
   *
   * Come back to Runs and say what happened. The driver's attention is already
   * on this window -- they just alt-tabbed into it -- and the one thing they
   * want to know is how the session went, not which tab they happened to leave
   * open twenty minutes ago.
   *
   * Mounted once and left listening: the module stays mounted when it is not
   * the visible one (that is how the Shell works), so a session that ends
   * while the user is in Logs still lands, and they find the summary waiting.
   */
  useEffect(() => {
    let stop: (() => void) | null = null;
    let cancelled = false;
    listen<{ startedAtMs: number; endedAtMs: number }>("sim://exited", (ev) => {
      const win = ev.payload;
      if (!win || typeof win.startedAtMs !== "number") return;
      // Whatever it was running, it is not any more.
      setRunning(null);
      // Re-read first: the last run is written as the window closes, so the
      // list in hand is one run out of date at exactly this moment.
      void refresh().then(() => {
        setSession({ startedAtMs: win.startedAtMs, endedAtMs: win.endedAtMs });
        onSessionRef.current?.();
      });
    })
      .then((un) => {
        if (cancelled) un();
        else stop = un;
      })
      .catch(() => { /* not in the desktop shell; there is nothing to listen to */ });
    return () => { cancelled = true; stop?.(); };
  }, [refresh]);

  const sessionRuns = useMemo(
    () => (session ? runsInSession(runs, session) : []),
    [runs, session],
  );

  /** A run is gone from this disk: drop it here and, when it is the driver's own, from the team's copy. */
  const removed = useCallback((id: string) => {
    // Invalidate any refresh already in flight, so its older listing
    // cannot put this row back.
    seq.current += 1;
    const run = allRunsRef.current.find((r) => r.runId === id);
    setRuns((prev) => prev.filter((r) => r.runId !== id));
    // And from the team's copy. Filtering only the local list left
    // the shared row in the merge, so the run came straight back
    // with a cloud icon, still ranked -- "Delete for good" had
    // meant "from this disk". A run of your own goes off the board
    // as well; anybody else's was never yours to take down.
    setShared((prev) => prev.filter((r) => r.runId !== id));
    if (client && driver && run?.driverId === driver.id) {
      deleteSharedRun(client, id).catch((e) => {
        simError(`Deleted here, but could not remove it from the team's board: ${e instanceof Error ? e.message : String(e)}`);
      });
    }
  }, [client, driver]);

  return {
    status, setStatus, update, runs, shared, sync, fetching, pending, loading, everRead, archiveError, shareError,
    session, setSession, running, setRunning, refresh, requestSync, allRuns, allRunsRef, canReplay, sharedLapIds,
    launchReplay, replay, watchSector, openInLogs, compareRuns, compareSector, launchCourse, chase, sessionRuns, removed,
  };
}
export type SimCenter = ReturnType<typeof useSimCenter>;
