/**
 * One rule for the keyboard: when the control it was on goes away (its own press
 * took it), the keyboard goes home, to the module's list or scene. Never to a
 * button that took the place of the one that ran, never to the bare page.
 */
import { keyboardTaken } from "./layers";

let home: (() => void) | null = null;

/** The shell says where home is. */
export function setHome(fn: (() => void) | null): void {
  home = fn;
}
export const goHome = (): void => home?.();

const lost = (): boolean => {
  const el = document.activeElement;
  return !el || el === document.body;
};

/** Watches for a focused control that was taken out of the page or switched off. */
export function watchLostFocus(root: Document = document): () => void {
  if (typeof MutationObserver === "undefined") return () => {};
  let last: HTMLElement | null = null;
  let t: ReturnType<typeof setTimeout> | null = null;
  const on = (e: Event) => {
    const el = e.target;
    last = el instanceof HTMLElement && el !== root.body ? el : null;
  };
  // Somebody pressed on nothing: that is where they put it.
  const away = () => {
    if (!last || last.isConnected) last = null;
  };
  const gone = (el: HTMLElement) => !el.isConnected || el.matches(":disabled");
  const see = () => {
    if (t || !last || !gone(last)) return;
    // Whoever closes gives the keyboard back first: menus, dialogs and lines know where it came from.
    t = setTimeout(() => {
      t = null;
      const was = last;
      last = null;
      if (was && gone(was) && lost() && !keyboardTaken()) home?.();
    }, 50);
  };
  const seen = new MutationObserver(see);
  root.addEventListener("focusin", on, true);
  root.addEventListener("pointerdown", away, true);
  seen.observe(root.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled"] });
  return () => {
    root.removeEventListener("focusin", on, true);
    root.removeEventListener("pointerdown", away, true);
    seen.disconnect();
    if (t) clearTimeout(t);
  };
}
