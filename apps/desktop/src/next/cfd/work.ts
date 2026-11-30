/* Scoring a car takes tens of milliseconds a time. Done in slices, off the hand, and remembered by content. */
import { useEffect, useState } from "react";

const done = new Map<string, unknown>();
const LIMIT = 240;

export type Work<T> = () => Generator<unknown, T, void>;

/** Null while it is being worked out. `key` null does nothing. A new key drops the old work. */
export function useWork<T>(key: string | null, make: Work<T>): { value: T | null; busy: boolean; error: string | null } {
  const [, bump] = useState(0);
  const [error, setError] = useState<{ key: string; text: string } | null>(null);
  const has = key !== null && done.has(key);
  useEffect(() => {
    if (key === null || done.has(key)) return;
    let off = false;
    let t: ReturnType<typeof setTimeout>;
    let it: ReturnType<Work<T>>;
    const step = () => {
      if (off) return;
      const t0 = performance.now();
      try {
        it ??= make();
        do {
          const r = it.next();
          if (r.done) {
            if (done.size > LIMIT) done.delete(done.keys().next().value!);
            done.set(key, r.value);
            bump((n) => n + 1);
            return;
          }
        } while (performance.now() - t0 < 12);
      } catch (e) {
        setError({ key, text: e instanceof Error ? e.message : String(e) });
        return;
      }
      t = setTimeout(step, 8);
    };
    t = setTimeout(step, 30);
    return () => {
      off = true;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return { value: has ? (done.get(key!) as T) : null, busy: key !== null && !has && error?.key !== key, error: error?.key === key ? error!.text : null };
}

/** For a generator that wants a remembered piece: compute once per key, yield between pieces. */
export function remembered<T>(key: string, make: () => T): T {
  if (done.has(key)) return done.get(key) as T;
  const v = make();
  done.set(key, v);
  return v;
}
export const __clearWork = () => done.clear();
