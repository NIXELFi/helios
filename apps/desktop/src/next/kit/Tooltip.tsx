import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { Portal } from "./scope";
import { keyText } from "./os";

/**
 * One tooltip for the whole scope. Put `data-tip` on anything, and `data-chord`
 * (a chord such as "Mod+E") when it has one. 600 ms, then instant for neighbours.
 */
export function TooltipHost({ root }: { root: RefObject<HTMLElement> }) {
  const [tip, setTip] = useState<{ el: Element; text: string; key: string | null } | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = root.current;
    if (!host) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let over: Element | null = null;
    let warm = 0;
    const show = (el: Element) => {
      const text = el.getAttribute("data-tip");
      if (!text || !el.isConnected) return;
      warm = performance.now();
      setTip({ el, text, key: el.getAttribute("data-chord") });
    };
    const hide = () => {
      clearTimeout(timer);
      setTip((t) => {
        if (t) warm = performance.now();
        return null;
      });
    };
    const onOver = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      const el = (e.target as Element | null)?.closest?.("[data-tip]") ?? null;
      if (el === over) return;
      over = el;
      hide();
      if (el) timer = setTimeout(() => over === el && show(el), performance.now() - warm < 300 ? 0 : 600);
    };
    const onDown = () => {
      over = null;
      hide();
    };
    const onFocus = (e: FocusEvent) => {
      const el = e.target as HTMLElement;
      hide();
      // Only for controls with no text of their own.
      if (el.matches?.("[data-tip]:focus-visible") && !el.textContent?.trim()) show(el);
    };
    host.addEventListener("pointerover", onOver);
    host.addEventListener("pointerdown", onDown, true);
    host.addEventListener("keydown", hide, true);
    host.addEventListener("scroll", hide, true);
    host.addEventListener("focusin", onFocus);
    const onLeave = () => {
      over = null;
      hide();
    };
    host.addEventListener("pointerleave", onLeave);
    return () => {
      clearTimeout(timer);
      host.removeEventListener("pointerover", onOver);
      host.removeEventListener("pointerdown", onDown, true);
      host.removeEventListener("keydown", hide, true);
      host.removeEventListener("scroll", hide, true);
      host.removeEventListener("focusin", onFocus);
      host.removeEventListener("pointerleave", onLeave);
    };
  }, [root]);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !tip) return;
    const r = tip.el.getBoundingClientRect();
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const x = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2));
    let y = r.bottom + 6;
    if (y + h > window.innerHeight - 8) y = r.top - h - 6;
    el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    el.style.visibility = "visible";
  }, [tip]);

  if (!tip) return null;
  return (
    <Portal>
      <div ref={box} className="nx-tip" role="tooltip" style={{ visibility: "hidden" }}>
        {tip.text}
        {tip.key && <span className="nx-tipkey">{keyText(tip.key)}</span>}
      </div>
    </Portal>
  );
}
