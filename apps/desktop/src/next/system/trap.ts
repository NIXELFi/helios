import { useEffect, useRef, type RefObject } from "react";
import { topLayer, useLayer } from "../kit";

const FOCUSABLE = 'a[href], button:not([disabled]):not([tabindex="-1"]), input:not([disabled]):not([tabindex="-1"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Another dialog was opened over this one. It owns the keyboard. */
export function dialogAbove(me: HTMLElement | null): boolean {
  if (!me) return false;
  for (const el of document.querySelectorAll<HTMLElement>("[role='alertdialog'][aria-modal='true'], [role='dialog'][aria-modal='true']")) {
    if (el === me || me.contains(el) || el.contains(me)) continue;
    if (el.getAttribute("role") === "alertdialog" || me.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) return true;
  }
  return false;
}

/** Keeps the keyboard inside, gives it back on close, and lets a dialog on top answer first. */
export function useTrap<T extends HTMLElement>(onClose: () => void): RefObject<T> {
  const ref = useRef<T>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const tryClose = () => {
    if (!dialogAbove(ref.current)) close.current();
  };
  useLayer(true, "dialog", tryClose);
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    const el = ref.current;
    if (el && !el.contains(document.activeElement)) (el.querySelector<HTMLElement>("[data-autofocus], [aria-current]") ?? el).focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      const box = ref.current;
      if (!box || dialogAbove(box)) return;
      if (e.key === "Escape") {
        if (e.defaultPrevented) return;
        // A menu or popover from in here closes first.
        const t = topLayer();
        if (t && (t.kind === "menu" || t.kind === "popover" || t.kind === "line")) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        close.current();
        return;
      }
      if (e.key !== "Tab") return;
      const all = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.getClientRects().length > 0);
      const first = all[0];
      const last = all[all.length - 1];
      const now = document.activeElement as HTMLElement | null;
      if (!first || !last) return;
      if (e.shiftKey && (now === first || now === box || !box.contains(now))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (now === last || !box.contains(now))) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (back?.isConnected) back.focus?.({ preventScroll: true });
    };
  }, []);
  return ref;
}
