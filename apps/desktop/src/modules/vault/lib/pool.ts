/**
 * Run `worker` over `items` with at most `limit` in flight. Workers pull from a
 * shared cursor, so a slow item never stalls the rest. Stops handing out new
 * items once `signal` aborts (in-flight ones finish their own abort handling).
 * Resolves when every started worker has settled; a worker that throws is the
 * caller's bug — the pool rethrows the first error after the others settle.
 */
export async function runPool<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<void>,
  signal?: AbortSignal,
): Promise<void> {
  let next = 0;
  let firstError: unknown = null;
  async function lane() {
    while (next < items.length) {
      if (signal?.aborted) return;
      const i = next++;
      try {
        await worker(items[i] as T, i);
      } catch (e) {
        if (firstError === null) firstError = e;
      }
    }
  }
  const lanes = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, lane);
  await Promise.all(lanes);
  if (firstError !== null) throw firstError;
}

/** At most `limit` pieces of work at a time, whoever asks. */
export function makeGate(limit: number): <T>(work: () => Promise<T>) => Promise<T> {
  let free = limit;
  const waiting: (() => void)[] = [];
  return async (work) => {
    if (free > 0) free--;
    else await new Promise<void>((go) => waiting.push(go));
    try {
      return await work();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else free++;
    }
  };
}

/** Reading what a new version refers to must not hold up the check-in it follows. */
const recordGate = makeGate(2);
export function recordLater(work: () => Promise<unknown>): void {
  void recordGate(work).catch(() => {});
}
