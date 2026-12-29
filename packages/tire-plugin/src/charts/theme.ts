// Chart colours come from the new look's tokens, read at draw time, so plots
// follow Helios light / dark. Series colours may be literal CSS colours or a
// token name like "--nx-tr-speed".

import { useSyncExternalStore } from "react";
import { resolveWith } from "../lib/color";

let themeKey = "light";
const ls = new Set<() => void>();

export function setChartTheme(key: string): void {
  themeKey = key;
  ls.forEach((l) => l());
}

/** Re-render charts when the theme changes. */
export function useChartTheme(): string {
  return useSyncExternalStore(
    (cb) => {
      ls.add(cb);
      return () => ls.delete(cb);
    },
    () => themeKey,
  );
}

export interface ChartInk {
  ink: string;
  ink2: string;
  line: string;
  line2: string;
  bg: string;
  font: string;
}

export function chartInk(el: Element): ChartInk {
  const cs = getComputedStyle(el);
  const v = (n: string, d: string) => cs.getPropertyValue(n).trim() || d;
  const family = v("--nx-font", "system-ui, sans-serif");
  return {
    ink: v("--nx-ink", "#211D1A"),
    ink2: v("--nx-ink2", "#655E58"),
    line: v("--nx-line", "#E7E2DC"),
    line2: v("--nx-line2", "#CFC8C0"),
    bg: v("--nx-content", "#FFFFFF"),
    font: `${v("--nx-axis", "10px")} ${family}`,
  };
}

export function resolveColor(c: string, el: Element): string {
  return resolveWith(c, (t) => getComputedStyle(el).getPropertyValue(t).trim() || "#888");
}

// ── image background ───────────────────────────────────────────────────────
// Exported and copied images can use the light theme whatever the app shows,
// so dark-mode copies paste cleanly into documents. One setting for all images.

const PREF = "tirelab.exportLight";
let exportLight = false;
let prefLoaded = false;
const lightLs = new Set<() => void>();

function loadExportPref(): void {
  if (prefLoaded) return;
  prefLoaded = true;
  void import("../host").then(({ loadPref }) =>
    loadPref<boolean>(PREF).then((v) => {
      if (typeof v === "boolean" && v !== exportLight) {
        exportLight = v;
        lightLs.forEach((l) => l());
      }
    }),
  );
}

export function setExportLight(v: boolean): void {
  exportLight = v;
  lightLs.forEach((l) => l());
  void import("../host").then(({ storePref }) => storePref(PREF, v));
}

/** Whether exported / copied images use a light background. */
export function useExportLight(): boolean {
  loadExportPref();
  return useSyncExternalStore(
    (cb) => {
      lightLs.add(cb);
      return () => lightLs.delete(cb);
    },
    () => exportLight,
  );
}

/** Run an image export with the colour source the setting asks for: the
 *  on-screen element, or a light-theme probe (hung off <html>, outside the
 *  body's data-theme) when images should be light. */
export async function withExportInk<T>(el: Element, fn: (el: Element) => Promise<T>): Promise<T> {
  loadExportPref();
  if (!exportLight) return fn(el);
  const probe = document.createElement("div");
  probe.dataset.theme = "light";
  const inner = document.createElement("div");
  inner.className = "nx";
  probe.style.cssText = "position:absolute;left:-9999px;top:0";
  probe.appendChild(inner);
  document.documentElement.appendChild(probe);
  try {
    return await fn(inner);
  } finally {
    probe.remove();
  }
}
