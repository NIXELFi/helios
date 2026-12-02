import { useEffect, useSyncExternalStore } from "react";

/**
 * Reasons this window must not restart right now: a report half typed, a job
 * running, a check-in being sent. Anything may hold; the auto update countdown
 * waits while the list is not empty and says why.
 */
const reasons = new Map<string, string>();
const listeners = new Set<() => void>();
let snapshot: readonly string[] = [];

function emit() {
  const next = [...new Set(reasons.values())];
  if (next.length === snapshot.length && next.every((r, i) => r === snapshot[i])) return;
  snapshot = next;
  for (const l of listeners) l();
}

/** Hold a vault transfer. Several at once are said once. */
let held = 0;
export const holdVault = () => registerBusy(`vault:${++held}`, "The vault is sending or getting files");

/** Hold. Call the returned function to let go (idempotent). */
export function registerBusy(key: string, reason: string): () => void {
  reasons.set(key, reason);
  emit();
  let live = true;
  return () => {
    if (!live) return;
    live = false;
    if (reasons.get(key) === reason) reasons.delete(key);
    emit();
  };
}

export const busyReasons = (): readonly string[] => snapshot;

export function useBusyReasons(): readonly string[] {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
    busyReasons,
    busyReasons,
  );
}

/** Hold while `reason` is a string. */
export function useBusy(key: string, reason: string | null | false | undefined): void {
  useEffect(() => {
    if (!reason) return;
    return registerBusy(key, reason);
  }, [key, reason]);
}

/** Tests only. */
export function __resetBusy() {
  reasons.clear();
  emit();
}
