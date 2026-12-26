// Which fit is running and how far it got. Lives outside React so a run
// keeps reporting when the user browses to another block and back.

import { useSyncExternalStore } from "react";
import type { FitProgress } from "./execute";

export interface RunState {
  fitId: string;
  /** Step ids in this run, in order. */
  stepIds: string[];
  progress: FitProgress | null;
}

let state: RunState | null = null;
const subs = new Set<() => void>();

export function setRunState(next: RunState | null): void {
  state = next;
  subs.forEach((f) => f());
}

export const getRunState = (): RunState | null => state;

export function useRunState(): RunState | null {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => state,
  );
}
