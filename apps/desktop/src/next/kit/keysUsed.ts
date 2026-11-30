/** Did the person last use the keyboard? A window that was just opened, or a mouse, gets no ring from where the program put the focus. */
let keys = false;
const MODIFIER = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock"]);

function set(on: boolean) {
  if (keys === on) return;
  keys = on;
  document.documentElement.toggleAttribute("data-nxkeys", on);
}
if (typeof window !== "undefined") {
  window.addEventListener("keydown", (e) => !MODIFIER.has(e.key) && set(true), true);
  window.addEventListener("pointerdown", () => set(false), true);
}

export const keysUsed = (): boolean => keys;

/** The ring a list draws for itself: the keyboard is in it, and the keyboard is what was used. */
export function focusVisible(el: Element): boolean {
  if (!keys) return false;
  try {
    return el.matches(":focus-visible");
  } catch {
    return true;
  }
}
