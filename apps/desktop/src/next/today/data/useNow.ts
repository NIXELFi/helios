import { useEffect, useState } from "react";
import { useModuleLive } from "../../shell";

/** The minute it is. Stands still while Today is off screen and catches up on return. */
export function useNow(): Date {
  const live = useModuleLive();
  const [now, set] = useState(() => new Date());
  useEffect(() => {
    if (!live) return;
    set(new Date());
    const t = window.setInterval(() => set(new Date()), 60_000);
    return () => window.clearInterval(t);
  }, [live]);
  return now;
}

/** Width of words as the plan draws them: one canvas, measured in the real font, cached per font. */
let ctx: CanvasRenderingContext2D | null | undefined;
const cache = new Map<string, number>();
export function measurer(el: Element | null, weight = 500, sizeVar = "--nx-body"): (t: string) => number {
  if (ctx === undefined) ctx = typeof document === "undefined" ? null : (() => { try { return document.createElement("canvas").getContext("2d"); } catch { return null; } })();
  const cs = el ? getComputedStyle(el) : null;
  const size = cs?.getPropertyValue(sizeVar).trim() || "13px";
  const family = cs?.fontFamily || "system-ui";
  const spacing = cs && cs.letterSpacing !== "normal" ? parseFloat(cs.letterSpacing) || 0 : 0;
  const font = `${weight} ${size} ${family}`;
  return (t) => {
    const k = `${font}|${spacing}|${t}`;
    const hit = cache.get(k);
    if (hit !== undefined) return hit;
    let w = t.length * 7;
    if (ctx) {
      ctx.font = font;
      w = (ctx.measureText(t)?.width ?? w) + spacing * t.length;
    }
    if (cache.size > 2000) cache.clear();
    cache.set(k, w);
    return w;
  };
}

/** False is certain, true is a guess. */
export function useOnline(): boolean {
  const [on, set] = useState(() => typeof navigator === "undefined" || navigator.onLine !== false);
  useEffect(() => {
    const read = () => set(navigator.onLine !== false);
    window.addEventListener("online", read);
    window.addEventListener("offline", read);
    return () => {
      window.removeEventListener("online", read);
      window.removeEventListener("offline", read);
    };
  }, []);
  return on;
}
