import { TEXT_SIZES } from "./prefs";

/** The next text size up (1) or down (-1), or normal (0). Stays at the ends. */
export function stepTextSize(now: number, dir: 1 | -1 | 0): number {
  if (dir === 0) return 100;
  const i = TEXT_SIZES.indexOf(now);
  // A size that is not offered (never stored, but cheap to be sure) steps from normal.
  const at = i < 0 ? TEXT_SIZES.indexOf(100) : i;
  return TEXT_SIZES[Math.min(TEXT_SIZES.length - 1, Math.max(0, at + dir))]!;
}

/** Ctrl (Cmd on a Mac) with = or +, - or 0, on the main keys or the keypad. Null for any other key. */
export function textSizeKey(e: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey">, mac: boolean): 1 | -1 | 0 | null {
  if ((mac ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey) || e.altKey) return null;
  if (e.key === "=" || e.key === "+" || e.code === "NumpadAdd") return 1;
  if (e.key === "-" || e.key === "_" || e.code === "NumpadSubtract") return -1;
  if (e.key === "0" || e.code === "Numpad0") return 0;
  return null;
}

/**
 * The whole window at this size: the webview's own zoom (as a browser's
 * Ctrl+=), so every layout reflows as it would in a smaller window. Outside
 * Tauri (tests, the UI harness) CSS zoom stands in.
 */
export async function applyTextSize(pct: number): Promise<void> {
  const f = pct / 100;
  try {
    const { getCurrentWebview } = await import("@tauri-apps/api/webview");
    await getCurrentWebview().setZoom(f);
    document.documentElement.style.removeProperty("zoom");
  } catch {
    if (typeof document === "undefined") return;
    if (f === 1) document.documentElement.style.removeProperty("zoom");
    else document.documentElement.style.setProperty("zoom", String(f));
  }
}
