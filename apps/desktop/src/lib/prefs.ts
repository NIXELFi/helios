import { create } from "zustand";

/**
 * App-level preferences — one versioned blob under `helios:prefs`, per
 * machine (autostart, close behaviour and data folders are machine facts, so
 * nothing here syncs to the account). Read once at boot; every write goes
 * through `update()` so the store and localStorage never disagree.
 *
 * Add a field: extend `Prefs`, give it a default, and (if it isn't a plain
 * boolean/string that `sanitize` can validate structurally) extend
 * `sanitize`. Older blobs deep-merge over the defaults, so no migration is
 * needed for additive changes; bump `v` only for a breaking reshape.
 */

export const PREFS_KEY = "helios:prefs";
const PREFS_VERSION = 1;

/** Which interface the window draws. The new look is the default. */
export type UiPref = "classic" | "next";

/**
 * Rounds of "move everyone to the new look" this build has run. A stored blob
 * whose `uiRound` is below this was written before the switch, so its `ui`
 * is ignored once and becomes "next"; from then on the user's own choice
 * (classic included) stands. src/boot/boot.inline.js mirrors this rule: keep
 * the two in step.
 */
export const UI_ROUND = 1;
export type LandingPref = "pm" | "logs" | "last";
export type ThemePref = "system" | "dark" | "light";
export type NotificationSource = "vault" | "updates" | "agora";

export interface QuietHours {
  enabled: boolean;
  /** "HH:MM" 24 h, local time. */
  start: string;
  end: string;
}

export interface Prefs {
  /** Classic interface, or the new one. */
  ui: UiPref;
  /** The last `UI_ROUND` applied to this blob (see UI_ROUND). An older build
   *  that rewrites the blob drops it, so a later upgrade moves that machine
   *  to the new look once more. */
  uiRound: number;
  /** Dark (the Helios default), light, or follow the OS. */
  theme: ThemePref;
  /** Which module a signed-in launch opens on. */
  landing: LandingPref;
  /** Module the user was on last — what `landing: "last"` reopens. */
  lastModule: string | null;
  /** Close button hides to the tray (keeps the SOLIDWORKS bridge live) or quits. */
  closeToTray: boolean;
  /** Install + restart on its own when an update is found (after a short
   *  visible countdown) instead of waiting for the user to click Install. */
  autoUpdate: boolean;
  /** Minutes with nobody at the computer until the window goes almost black. 0: never. */
  dimAfter: number;
  /** Text size, in percent of normal: the whole window is zoomed (TEXT_SIZES). */
  textSize: number;
  notifications: {
    enabled: boolean;
    vault: boolean;
    updates: boolean;
    /** Agora: purchase requests, approvals, shipments and deliveries. */
    agora: boolean;
    quiet: QuietHours;
  };
}

export const DEFAULT_PREFS: Prefs = {
  ui: "next",
  uiRound: UI_ROUND,
  theme: "dark",
  landing: "pm",
  lastModule: null,
  closeToTray: true,
  autoUpdate: true,
  dimAfter: 0,
  textSize: 100,
  notifications: {
    enabled: true,
    vault: true,
    updates: true,
    agora: true,
    quiet: { enabled: false, start: "22:00", end: "07:00" },
  },
};

const LANDING: ReadonlySet<string> = new Set<LandingPref>(["pm", "logs", "last"]);
const THEMES: ReadonlySet<string> = new Set<ThemePref>(["system", "dark", "light"]);
/** Off, then minutes. */
export const DIM_AFTER: readonly number[] = [0, 1, 2, 5, 10, 15, 30, 60];
/** Text sizes offered, in percent. Ctrl+= and Ctrl+- step through them. */
export const TEXT_SIZES: readonly number[] = [90, 100, 110, 125, 150];
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

function bool(v: unknown, fallback: boolean): boolean {
  return typeof v === "boolean" ? v : fallback;
}

/** The look a stored blob asks for. A blob from before the current round
 *  moves to the new look once; after that, its own choice is kept. */
function uiOf(r: Record<string, unknown>): Pick<Prefs, "ui" | "uiRound"> {
  const round = typeof r.uiRound === "number" && Number.isFinite(r.uiRound) ? r.uiRound : 0;
  if (round < UI_ROUND) return { ui: "next", uiRound: UI_ROUND };
  return { ui: r.ui === "classic" ? "classic" : "next", uiRound: round };
}

/** Validate an untrusted (stored / partial) object into a full Prefs. */
export function sanitize(raw: unknown): Prefs {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const n = (r.notifications && typeof r.notifications === "object" ? r.notifications : {}) as Record<string, unknown>;
  const q = (n.quiet && typeof n.quiet === "object" ? n.quiet : {}) as Record<string, unknown>;
  const d = DEFAULT_PREFS;
  return {
    ...uiOf(r),
    theme: typeof r.theme === "string" && THEMES.has(r.theme) ? (r.theme as ThemePref) : d.theme,
    landing: typeof r.landing === "string" && LANDING.has(r.landing) ? (r.landing as LandingPref) : d.landing,
    lastModule: typeof r.lastModule === "string" ? r.lastModule : null,
    closeToTray: bool(r.closeToTray, d.closeToTray),
    autoUpdate: bool(r.autoUpdate, d.autoUpdate),
    dimAfter: DIM_AFTER.includes(r.dimAfter as number) ? (r.dimAfter as number) : d.dimAfter,
    textSize: TEXT_SIZES.includes(r.textSize as number) ? (r.textSize as number) : d.textSize,
    notifications: {
      enabled: bool(n.enabled, d.notifications.enabled),
      vault: bool(n.vault, d.notifications.vault),
      updates: bool(n.updates, d.notifications.updates),
      agora: bool(n.agora, d.notifications.agora),
      quiet: {
        enabled: bool(q.enabled, d.notifications.quiet.enabled),
        start: typeof q.start === "string" && HHMM.test(q.start) ? q.start : d.notifications.quiet.start,
        end: typeof q.end === "string" && HHMM.test(q.end) ? q.end : d.notifications.quiet.end,
      },
    },
  };
}

export function readPrefs(): Prefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    return sanitize(JSON.parse(raw));
  } catch {
    return DEFAULT_PREFS;
  }
}

/** Read at boot. A blob that just took the new-look move is written back at
 *  once, so the move is recorded even if nothing else changes this run. */
function loadPrefs(): Prefs {
  const p = readPrefs();
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    const stored = raw ? (JSON.parse(raw) as unknown) : null;
    if (stored && typeof stored === "object" && (stored as Record<string, unknown>).uiRound !== p.uiRound) writePrefs(p);
  } catch {
    // garbage blob: the defaults (new look) apply; the next update() rewrites it.
  }
  return p;
}

function writePrefs(p: Prefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ v: PREFS_VERSION, ...p }));
  } catch {
    // quota / private mode — the in-memory store still holds the value.
  }
}

/** Partial update shape: one level of nesting for `notifications`. */
export type PrefsPatch = Partial<Omit<Prefs, "notifications">> & {
  notifications?: Partial<Omit<Prefs["notifications"], "quiet">> & { quiet?: Partial<QuietHours> };
};

interface PrefsStore {
  prefs: Prefs;
  update: (patch: PrefsPatch) => void;
}

export const usePrefs = create<PrefsStore>((set, get) => ({
  prefs: loadPrefs(),
  update: (patch) => {
    const cur = get().prefs;
    const next: Prefs = sanitize({
      ...cur,
      ...patch,
      notifications: {
        ...cur.notifications,
        ...(patch.notifications ?? {}),
        quiet: { ...cur.notifications.quiet, ...(patch.notifications?.quiet ?? {}) },
      },
    });
    writePrefs(next);
    set({ prefs: next });
  },
}));

/** Non-hook read for code outside React (notification helper, boot). */
export function getPrefs(): Prefs {
  return usePrefs.getState().prefs;
}

function minutes(hhmm: string): number {
  const [h = 0, m = 0] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

/** True while inside the quiet window. A window that ends before it starts
 *  wraps midnight (22:00 → 07:00). start === end is treated as "no window". */
export function isQuietNow(q: QuietHours, now: Date = new Date()): boolean {
  if (!q.enabled) return false;
  const s = minutes(q.start);
  const e = minutes(q.end);
  if (s === e) return false;
  const t = now.getHours() * 60 + now.getMinutes();
  return s < e ? t >= s && t < e : t >= s || t < e;
}

export function notificationAllowed(source: NotificationSource, p: Prefs = getPrefs(), now: Date = new Date()): boolean {
  const n = p.notifications;
  if (!n.enabled) return false;
  if (!n[source]) return false;
  if (isQuietNow(n.quiet, now)) return false;
  return true;
}
