/** Said when an assembly's references were written. Whoever shows what assemblies hold reads again (useVaultBom). */
type Listener = () => void;
const listeners = new Set<Listener>();

/** A check-in of many says it many times: one read, this long after the last. */
export const REFS_SETTLE_MS = 700;
/** A check-in that never pauses is still read this often. */
const REFS_MAX_WAIT_MS = 10_000;

export function subscribeRefsWritten(cb: Listener): () => void {
  listeners.add(cb);
  return () => void listeners.delete(cb);
}

let timer: ReturnType<typeof setTimeout> | null = null;
let since = 0;

export function notifyRefsWritten(): void {
  const now = Date.now();
  if (timer === null) since = now;
  else clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    for (const cb of [...listeners]) cb();
  }, Math.max(0, Math.min(REFS_SETTLE_MS, since + REFS_MAX_WAIT_MS - now)));
}
