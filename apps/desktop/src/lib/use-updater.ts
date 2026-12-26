import { useEffect, useRef, useState } from "react";
import { check, type DownloadEvent, type Update } from "@tauri-apps/plugin-updater";
import { invoke } from "@tauri-apps/api/core";
import { getVersion } from "@tauri-apps/api/app";
import { forgetSettledAttempts, recordInstallAttempt, retractInstallAttempt } from "./update-attempts";

/** Save the window's size and place now: the Windows installer ends Helios
 * inside the install call, before the save at exit (window_place.rs, not the
 * plugin's own command: that one can lock the window up, see there). Never
 * holds the update up for more than a moment. */
async function keepWindowPlace(): Promise<void> {
  try {
    await Promise.race([
      invoke("keep_window_place"),
      new Promise((done) => setTimeout(done, 500)),
    ]);
  } catch {
    // Best effort: the place is only a convenience.
  }
}

/** Lifecycle of the update checker, surfaced to the UI as a discriminated
 *  union so the header pill can pattern-match. */
export type UpdaterState =
  | { kind: "checking" }
  | { kind: "up_to_date";  current: string }
  | { kind: "available";   update: UpdaterAvailable }
  /** `waiting`: all of it is here, and it installs once nothing is busy. */
  | { kind: "downloading"; update: UpdaterAvailable; downloaded: number; total: number | null; waiting?: boolean }
  | { kind: "installing";  update: UpdaterAvailable }
  /** New bundle is on disk but we couldn't restart the app for the user; they
   *  must relaunch Helios by hand. NOT an error — the update did land. */
  | { kind: "installed";   version: string }
  | { kind: "offline";     error: string };

export interface UpdaterAvailable {
  version: string;
  currentVersion: string;
  notes: string | null;
  date: string | null;
  /** Tauri's Update handle; not exposed to UI. */
  _handle: Update;
}

export interface UpdaterApi {
  state: UpdaterState;
  /** Re-run the manifest check; transitions through `checking`. */
  recheck: () => void;
  /**
   * Check without the pill saying so. For the timer, the release broadcast
   * and the network coming back: only a found update changes what is shown,
   * and a failure leaves the last answer standing rather than flipping the
   * pill to "offline" on one dropped request. Does nothing unless the last
   * answer was "up to date" or "offline" -- never in the middle of an update.
   */
  backgroundCheck: () => void;
  /**
   * Download + install + relaunch. Only valid when state.kind === 'available'.
   * With `free`, it downloads first and installs once `free()` says nothing
   * would be lost: a download takes long enough to start something new.
   * Called again while it waits for that, it stops waiting.
   */
  installAndRelaunch: (free?: () => boolean) => Promise<void>;
}

/**
 * How often a running Helios looks for a release on its own.
 *
 * It used to look once, three seconds after launch. A copy left open on a
 * rig or a shop PC for a week never looked again, so the team ended up on
 * releases from several versions ago with the auto-install sitting idle,
 * because it only ever acts on an update the check has found. The manifest
 * is one small static file on GitHub's release CDN, so every five minutes
 * costs nothing; the realtime broadcast at publish time (see
 * `useHeliosReleaseSignal`) makes it near-instant when that is connected.
 */
export const BACKGROUND_CHECK_MS = 5 * 60 * 1000;

/** At most ~4 download-progress renders a second. */
const PROGRESS_THROTTLE_MS = 250;

/** Busy work has gaps (one upload ends, the next begins): free for this many seconds. */
const FREE_FOR_S = 3;

export function useUpdater(): UpdaterApi {
  const [state, setState] = useState<UpdaterState>({ kind: "checking" });
  // Tracks whether a check is already in flight so manual rechecks during an
  // initial check don't fire twice. Refs (not state) so toggling doesn't
  // re-render the consumer.
  const checkingRef = useRef(false);
  const stateRef = useRef(state);
  stateRef.current = state;

  const runCheck = async (quiet = false) => {
    if (checkingRef.current) return;
    // Background checks never interrupt: an update found, downloading or
    // installing has the stage, and so does a check the user asked for.
    if (quiet && stateRef.current.kind !== "up_to_date" && stateRef.current.kind !== "offline") return;
    checkingRef.current = true;
    if (!quiet) setState({ kind: "checking" });
    try {
      const update = await check();
      // Tidy the install-attempt records (see update-attempts.ts) against the
      // version we're actually running: a landed update's record goes away.
      forgetSettledAttempts(update ? update.currentVersion : await getCurrentVersionSafe());
      if (update) {
        setState({
          kind: "available",
          update: {
            version: update.version,
            currentVersion: update.currentVersion,
            notes: update.body ?? null,
            date: update.date ?? null,
            _handle: update,
          },
        });
      } else if (!quiet || stateRef.current.kind === "offline") {
        // `check()` returns null when the app is already on the latest version.
        // We still want to surface the current version in the UI.
        const currentVersion = await getCurrentVersionSafe();
        setState({ kind: "up_to_date", current: currentVersion });
      }
    } catch (e) {
      if (!quiet) setState({ kind: "offline", error: String(e) });
    } finally {
      checkingRef.current = false;
    }
  };

  // Auto-check ~3s after mount so the splash isn't blocked on a network call.
  useEffect(() => {
    const handle = setTimeout(() => void runCheck(), 3000);
    return () => clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // And then keep looking: on a timer, and the moment the network comes back
  // (a laptop that slept through a release checks as soon as it wakes up).
  useEffect(() => {
    const tick = setInterval(() => void runCheck(true), BACKGROUND_CHECK_MS);
    const online = () => void runCheck(true);
    window.addEventListener("online", online);
    return () => {
      clearInterval(tick);
      window.removeEventListener("online", online);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Set while a downloaded update waits: ends the wait.
  const goNowRef = useRef<(() => void) | null>(null);
  const installAndRelaunch = async (free?: () => boolean) => {
    if (goNowRef.current) return goNowRef.current();
    if (state.kind !== "available") return;
    const handle = state.update._handle;
    let downloaded = 0;
    let total: number | null = null;
    let lastProgressAt = 0;
    setState({ kind: "downloading", update: state.update, downloaded, total });
    const onEvent = (event: DownloadEvent) => {
      // Tauri emits "Started" → many "Progress" → "Finished".
      if (event.event === "Started") {
        total = event.data.contentLength ?? null;
        setState({ kind: "downloading", update: state.update, downloaded, total });
      } else if (event.event === "Progress") {
        downloaded += event.data.chunkLength;
        // Tauri reports every network chunk -- hundreds a second on a fast
        // link -- and each setState re-rendered the Shell. The bar only
        // needs a few frames a second.
        const now = Date.now();
        if (now - lastProgressAt < PROGRESS_THROTTLE_MS) return;
        lastProgressAt = now;
        setState({ kind: "downloading", update: state.update, downloaded, total });
      } else if (event.event === "Finished" && !free) {
        setState({ kind: "installing", update: state.update });
      }
    };
    // Record the hand-off BEFORE it happens: on Windows downloadAndInstall
    // launches the installer and exits Helios mid-call, so nothing after it
    // runs. If Helios comes back still on this version, the install didn't
    // land, and auto-update stops retrying it (update-attempts.ts).
    const { version: target, currentVersion: from } = state.update;
    let recorded = false;
    const record = async () => {
      recorded = true;
      recordInstallAttempt(target, from);
      await keepWindowPlace();
    };
    try {
      if (free) {
        await handle.download(onEvent);
        // Always the whole wait: between two files of one check-in nothing is busy for an instant.
        setState({ kind: "downloading", update: state.update, downloaded, total, waiting: true });
        await new Promise<void>((done) => {
          let freeFor = 0;
          const end = () => {
            clearInterval(tick);
            goNowRef.current = null;
            done();
          };
          const tick = setInterval(() => {
            freeFor = free() ? freeFor + 1 : 0;
            if (freeFor >= FREE_FOR_S) end();
          }, 1000);
          goNowRef.current = end;
        });
        setState({ kind: "installing", update: state.update });
        await record();
        await handle.install();
      } else {
        await record();
        await handle.downloadAndInstall(onEvent);
      }
      // Once the install resolves the new bundle is in place. Use
      // our custom restart command on macOS — it strips quarantine, uses
      // `open -na` for proper LaunchServices registration, and sleeps
      // before exiting so the new app actually appears in the foreground.
      // Tauri's plugin-process `relaunch()` races with macOS LaunchServices
      // and frequently produces a "ghost launch" where the old window
      // disappears but the new one never shows.
      try {
        await invoke("helios_relaunch");
      } catch {
        // The restart failed (e.g. an older build that predates the command).
        // There is no fallback: tauri-plugin-process isn't bundled, so calling
        // its relaunch() would just throw "plugin process not found" and land
        // the user on a false "offline" error. The new bundle IS installed, so
        // say exactly that and ask for a manual restart.
        setState({ kind: "installed", version: state.update.version });
      }
    } catch (e) {
      // The download or signature check failed, so Helios never quit and
      // nothing was installed: that wasn't an install that didn't land.
      if (recorded) retractInstallAttempt(target, from);
      setState({ kind: "offline", error: String(e) });
    }
  };

  return {
    state,
    recheck: () => void runCheck(),
    backgroundCheck: () => void runCheck(true),
    installAndRelaunch,
  };
}

async function getCurrentVersionSafe(): Promise<string> {
  try {
    return await getVersion();
  } catch { return ""; }
}
