/**
 * The app side of the start-up overlay (src/boot/boot.inline.*, painted by
 * index.html before this bundle loads) and of the restore-from-minimized
 * entrance. All motion is CSS keyed off attributes on <html>; this file only
 * flips the attributes at the right moments and measures the two trips that
 * depend on layout (the mark into the title bar logo, the trace into the
 * toolbar's bottom edge).
 */
import { invoke } from "@tauri-apps/api/core";
import { currentTheme, subscribeTheme } from "@helios/ui";
import { readPrefs, usePrefs } from "../lib/prefs";
import { tauriWindow } from "../shell/windowDrag";
import { BOOT_ANIM_KEY, bootVariant, type BootVariant } from "./variants";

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

export function currentVariant(): BootVariant {
  return bootVariant(html().getAttribute("data-boot-anim"));
}

/** Store and apply a variant. Takes effect for the next replay / restore and
 *  for the next cold start. */
export function chooseVariant(id: string): void {
  const v = bootVariant(id);
  try {
    localStorage.setItem(BOOT_ANIM_KEY, v.id);
  } catch {
    /* private mode: still applies for this session */
  }
  html().setAttribute("data-boot-anim", v.id);
}

/** A visible element's box, or null when it is missing or not laid out. */
function box(sel: string): DOMRect | null {
  for (const el of Array.from(document.querySelectorAll(sel))) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return r;
  }
  return null;
}

/** Bottom edge of the window's top bar: the toolbar in the new look, the
 *  custom title bar in the classic one. 0 when there is none (classic Mac). */
function barBottom(): number {
  return box(".nx-bar")?.bottom ?? box('[data-boot-part="bar"]')?.bottom ?? 0;
}

/** Measure the layout-dependent trips and hand them to the CSS. */
function measureExit(v: BootVariant): void {
  const boot = document.getElementById("helios-boot");
  if (!boot) return;
  if (v.id === "mark") {
    const mark = boot.querySelector<HTMLElement>(".hb-mark")?.getBoundingClientRect();
    const logo = box("[data-boot-logo]");
    if (mark && logo && mark.width > 0) {
      const dx = logo.left + logo.width / 2 - (mark.left + mark.width / 2);
      const dy = logo.top + logo.height / 2 - (mark.top + mark.height / 2);
      boot.style.setProperty("--hb-dx", `${dx}px`);
      boot.style.setProperty("--hb-dy", `${dy}px`);
      boot.style.setProperty("--hb-s", String(logo.width / mark.width));
      boot.style.setProperty("--hb-end-o", "1");
    } else {
      // No title bar logo (macOS): swell and fade in place.
      for (const p of ["--hb-dx", "--hb-dy", "--hb-s", "--hb-end-o"]) boot.style.removeProperty(p);
    }
  }
  if (v.id === "trace") {
    const trace = boot.querySelector<SVGElement>(".hb-trace")?.getBoundingClientRect();
    if (trace && trace.width > 0) {
      const y = barBottom();
      boot.style.setProperty("--hb-ty", `${y - (trace.top + trace.height / 2)}px`);
      boot.style.setProperty("--hb-sx", String(window.innerWidth / trace.width));
    }
  }
}

function runExit(): void {
  exitTimer = null;
  const v = currentVariant();
  measureExit(v);
  html().setAttribute("data-boot", "out");
  const ms = reducedMotion() ? 200 : v.exitMs + 60;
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
  const v = currentVariant();
  const now = performance.now();
  const minIntro = reducedMotion() ? 0 : v.minIntro;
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

/** Replay the cold start in place (no reload). `holdMs` keeps the overlay up
 *  that long so the still-loading state can be seen. */
export function replayBoot(holdMs = 0): void {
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
  const bb = barBottom();
  h.style.setProperty("--hb-bar-bottom", `${bb}px`);
  h.setAttribute("data-boot-away", "");
  h.setAttribute("data-boot", "back");
}

/** The window is back: let the held entrance run, then clear it. */
function comeBack(): void {
  if (!away) return;
  away = false;
  const h = html();
  const v = currentVariant();
  requestAnimationFrame(() => {
    h.removeAttribute("data-boot-away");
    backTimer = setTimeout(() => {
      backTimer = null;
      if (h.getAttribute("data-boot") === "back") h.removeAttribute("data-boot");
    }, v.backMs + 80);
  });
}

/** Play the restore entrance now, as if the window had just come back. */
export function replayRestore(): void {
  goAway();
  setTimeout(comeBack, 30);
}

function ensureBackLayer(): void {
  if (document.getElementById("helios-back")) return;
  const el = document.createElement("div");
  el.id = "helios-back";
  el.setAttribute("aria-hidden", "true");
  el.innerHTML = '<i class="hb-glow"></i><i class="hb-scan"></i><i class="hb-soft"></i>';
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
  // For the console and the screenshot harness (uiharness/app/shots/boot.mjs).
  (window as unknown as { __heliosBoot: unknown }).__heliosBoot = {
    replay: replayBoot,
    restore: replayRestore,
    choose: chooseVariant,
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
