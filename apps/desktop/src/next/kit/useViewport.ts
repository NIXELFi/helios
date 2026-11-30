import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { visibleRange, type Offsets } from "./windowing";

/**
 * Which lines are on screen. Scrolling re-renders only when the range changes,
 * so a fast wheel through 13,000 rows costs one commit per few rows.
 */
export function useViewport(ref: RefObject<HTMLElement>, offsets: Offsets) {
  const [range, setRange] = useState<[number, number]>([0, 0]);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const o = useRef(offsets);
  o.current = offsets;

  const read = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    // jsdom and a hidden pane report 0: draw a screenful rather than nothing.
    const h = el.clientHeight || 600;
    const next = visibleRange(o.current, el.scrollTop, h);
    setRange((r) => (r[0] === next[0] && r[1] === next[1] ? r : next));
    setSize((s) => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
  }, [ref]);

  useLayoutEffect(() => {
    read();
  }, [offsets, read]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.addEventListener("scroll", read, { passive: true });
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    ro?.observe(el);
    return () => {
      el.removeEventListener("scroll", read);
      ro?.disconnect();
    };
  }, [ref, read]);

  return { range, width: size.w, height: size.h };
}
