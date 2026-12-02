import { useSyncExternalStore } from "react";

/** Something outside Projects and Today (Search) wants the tasks. Loads them once per sign in. */
let woken = false;
const subs = new Set<() => void>();
export function wakeProjects(): void {
  if (woken) return;
  woken = true;
  for (const s of subs) s();
}
export function sleepProjects(): void {
  if (!woken) return;
  woken = false;
  for (const s of subs) s();
}
export const useWoken = (): boolean =>
  useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    () => woken,
    () => false,
  );
