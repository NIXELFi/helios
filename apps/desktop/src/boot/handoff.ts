/**
 * The app side of the start-up overlay (src/boot/boot.inline.*, painted by
 * index.html before this bundle loads) and of the restore-from-minimized
 * entrance. All motion is CSS keyed off attributes on <html>; this file only
 * flips the attributes at the right moments.
 */
import { invoke } from "@tauri-apps/api/core";
import { currentTheme, subscribeTheme } from "@helios/ui";
import { readPrefs, usePrefs } from "../lib/prefs";
import { tauriWindow } from "../shell/windowDrag";

/** Timings of the one animation ("settle"), in ms; boot.inline.css matches. */
export const BOOT_TIMING = {
  /** The icon's fade-up runs at least this long before the hand-off starts,
   *  so a fast boot never cuts it off. */
  minIntro: 320,
  /** The hand-off: overlay out, app from soft focus to sharp. */
  exitMs: 360,
  /** The restore-from-minimized entrance. */
  backMs: 240,
} as const;

const html = (): HTMLElement => document.documentElement;

/** When the current intro started, on the performance clock. A cold start's
 *  intro began with the first paint, which is close enough to 0. */
let introStart = 0;
let exitTimer: ReturnType<typeof setTimeout> | null = null;
let backTimer: ReturnType<typeof setTimeout> | null = null;
/** A replay that should sit in the waiting state before handing off. */
let holdUntil = 0;

function reducedMotion(): boolean {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

function runExit(): void {
  exitTimer = null;
  html().setAttribute("data-boot", "out");
  const ms = reducedMotion() ? 200 : BOOT_TIMING.exitMs + 60;
  exitTimer = setTimeout(() => {
    exitTimer = null;
    if (html().getAttribute("data-boot") === "out") html().removeAttribute("data-boot");
  }, ms);
}

/**
 * The app has painted something worth seeing (the shell landed). Starts the
 * hand-off once the intro has had its minimum time. Safe to call repeatedly;
 * only the first call during an intro does anything.
 */
export function bootReady(): void {
  if (html().getAttribute("data-boot") !== "in" || exitTimer) return;
  const now = performance.now();
  const minIntro = reducedMotion() ? 0 : BOOT_TIMING.minIntro;
  const wait = Math.max(0, introStart + minIntro - now, holdUntil - now);
  // Two frames after the wait, so the shell's first frame is on screen
  // under the overlay before it starts to leave.
  exitTimer = setTimeout(() => {
    requestAnimationFrame(() => requestAnimationFrame(runExit));
  }, wait);
}

/** The line under the waiting bar, e.g. "Signing in…". */
export function setBootStage(stage: string): void {
  const el = document.querySelector("#helios-boot .hb-stage");
  if (el && el.textContent !== stage) el.textContent = stage;
}

/** Replay the cold start in place (no reload), for the screenshot harness.
 *  `holdMs` keeps the overlay up that long so the still-loading state can be
 *  seen. */
function replayBoot(holdMs = 0): void {
  if (exitTimer) clearTimeout(exitTimer);
  exitTimer = null;
  const h = html();
  h.removeAttribute("data-boot");
  setBootStage("Starting Helios…");
  // Flush styles so the overlay's display:none applies and every CSS
  // animation inside it restarts when it is shown again.
  void document.getElementById("helios-boot")?.offsetWidth;
  introStart = performance.now();
  holdUntil = introStart + holdMs;
  h.setAttribute("data-boot", "in");
  setTimeout(bootReady, 60);
}

// ---------- restore from minimized / the tray ----------

let away = false;

/** Hold the restore animation's first frame while the window is away, so the
 *  first frame shown on return is where the entrance starts. */
function goAway(): void {
  const h = html();
  const b = h.getAttribute("data-boot");
  if (b === "in" || b === "out") return;
  if (backTimer) clearTimeout(backTimer);
  backTimer = null;
  away = true;
  ensureBackLayer();
  h.removeAttribute("data-boot");
  void document.getElementById("helios-back")?.offsetWidth;
  h.setAttribute("data-boot-away", "");
  h.setAttribute("data-boot", "back");
}

/** The window is back: let the held entrance run, then clear it. */
function comeBack(): void {
  if (!away) return;
  away = false;
  const h = html();
  requestAnimationFrame(() => {
    h.removeAttribute("data-boot-away");
    backTimer = setTimeout(() => {
      backTimer = null;
      if (h.getAttribute("data-boot") === "back") h.removeAttribute("data-boot");
    }, BOOT_TIMING.backMs + 80);
  });
}

function ensureBackLayer(): void {
  if (document.getElementById("helios-back")) return;
  const el = document.createElement("div");
  el.id = "helios-back";
  el.setAttribute("aria-hidden", "true");
  el.innerHTML = '<i class="hb-soft"></i>';
  document.body.appendChild(el);
}

/** Whether the window is really away (minimized or hidden), as opposed to
 *  merely covered by another window, which also makes the page hidden. */
async function reallyAway(): Promise<boolean> {
  const w = tauriWindow();
  if (!w) return true;
  try {
    const [min, vis] = await Promise.all([w.isMinimized(), w.isVisible()]);
    return min || !vis;
  } catch {
    return true;
  }
}

let installed = false;

/** Keep the native window background (resize edges, the frame before
 *  WebView2 paints when the tray re-shows it) the page's colour when the
 *  theme or look changes. index.html set it once at start (boot_show). */
function followTheme(): void {
  if (!tauriWindow()) return;
  let last = "";
  const sync = () => {
    const light = currentTheme() === "light";
    const next = readPrefs().ui === "next";
    html().setAttribute("data-boot-ui", next ? "next" : "classic");
    const key = `${light}/${next}`;
    if (key === last) return;
    last = key;
    void invoke("set_window_background", { light, next }).catch(() => {});
  };
  subscribeTheme(sync);
  usePrefs.subscribe(sync);
  // Once now: a `--hidden` start skips boot_show's paint, so the tray's first
  // show would otherwise keep the dark default on the light theme.
  sync();
}

/** Wire the restore entrance. Call once at start-up. */
export function installBootMotion(): void {
  if (installed || typeof document === "undefined") return;
  installed = true;
  // For the screenshot harness (uiharness/app/shots/boot.mjs).
  (window as unknown as { __heliosBoot: unknown }).__heliosBoot = {
    replay: replayBoot,
    /** Start the hand-off now, skipping the intro's minimum time. */
    exitNow: () => {
      if (exitTimer) clearTimeout(exitTimer);
      runExit();
    },
    away: goAway,
    back: comeBack,
  };
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      void reallyAway().then((yes) => {
        if (yes && document.hidden) goAway();
      });
    } else {
      comeBack();
    }
  });
  followTheme();
  // Never leave the app dimmed in the held pose: any input means it is back.
  window.addEventListener("pointerdown", comeBack, true);
  window.addEventListener("keydown", comeBack, true);
  // Belt and braces: WebView2 may not report the page hidden on every
  // minimize. The window's own events catch the way back regardless.
  const w = tauriWindow();
  if (w) {
    void w
      .onResized(({ payload: size }) => {
        // No IPC on an ordinary resize: Windows reports a minimize as a 0 x 0
        // size, so only that is worth asking about, and any real size while
        // away means the window is back.
        if (size.width === 0 || size.height === 0) {
          if (!away) void w.isMinimized().then((min) => min && goAway()).catch(() => {});
        } else if (away) {
          comeBack();
        }
      })
      .catch(() => {});
    void w
      .onFocusChanged(({ payload: focused }) => {
        if (focused) comeBack();
      })
      .catch(() => {});
  }
}
