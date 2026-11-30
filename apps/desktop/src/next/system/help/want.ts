import { useSyncExternalStore } from "react";

/** A page someone asked for before Help was on screen (Search, a button elsewhere). Taken once. */
let wanted: string | null = null;
let tick = 0;
const subs = new Set<() => void>();
export function wantHelp(slug: string): void {
  wanted = slug;
  tick++;
  for (const s of subs) s();
}
export function takeWanted(): string | null {
  const w = wanted;
  wanted = null;
  return w;
}
export const useWantTick = (): number => useSyncExternalStore((cb) => { subs.add(cb); return () => void subs.delete(cb); }, () => tick, () => 0);
