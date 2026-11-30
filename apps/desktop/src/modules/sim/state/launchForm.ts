/* The launch form without its drawing: the settings as last left, what a launch
 * sends, finding the executable, and installing one. Moved out of LaunchPanel,
 * which re-exports it; the new look uses it directly. */
import { useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  GENERATED_EVENTS, VEHICLE_MODELS, fmtBytes, generatedTrackId, onSimInstallProgress, simAvailableBuild,
  simFeedPlatforms, simInstall, simLaunch, simSetExePath, simStatus, thisPlatform, trackName,
  type GeneratedEvent, type LaunchRequest, type SimBuild, type SimStatus, type TrackId, type VehicleModel,
} from "../api";
import { simInfo } from "../lib/toast";

const PREFS_KEY = "helios:sim:launch";

/**
 * What the course selector offers: a fixed course by id, or a generated one
 * by event -- `gen:autocross` -- whose seed lives in `seed` beside it. The
 * course id the simulator is launched with is put together at launch time,
 * so a driver who types a seed and changes their mind has changed nothing.
 */
export type CourseChoice = TrackId | `gen:${GeneratedEvent}`;

export const generatedChoice = (event: GeneratedEvent): CourseChoice => `gen:${event}`;
export function generatedEventOf(choice: string): GeneratedEvent | null {
  const ev = GENERATED_EVENTS.find((e) => generatedChoice(e.event) === choice);
  return ev ? ev.event : null;
}

/** The course id a launch would ask for. */
export function courseFor(prefs: Pick<LaunchPrefs, "track" | "seed">): TrackId {
  const event = generatedEventOf(prefs.track);
  return event ? generatedTrackId(event, prefs.seed) : (prefs.track as TrackId);
}

export interface LaunchPrefs {
  track: CourseChoice;
  /** Which car model: 2 the validated bicycle, 3 the 4-wheel beta. */
  vehicleModel: VehicleModel;
  /** The seed for a generated course. Kept even while a fixed course is
   *  chosen, so switching back and forth does not lose it. */
  seed: string;
  profile: string;
  session: string;
  traction: boolean;
  abs: boolean;
  autoShift: boolean;
  autostart: boolean;
  windowed: boolean;
  record: boolean;
}

const DEFAULTS: LaunchPrefs = {
  track: "autocross",
  vehicleModel: 2,
  seed: "",
  profile: "wheel",
  session: "",
  // Off by default because the real car has none of them, and a time set with
  // any of them on does not go on the board.
  traction: false,
  abs: false,
  autoShift: false,
  autostart: true,
  windowed: false,
  record: true,
};

/**
 * The launch settings, as last left.
 *
 * Exported because `useSimCenter.chase` starts a drive too, and used to re-read
 * and re-default this same key by hand -- two descriptions of one thing that
 * agreed only by coincidence.
 */
export function readLaunchPrefs(): LaunchPrefs {
  return readPrefs();
}

export function readPrefs(): LaunchPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULTS;
    return { ...DEFAULTS, ...(JSON.parse(raw) as Partial<LaunchPrefs>) };
  } catch {
    return DEFAULTS;
  }
}

export function writePrefs(p: LaunchPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  } catch {
    // ignore (private mode / quota)
  }
}

/** The form, its launch, and pointing Helios at an executable. */
export function useLaunchForm({ driver, onStatusChange, onLaunched }: {
  driver: { id: string; name: string } | null;
  onStatusChange: (s: SimStatus) => void;
  onLaunched: (what: string) => void;
}) {
  const [prefs, setPrefs] = useState<LaunchPrefs>(readPrefs);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function set<K extends keyof LaunchPrefs>(key: K, value: LaunchPrefs[K]) {
    setPrefs((p) => {
      const next = { ...p, [key]: value };
      writePrefs(next);
      return next;
    });
  }

  async function launch() {
    if (!driver) return;
    setBusy(true);
    setError(null);
    const track = courseFor(prefs);
    const req: LaunchRequest = {
      track,
      vehicleModel: prefs.vehicleModel,
      profile: prefs.profile,
      driver: driver.name,
      driverId: driver.id,
      session: prefs.session.trim() || undefined,
      traction: prefs.traction,
      abs: prefs.abs,
      autoShift: prefs.autoShift,
      autostart: prefs.autostart,
      windowed: prefs.windowed,
      noRecord: !prefs.record,
    };
    try {
      await simLaunch(req);
      // In words a driver uses. The process id it used to print is for
      // whoever is debugging the launcher, not for the person in the seat.
      const what = `${trackName(track)} · ${VEHICLE_MODELS.find((m) => m.id === prefs.vehicleModel)?.name ?? "car"}`;
      simInfo(`Sent to simulator: ${what}`);
      onLaunched(what);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function pickExe() {
    // Inside the try as well: the dialog itself can reject (no permission, no
    // window), and a rejection out here is an unhandled one that tells the
    // user nothing at all.
    let picked: unknown;
    try {
      picked = await openDialog({
        multiple: false,
        title: "Where is the simulator?",
        // Only Windows has one kind of executable. Elsewhere a filter hides them all.
        ...(thisPlatform() === "windows" ? { filters: [{ name: "Simulator", extensions: ["exe"] }] } : {}),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return;
    }
    if (typeof picked !== "string") return;
    try {
      onStatusChange(await simSetExePath(picked));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return { prefs, set, busy, error, setError, launch, pickExe };
}

/**
 * Ask the feed what it has, once.
 *
 * Shared by the not-installed panel and the update banner, because they used
 * NOT to be: the feed was only ever consulted when no simulator could be
 * found, so once you had one Helios never looked again and there was no way
 * to get a newer build except deleting the one you had. A fix published to
 * the feed could not reach anybody who had already installed.
 */
export function useAvailableBuild(enabled: boolean) {
  const [build, setBuild] = useState<SimBuild | null>(null);
  const [checking, setChecking] = useState(enabled);
  const [feedError, setFeedError] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setChecking(true);
    simAvailableBuild()
      .then((b) => { if (!cancelled) setBuild(b); })
      .catch((e) => { if (!cancelled) setFeedError(e instanceof Error ? e.message : String(e)); })
      .finally(() => { if (!cancelled) setChecking(false); });
    return () => { cancelled = true; };
  }, [enabled]);
  return { build, checking, feedError, setFeedError };
}

/**
 * Which platforms the feed offers -- asked only once it is known there is
 * nothing for this one, because that is the only time the answer changes
 * what the panel says.
 */
export function useFeedPlatforms(enabled: boolean) {
  const [offered, setOffered] = useState<string[] | null>(null);
  useEffect(() => {
    if (!enabled) { setOffered(null); return; }
    let cancelled = false;
    simFeedPlatforms()
      .then((p) => { if (!cancelled) setOffered(p); })
      .catch(() => { if (!cancelled) setOffered(null); });
    return () => { cancelled = true; };
  }, [enabled]);
  return offered;
}

/**
 * Download and install one build, with progress.
 *
 * Returns the click handler and what to put on the button, so the first-run
 * panel and the update banner behave identically -- including the progress,
 * which is the whole reason a 7 MB download does not look like a hang.
 */
export function useInstaller(onStatusChange: (s: SimStatus) => void, onError: (m: string | null) => void) {
  const [installing, setInstalling] = useState(false);
  const [got, setGot] = useState(0);

  async function install(build: SimBuild) {
    setInstalling(true);
    setGot(0);
    onError(null);
    const off = onSimInstallProgress((p) => setGot(p.bytes));
    try {
      await simInstall(build.version);
      onStatusChange(await simStatus());
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      off();
      setInstalling(false);
    }
  }

  const label = (build: SimBuild | null, idle: string) => {
    if (!installing) return idle;
    const pct = build?.bytes ? Math.min(100, (got / build.bytes) * 100) : null;
    return pct != null ? `Downloading… ${pct.toFixed(0)}%` : `Downloading… ${fmtBytes(got)}`;
  };
  const pct = (build: SimBuild | null) =>
    installing && build?.bytes ? Math.min(100, (got / build.bytes) * 100) : null;

  return { install, installing, label, pct };
}

