import { useEffect } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { IS_MAC } from "../lib/platform";
import { tauriWindow } from "./windowDrag";

/** null: not known yet, or the window could not say. */
let focused: boolean | null = null;
let listening = false;
let askedAt = 0;
const ASK_MS = 2000;

function ask(w: NonNullable<ReturnType<typeof tauriWindow>>): Promise<void> {
  askedAt = performance.now();
  return Promise.resolve(w.isFocused()).then((f) => void (focused = f));
}

/**
 * Helios is the window in front, as the system reports it. document.hasFocus()
 * alone is not enough: on a Mac it stays false while the web view is not the
 * first responder, with Helios frontmost. Not known counts as in front.
 */
export function windowFocused(): boolean {
  if (document.hasFocus()) return true;
  const w = tauriWindow();
  if (!w) return true;
  const unknown = () => void (focused = null);
  try {
    if (!listening) {
      listening = true;
      askedAt = performance.now();
      Promise.resolve(w.onFocusChanged(({ payload }) => void (focused = payload)))
        .then(() => ask(w))
        .catch(unknown);
    } else if (performance.now() - askedAt > ASK_MS) {
      // Events are missed at first load, and Windows sends none for a window
      // whose web view did not have the keyboard: the window is asked either way.
      ask(w).catch(unknown);
    }
  } catch {
    unknown();
  }
  return focused !== false;
}

const SETTLE_MS = 500;

/**
 * Leaving full screen on a Mac: tao puts back the style mask and makes its own
 * old view first responder, so keys reach nothing until a click. The web view
 * takes the keyboard back, after that queued call.
 */
export function useRefocusAfterFullScreen(): void {
  useEffect(() => {
    const w = IS_MAC ? tauriWindow() : null;
    if (!w) return;
    let off = false;
    let un: (() => void) | null = null;
    let was = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      try {
        const now = await w.isFullscreen();
        const left = was && !now;
        was = now;
        if (left && !off && !document.hasFocus()) await getCurrentWebview().setFocus();
      } catch (e) {
        console.warn("[window] focus after full screen:", e);
      }
    };
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void check(), SETTLE_MS);
    };
    void check();
    w.onResized(soon)
      .then((f) => {
        if (off) f();
        else un = f;
      })
      .catch(() => {});
    // The web view losing the keyboard shows here too.
    window.addEventListener("blur", soon);
    return () => {
      off = true;
      clearTimeout(timer);
      un?.();
      window.removeEventListener("blur", soon);
    };
  }, []);
}

/** Tests only. */
export function __resetWindowFocus() {
  focused = null;
  listening = false;
  askedAt = 0;
}
