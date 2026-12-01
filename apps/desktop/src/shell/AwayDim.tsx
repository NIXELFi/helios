import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { usePrefs } from "../lib/prefs";

const LOOK_MS = 5000;
/** Dimmed, coming back is looked for more often. */
const BACK_MS = 1000;
const WAKE_PX = 6;

/** Null where the system does not say, or outside the app. */
async function systemIdle(): Promise<number | null> {
  try {
    const s = await invoke<number | null>("system_idle_secs");
    return typeof s === "number" ? s : null;
  } catch {
    return null;
  }
}

/**
 * Off unless somebody turned it on: after so many minutes with nobody at the
 * computer the window goes almost black. Whoever works in SolidWorks on the
 * other screen is not away, so the whole computer is asked, not only this
 * window. Nothing stops under it: downloads, sync and runs go on.
 */
export function AwayDim() {
  const minutes = usePrefs((s) => s.prefs.dimAfter);
  const [dim, setDim] = useState(false);
  const last = useRef(performance.now());

  useEffect(() => {
    if (!minutes) {
      setDim(false);
      return;
    }
    last.current = performance.now();
    const touched = () => void (last.current = performance.now());
    const kinds = ["pointermove", "pointerdown", "keydown", "wheel", "touchstart"] as const;
    for (const k of kinds) window.addEventListener(k, touched, { capture: true, passive: true });
    let gone = false;
    const look = async () => {
      const here = (performance.now() - last.current) / 1000;
      if (here < minutes * 60) return;
      const sys = await systemIdle();
      if (!gone && (sys === null ? here : Math.min(here, sys)) >= minutes * 60) setDim(true);
    };
    const t = setInterval(() => void look(), LOOK_MS);
    return () => {
      gone = true;
      clearInterval(t);
      for (const k of kinds) window.removeEventListener(k, touched, { capture: true });
    };
  }, [minutes]);

  useEffect(() => {
    if (!dim) return;
    const wake = () => {
      last.current = performance.now();
      setDim(false);
    };
    // What wakes it does nothing else: nobody could see what they pressed.
    const eat = (e: Event) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      wake();
    };
    let from: { x: number; y: number } | null = null;
    const move = (e: PointerEvent) => {
      if (!from) from = { x: e.clientX, y: e.clientY };
      else if (Math.hypot(e.clientX - from.x, e.clientY - from.y) > WAKE_PX) wake();
    };
    window.addEventListener("keydown", eat, true);
    window.addEventListener("wheel", eat, { capture: true, passive: false });
    window.addEventListener("pointermove", move, true);
    const t = setInterval(() => void systemIdle().then((s) => s !== null && s < 2 && wake()), BACK_MS);
    return () => {
      clearInterval(t);
      window.removeEventListener("keydown", eat, true);
      window.removeEventListener("wheel", eat, { capture: true });
      window.removeEventListener("pointermove", move, true);
    };
  }, [dim]);

  if (!minutes) return null;
  return createPortal(
    <div
      data-t="away-dim"
      data-on={dim || undefined}
      aria-hidden
      onPointerDown={(e) => e.preventDefault()}
      onClick={() => {
        last.current = performance.now();
        setDim(false);
      }}
      style={{
        position: "fixed", inset: 0, zIndex: 2147483000, background: "#000", cursor: dim ? "none" : undefined,
        opacity: dim ? 0.95 : 0, pointerEvents: dim ? "auto" : "none", transition: dim ? "opacity 2.5s ease" : "opacity .2s ease",
      }}
    />,
    document.body,
  );
}
