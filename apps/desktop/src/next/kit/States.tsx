import { useEffect, useState, type ReactNode } from "react";
import { IconAlertCircle } from "@tabler/icons-react";
import { Button } from "./Button";
import { Icon } from "./Icon";
import { errorText } from "./errors";
import { dateText } from "./format";
import { requestSignIn } from "../../lib/open-auth";

/** Nothing for the first 300 ms: a fast answer never flashes a skeleton. */
export function useLate(on: boolean, ms = 300): boolean {
  const [late, set] = useState(false);
  useEffect(() => {
    if (!on) {
      set(false);
      return;
    }
    const t = setTimeout(() => set(true), ms);
    return () => clearTimeout(t);
  }, [on, ms]);
  return late;
}

/** Bars at row rhythm. Say what is being read when it takes long. */
/** As long as names are: no slope runs through them. */
const NAMES = [41, 29, 54, 35, 47, 26, 38];

export function LoadingRows({ rows = 12, label, rowHeight = 28, delay = 300 }: { rows?: number; label?: ReactNode; rowHeight?: number; delay?: number }) {
  const show = useLate(true, delay);
  const slow = useLate(true, 1200);
  return (
    <div className="nx-loading" role="status" aria-label="Loading">
      {show && Array.from({ length: rows }, (_, i) => (
        <div key={i} style={{ height: rowHeight }}>
          <i style={{ width: 26, height: 18 }} />
          <i style={{ width: `${NAMES[i % NAMES.length]}%` }} />
          <i style={{ width: 64, marginLeft: "auto" }} />
        </div>
      ))}
      {slow && label && <p className="nx-q">{label}</p>}
    </div>
  );
}

/** A picture that fits the place, one sentence, one action. No circle behind it. */
export function Empty({ picture, children, action, note }: { picture?: ReactNode; children: ReactNode; action?: ReactNode; note?: ReactNode }) {
  return (
    <div className="nx-empty">
      {picture}
      <p>{children}</p>
      {note && <p className="nx-q nx-s12">{note}</p>}
      {action}
    </div>
  );
}

/** The server no longer takes this session. Every module says it the same way. */
export const isExpired = (detail: string | null | undefined): boolean => /jwt (has )?expired|invalid jwt|PGRST30[123]/i.test(detail ?? "");

/** In words, on the object, with Try again and Copy details. `page` when it stands for the whole screen. */
export function ErrorBlock({ children, detail, onRetry, retryLabel = "Try again", busy, page }: { children: ReactNode; detail?: string | null; onRetry?: () => void; retryLabel?: string; busy?: boolean; page?: boolean }) {
  const [copied, setCopied] = useState(false);
  const expired = isExpired(detail);
  // The server's own sentences are printed; what it wrote for machines is only copied.
  const why = errorText(detail);
  return (
    <div className={page ? "nx-errorblock nx-errorpage" : "nx-errorblock"} role="alert">
      {/* A red rule and a mark, so it never reads as an empty place. No red ground. */}
      <div className="nx-errorhead"><Icon as={IconAlertCircle} className="nx-erroric" /><p>{children}</p></div>
      {why && why !== children && <p className="nx-q nx-s12 nx-seltext">{why}</p>}
      <div className="nx-actions">
        {expired && <Button onClick={requestSignIn}>Sign in again...</Button>}
        {onRetry && <Button busy={busy} onClick={onRetry}>{retryLabel}</Button>}
        {detail && (
          <Button onClick={() => void navigator.clipboard?.writeText(detail).then(() => setCopied(true)).catch(() => {})}>
            {copied ? "Copied" : "Copy details"}
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * Which of the five a list is in. "Empty" is impossible before one success, and
 * a failed refresh keeps what it had and says how old it is.
 */
export type Load<T> =
  | { state: "loading" }
  | { state: "failed"; error: string }
  | { state: "empty"; stale: Date | null; error: string | null }
  | { state: "data"; data: T; stale: Date | null; error: string | null };

export function loadState<T>(q: { data: T | null | undefined; loading: boolean; error: unknown; loadedAt?: Date | null; isEmpty: (d: T) => boolean; everLoaded: boolean }): Load<T> {
  const msg = q.error ? (q.error instanceof Error ? q.error.message : typeof q.error === "object" && q.error && "message" in q.error ? String((q.error as { message: unknown }).message) : String(q.error)) : null;
  if (!q.everLoaded || q.data === null || q.data === undefined) return msg && !q.loading ? { state: "failed", error: msg } : { state: "loading" };
  const stale = msg ? (q.loadedAt ?? null) : null;
  return q.isEmpty(q.data) ? { state: "empty", stale, error: msg } : { state: "data", data: q.data, stale, error: msg };
}

/** For the toolbar's second line. */
export const staleText = (at: Date | null): string => (at ? `From ${dateText(at, { time: true })}` : "");

/**
 * Changes from other people do not move rows under the hand. While `holding`,
 * the list stays as it was and `pending` counts what is waiting.
 */
export function useHeld<T>(live: T, holding: boolean, differs: (a: T, b: T) => number): { shown: T; pending: number; release: () => void } {
  const [shown, set] = useState(live);
  const pending = shown === live ? 0 : differs(shown, live);
  useEffect(() => {
    if (!holding || differs(shown, live) === 0) set(live);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, holding]);
  return { shown, pending: holding ? pending : 0, release: () => set(live) };
}
