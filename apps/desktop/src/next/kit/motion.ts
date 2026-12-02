import { useEffect, useRef } from "react";

export const SPRING = "linear(0,.083,.245,.416,.565,.685,.777,.844,.892,.926,.95,.966,.977,.985,1)";
export const EASE_OUT = "cubic-bezier(.23,1,.32,1)";
export const GROW_MS = 264;

export const reducedMotion = (): boolean => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/**
 * Shared element: the picture that was clicked becomes the stage. Transform
 * only. Interruptible: a press during the spring stops it where it is and the
 * release lets it finish; calling `reverse` runs back from the current value.
 */
export function grow(from: DOMRect | null | undefined, to: HTMLElement | null, done?: () => void): { reverse: () => void; cancel: () => void } {
  const none = { reverse() {}, cancel() {} };
  if (!from || !to || reducedMotion() || typeof to.animate !== "function") {
    done?.();
    return none;
  }
  const b = to.getBoundingClientRect();
  if (!from.width || !b.width) {
    done?.();
    return none;
  }
  const s = Math.min(from.width / b.width, from.height / b.height);
  const dx = from.left + from.width / 2 - (b.left + b.width / 2);
  const dy = from.top + from.height / 2 - (b.top + b.height / 2);
  let easing = SPRING;
  let an: Animation;
  const keys = [{ transform: `translate(${dx}px, ${dy}px) scale(${s})` }, { transform: "none" }];
  try {
    an = to.animate(keys, { duration: GROW_MS, easing });
  } catch {
    easing = EASE_OUT; // linear() needs Safari 17.2
    an = to.animate(keys, { duration: GROW_MS, easing });
  }
  const z = to.style.zIndex;
  to.style.zIndex = "5";
  const down = () => {
    an.pause();
    window.addEventListener("pointerup", () => an.playState === "paused" && an.play(), { once: true });
  };
  document.addEventListener("pointerdown", down, true);
  const end = () => {
    document.removeEventListener("pointerdown", down, true);
    to.style.zIndex = z;
    done?.();
  };
  an.onfinish = end;
  an.oncancel = end;
  return { reverse: () => an.reverse(), cancel: () => an.cancel() };
}

/** Remember where a picture was, then grow from there after the next layout. */
export function useGrow<T extends HTMLElement>() {
  const target = useRef<T>(null);
  const from = useRef<DOMRect | null>(null);
  const running = useRef<{ cancel: () => void } | null>(null);
  useEffect(() => () => running.current?.cancel(), []);
  return {
    target,
    /** Call before the state change, with the picture element that was opened. */
    remember: (el: Element | null | undefined) => {
      from.current = el?.getBoundingClientRect() ?? null;
    },
    /** Call in a layout effect after the stage shows the new thing. */
    play: () => {
      const f = from.current;
      from.current = null;
      running.current?.cancel();
      running.current = f ? grow(f, target.current) : null;
    },
  };
}

/**
 * 80 ms for something that was just closed: a still copy fades where it stood,
 * so nothing that listens or has the keyboard stays behind. Opacity only.
 */
export function leave(el: Element | null | undefined): void {
  if (!(el instanceof HTMLElement) || !el.isConnected || !el.parentElement || reducedMotion() || typeof el.animate !== "function") return;
  const copy = el.cloneNode(true) as HTMLElement;
  copy.removeAttribute("id");
  copy.setAttribute("aria-hidden", "true");
  copy.setAttribute("inert", "");
  copy.style.pointerEvents = "none";
  copy.style.animation = "none";
  copy.classList.add("nx-leaving");
  el.parentElement.appendChild(copy);
  const top = el.scrollTop;
  if (top) copy.scrollTop = top;
  const done = () => copy.remove();
  const an = copy.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 80, easing: "linear", fill: "forwards" });
  an.onfinish = done;
  an.oncancel = done;
  setTimeout(done, 200);
}

/** A pane that was just asked for arrives: 160 ms, fade and 12 px. Not when its contents change. */
export function arrive(selector: string, from: "start" | "end"): void {
  if (typeof requestAnimationFrame === "undefined" || reducedMotion()) return;
  requestAnimationFrame(() => {
    const dx = from === "start" ? -12 : 12;
    for (const el of document.querySelectorAll<HTMLElement>(selector)) {
      if (el.offsetWidth && typeof el.animate === "function") el.animate([{ opacity: 0, transform: `translateX(${dx}px)` }, { opacity: 1, transform: "none" }], { duration: 160, easing: EASE_OUT });
    }
  });
}

/** Back into the row or tile it came from, 180 ms: a still copy, so nothing that has the keyboard stays. Fades where it stood when there is nowhere to go. */
export function shrink(el: Element | null | undefined, to: DOMRect | null | undefined): void {
  if (!(el instanceof HTMLElement) || !el.isConnected || !el.parentElement || reducedMotion() || typeof el.animate !== "function") return;
  const b = el.getBoundingClientRect();
  if (!to || !to.width || !b.width) return leave(el);
  const copy = el.cloneNode(true) as HTMLElement;
  copy.removeAttribute("id");
  copy.setAttribute("aria-hidden", "true");
  copy.setAttribute("inert", "");
  copy.style.pointerEvents = "none";
  copy.style.animation = "none";
  copy.classList.add("nx-leaving");
  el.parentElement.appendChild(copy);
  const s = Math.min(to.width / b.width, to.height / b.height);
  const dx = to.left + to.width / 2 - (b.left + b.width / 2);
  const dy = to.top + to.height / 2 - (b.top + b.height / 2);
  const done = () => copy.remove();
  const an = copy.animate([
    { transform: "none", opacity: 1 },
    { transform: `translate(${dx}px, ${dy}px) scale(${s})`, opacity: 0 },
  ], { duration: 180, easing: EASE_OUT, fill: "forwards" });
  an.onfinish = done;
  an.oncancel = done;
  setTimeout(done, 400);
}
