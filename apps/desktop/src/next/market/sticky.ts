import { useRef } from "react";

/**
 * What a list shows beside it: what was chosen, else what it showed last, else
 * the first. Without the middle one, a row that moves or a list that reloads
 * would swap the thing under the hand, and the next press would hit another.
 */
export function useSticky(selected: string | null, ids: readonly string[], settled = true): string | null {
  const last = useRef<string | null>(null);
  const id = selected !== null && ids.includes(selected) ? selected : last.current !== null && ids.includes(last.current) ? last.current : (ids[0] ?? null);
  // Nothing is remembered of a list that is still coming in: its first row is not yet the first.
  if (settled) last.current = id;
  return id;
}
