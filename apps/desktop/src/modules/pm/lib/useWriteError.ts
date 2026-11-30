import { useEffect } from "react";
import { usePmStore, type WriteError } from "./pmStore";

/**
 * The last failed write, and when it may go away. A PARTIAL write leaves the
 * screen disagreeing with the server until the forced reload lands, so it never
 * times out: it is the only sign that what is on screen was rewritten under the
 * user. Everything else clears itself after `ms` (null: never).
 */
export function useWriteError(ms: number | null): {
  error: WriteError | null;
  clear: () => void;
  retryReload: () => void;
} {
  const error = usePmStore((s) => s.lastWriteError);
  const clear = usePmStore((s) => s.clearWriteError);
  const retryReload = usePmStore((s) => s.retryWriteErrorReload);
  useEffect(() => {
    if (!error || error.needsReload || ms === null) return;
    const t = setTimeout(clear, ms);
    return () => clearTimeout(t);
  }, [error, clear, ms]);
  return { error, clear, retryReload };
}
