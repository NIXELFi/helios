import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as RKeyboardEvent, type ReactNode } from "react";
import { cx } from "./cx";
import { useStored } from "./store";

/** The width and height of an element, for layouts that fold. */
export function useSize<T extends HTMLElement>(): [React.RefObject<T>, { w: number; h: number }] {
  const ref = useRef<T>(null);
  const [size, set] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => set((s) => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
    read();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);
  return [ref, size];
}

/** A media query as state. */
export function useMedia(query: string): boolean {
  const [m, set] = useState(() => (typeof window !== "undefined" && window.matchMedia ? window.matchMedia(query).matches : false));
  useEffect(() => {
    const q = window.matchMedia?.(query);
    if (!q) return;
    const on = () => set(q.matches);
    on();
    q.addEventListener?.("change", on);
    return () => q.removeEventListener?.("change", on);
  }, [query]);
  return m;
}

export interface PaneEdgeProps {
  /** Which edge of its pane this sits on. */
  side: "start" | "end" | "top" | "bottom";
  value: number;
  onChange: (px: number) => void;
  min: number;
  max: number;
  label: string;
  /** Double click and Home return here. */
  reset: number;
}

/** The hairline between panes, 8 px of grab. Arrows move it 16 px. */
export function PaneEdge({ side, value, onChange, min, max, label, reset }: PaneEdgeProps) {
  const horizontal = side === "start" || side === "end";
  const clampTo = (n: number) => Math.round(Math.max(min, Math.min(max, n)));
  const sign = side === "start" || side === "top" ? -1 : 1;
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget;
    const x0 = horizontal ? e.clientX : e.clientY;
    const v0 = value;
    el.setPointerCapture(e.pointerId);
    el.classList.add("nx-on");
    const mv = (ev: PointerEvent) => onChange(clampTo(v0 + sign * ((horizontal ? ev.clientX : ev.clientY) - x0)));
    const up = () => {
      el.classList.remove("nx-on");
      el.removeEventListener("pointermove", mv);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
    };
    el.addEventListener("pointermove", mv);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  };
  const onKeyDown = (e: RKeyboardEvent) => {
    const d = e.key === (horizontal ? "ArrowLeft" : "ArrowUp") ? -16 : e.key === (horizontal ? "ArrowRight" : "ArrowDown") ? 16 : 0;
    if (d) onChange(clampTo(value + sign * d));
    else if (e.key === "Home") onChange(clampTo(reset));
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <div
      role="separator"
      aria-label={label}
      aria-orientation={horizontal ? "vertical" : "horizontal"}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      className={cx("nx-edge", `nx-edge-${side}`)}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onDoubleClick={() => onChange(clampTo(reset))}
    />
  );
}

/** A remembered size, clamped to what fits now. The stored value survives a small window. */
export function usePaneSize(key: string, initial: number, min: number, max: number): [number, (n: number) => void] {
  const [stored, set] = useStored<number | null>(`helios.next.pane.${key}`, null);
  const v = stored ?? initial;
  return [Math.round(Math.max(min, Math.min(max, v))), set];
}

/**
 * Two panes with a hairline that moves. `size` belongs to the pane named by
 * `fixed`; the other takes the rest.
 */
export function SplitPane({ id, axis, fixed, initial, min, max, children, label, hidden, className }: {
  id: string;
  axis: "x" | "y";
  fixed: "first" | "second";
  initial: number;
  min: number;
  max: number;
  label: string;
  /** The fixed pane is not shown (its size is kept). */
  hidden?: boolean;
  children: [ReactNode, ReactNode];
  className?: string;
}) {
  const [size, set] = usePaneSize(id, initial, min, max);
  const track = hidden ? "0px" : `${size}px`;
  const style: CSSProperties =
    axis === "x"
      ? { gridTemplateColumns: fixed === "first" ? `${track} minmax(0,1fr)` : `minmax(0,1fr) ${track}` }
      : { gridTemplateRows: fixed === "first" ? `${track} minmax(0,1fr)` : `minmax(0,1fr) ${track}` };
  const edge = (
    <PaneEdge side={axis === "x" ? (fixed === "first" ? "end" : "start") : fixed === "first" ? "bottom" : "top"} value={size} onChange={set} min={min} max={max} label={label} reset={initial} />
  );
  const pane = (which: "first" | "second") => (
    <div className={cx("nx-splitpane", which === fixed && "nx-fixedpane")} hidden={which === fixed && hidden}>
      {children[which === "first" ? 0 : 1]}
      {which === fixed && !hidden && edge}
    </div>
  );
  return (
    <div className={cx("nx-split", className)} style={style} data-axis={axis}>
      {pane("first")}
      {pane("second")}
    </div>
  );
}

/** Collapsed sections, groups, folds: remembered per key. */
export function useFold(key: string, initial = false): [boolean, (v: boolean) => void] {
  return useStored<boolean>(`helios.next.fold.${key}`, initial);
}

export const useLatest = <T,>(v: T) => {
  const r = useRef(v);
  r.current = v;
  return r;
};
export function useEvent<A extends unknown[], R>(fn: (...a: A) => R): (...a: A) => R {
  const r = useLatest(fn);
  return useCallback((...a: A) => r.current(...a), [r]);
}
