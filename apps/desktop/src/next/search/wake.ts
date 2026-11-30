import { useSyncExternalStore } from "react";

/** The panel has been opened in this window. Sources load nothing before that. */
let woken = false;
let open = false;
const subs = new Set<() => void>();
const emit = () => {
  for (const s of subs) s();
};
export function setSearchOpen(v: boolean): void {
  if (v) woken = true;
  if (open === v && woken) {
    emit();
    return;
  }
  open = v;
  emit();
}
const sub = (cb: () => void) => {
  subs.add(cb);
  return () => void subs.delete(cb);
};
export const useSearchWoken = (): boolean => useSyncExternalStore(sub, () => woken, () => false);
export const useSearchOpen = (): boolean => useSyncExternalStore(sub, () => open, () => false);
