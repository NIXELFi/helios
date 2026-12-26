// Ctrl/Cmd+Z, Ctrl+Y and Ctrl/Cmd+Shift+Z, anywhere in Tire Lab.

import { getRunState } from "../fit/runState";
import { redo, setNote, undo } from "../project/store";

const isMac = typeof navigator !== "undefined" && /Mac/i.test(navigator.userAgent);
export const keyName = (k: "Z" | "Y") => (isMac ? (k === "Z" ? "⌘Z" : "⇧⌘Z") : `Ctrl+${k}`);

export function stepHistory(dir: "undo" | "redo"): void {
  // A running fit writes its result when it finishes; the project must still be the one it started from.
  if (getRunState()) return setNote("Wait for the fit to finish, or cancel it, before undoing.", "warn");
  if (!(dir === "undo" ? undo() : redo())) setNote(`Nothing to ${dir}.`);
}

/** A text box with something typed in it keeps its own undo. */
function typing(t: EventTarget | null): boolean {
  if (t instanceof HTMLTextAreaElement) return true;
  return t instanceof HTMLInputElement && !["range", "checkbox", "radio", "button"].includes(t.type) && t.value !== "";
}

export function undoKeys(e: KeyboardEvent): void {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.defaultPrevented) return;
  const k = e.key.toLowerCase();
  const dir = k === "z" ? (e.shiftKey ? "redo" : "undo") : k === "y" && !e.shiftKey ? "redo" : null;
  if (!dir || typing(e.target) || document.querySelector('.nx-scrim, [role="dialog"]')) return;
  e.preventDefault();
  stepHistory(dir);
}
