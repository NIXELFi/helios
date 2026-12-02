import { useRef, type MouseEvent } from "react";

/** For `onClick` around rows or tiles: a press on one of them, not a key that walks over it. With Details hidden it brings them back. */
export const onRowPress = (show: () => void, rows = "[data-id]") => (e: MouseEvent): void => {
  if ((e.target as Element).closest?.(rows)) show();
};

const PAIR_MS = 500;
const PAIR_PX = 6;

/**
 * The list may move under a still pointer between the two presses of a double
 * click (it scrolled, a strip opened, rows were sorted anew). The second press
 * belongs to the row of the first one, whatever stands there by then.
 */
export function usePresses() {
  const first = useRef<{ id: string; x: number; y: number; at: number } | null>(null);
  const second = useRef<string | null>(null);
  return useRef({
    /** Call on every press. True when it is the second half of a pair that began on another row: do not select. */
    strayed(id: string | null, e: { clientX: number; clientY: number }): boolean {
      const f = first.current;
      const now = performance.now();
      const pair = f !== null && now - f.at < PAIR_MS && Math.abs(e.clientX - f.x) <= PAIR_PX && Math.abs(e.clientY - f.y) <= PAIR_PX;
      if (pair) {
        second.current = f.id;
        first.current = null;
        return f.id !== id;
      }
      second.current = null;
      first.current = id === null ? null : { id, x: e.clientX, y: e.clientY, at: now };
      return false;
    },
    /** The row a double click is about. `under` is what the pointer is over now. */
    opened(under: string | null): string | null {
      const id = second.current ?? under;
      second.current = null;
      return id;
    },
  }).current;
}
