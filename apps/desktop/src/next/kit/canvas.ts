import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { subscribeTheme, themeVersion } from "@helios/ui";

/** Re-render on a theme change. Redraw canvases on it; never use it as a React key. */
export const useThemeTick = (): number => useSyncExternalStore((cb) => subscribeTheme(() => cb()), themeVersion, themeVersion);

/** A token's value where `el` lives, read at draw time: `token(el, "tr-speed")`. */
export function token(el: Element | null, name: string): string {
  const at = el ?? document.querySelector(".nx");
  return at ? getComputedStyle(at).getPropertyValue(`--nx-${name}`).trim() : "";
}

/** Several at once, one style read. */
export function tokens<K extends string>(el: Element | null, names: readonly K[]): Record<K, string> {
  const at = el ?? document.querySelector(".nx");
  const cs = at ? getComputedStyle(at) : null;
  const out = {} as Record<K, string>;
  for (const n of names) out[n] = cs?.getPropertyValue(`--nx-${n}`).trim() ?? "";
  return out;
}

/**
 * A canvas sized to device pixels, redrawn on resize, scale and theme change.
 * `draw` gets CSS pixel units and a context already scaled.
 */
export function useCanvas(draw: (ctx: CanvasRenderingContext2D, w: number, h: number, dpr: number) => void, deps: readonly unknown[]) {
  const ref = useRef<HTMLCanvasElement>(null);
  const fn = useRef(draw);
  fn.current = draw;
  const tick = useThemeTick();
  const redraw = useCallback(() => {
    const c = ref.current;
    if (!c) return;
    const r = c.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const dpr = window.devicePixelRatio || 1;
    const W = Math.round(r.width * dpr);
    const H = Math.round(r.height * dpr);
    if (c.width !== W) c.width = W;
    if (c.height !== H) c.height = H;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, r.width, r.height);
    fn.current(ctx, r.width, r.height, dpr);
  }, []);
  useEffect(() => {
    redraw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [redraw, tick, ...deps]);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(redraw);
    ro?.observe(c);
    window.addEventListener("resize", redraw);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", redraw);
    };
  }, [redraw]);
  return { ref, redraw };
}
