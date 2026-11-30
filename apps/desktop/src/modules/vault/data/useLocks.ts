import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSupabaseClient } from "@helios/auth";
import type { Lock, QueryResult } from "./types";
import { fetchAllRows } from "./paginate";
import { subscribeLockChanges } from "./lock-events";
import {
  applyOverlay,
  getLockOverlay,
  reconcileLockOverlay,
  subscribeLockOverlay,
} from "./lock-overlay";

/** Same active-lock set (id, file, holder, release state)? Used to keep the
 *  previous array identity across a refetch that changed nothing, so consumers
 *  keyed on `locks` (useAutoSync's pass, memoised joins) don't churn. */
function sameLocks(a: Lock[], b: Lock[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!;
    const y = b[i]!;
    if (
      x.id !== y.id ||
      x.file_id !== y.file_id ||
      x.user_id !== y.user_id ||
      x.released_at !== y.released_at ||
      x.force_released_by !== y.force_released_by
    ) {
      return false;
    }
  }
  return true;
}

let readsBegun = 0;
/** The number of the newest read of the lock list that has begun in this window.
 *  A list whose `asOf` is higher was read after this was asked. */
export const lockReadsBegun = (): number => readsBegun;

/** A read that has not answered by then no longer holds the next one up. */
export const LOCKS_HUNG_MS = 10_000;

interface LockReader {
  client: ReturnType<typeof useSupabaseClient>;
  alive: boolean;
  request: () => void;
}

function makeReader(
  client: LockReader["client"],
  on: { begin: () => void; land: (seq: number, rows: Lock[], err: Error | null) => void; rest: () => void },
): LockReader {
  const flying = new Map<number, number>();
  let landed = 0;
  let queued = false;
  const young = () => [...flying].some(([seq, at]) => seq > landed && Date.now() - at < LOCKS_HUNG_MS);
  const begin = () => {
    const seq = ++readsBegun;
    flying.set(seq, Date.now());
    queued = false;
    on.begin();
    const late = setTimeout(() => {
      if (r.alive && queued && flying.has(seq) && !young()) begin();
    }, LOCKS_HUNG_MS);
    // Paginated: locks is cross-vault and once total active locks
    // crossed PostgREST's 1,000-row default it would silently truncate,
    // which is how auto-sync could clobber a user holding a lock that
    // fell off the response window.
    void fetchAllRows<Lock>(
      // Stable ORDER BY for safe pagination, see paginate.ts.
      () => (client.from("locks") as any)
        .select("*")
        .is("released_at", null)
        .order("id", { ascending: true }),
      () => !r.alive || seq < landed,
    ).catch((e: unknown) => ({ rows: [] as Lock[], error: e instanceof Error ? e : new Error(String(e)) })).then(({ rows, error }) => {
      clearTimeout(late);
      flying.delete(seq);
      if (!r.alive || seq < landed) return;
      landed = seq;
      on.land(seq, rows, error);
      if (queued && !young()) begin();
      else if (![...flying.keys()].some((s) => s > landed)) on.rest();
    });
  };
  const r: LockReader = {
    client,
    alive: true,
    request: () => {
      if (young()) queued = true;
      else begin();
    },
  };
  return r;
}

/** Window in which repeated lock-list refetch requests share one pull. */
export const LOCKS_COALESCE_MS = 250;

/**
 * Every active lock, across vaults.
 *
 * `overlay: false` reads only what the server said. The optimistic overlay the
 * lock mutations write is a guess about a lock; the new look never shows (or
 * lets auto-sync act on) a guess, so it opts out. Default true.
 */
export function useLocks(opts: { overlay?: boolean } = {}): QueryResult<Lock[]> & { /** The read `data` came from (`lockReadsBegun`). */ asOf: number } {
  const overlay = opts.overlay !== false;
  const client = useSupabaseClient();
  const [data, setData] = useState<Lock[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [tick, setTick] = useState(0);
  // Re-render (no refetch) when the optimistic lock overlay changes, so an
  // actor's own checkout/cancel shows on the pill this frame.
  const [overlayTick, setOverlayTick] = useState(0);
  useEffect(() => {
    if (!overlay) return;
    return subscribeLockOverlay(() => setOverlayTick((t) => t + 1));
  }, [overlay]);

  // Subscribe to in-window lock mutations so a successful acquire/release/
  // force-unlock triggers an immediate refetch — instead of waiting for the
  // useVaultRealtime onLock event to land. Closes the brief staleness
  // window that the audit identified.
  // Coalesced refetch: one add or check-in signals a lock change several times
  // within a few hundred ms (the local notify, the realtime lock event, the
  // cursor reconcile). Each used to start its own paginated pull of every
  // active lock; now the first starts at once and the rest of the burst
  // (inside LOCKS_COALESCE_MS) shares one follow-up pull.
  const refetchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refetchPendingRef = useRef(false);
  useEffect(() => () => {
    if (refetchTimerRef.current) clearTimeout(refetchTimerRef.current);
    refetchTimerRef.current = null;
    refetchPendingRef.current = false;
  }, []);
  // Leading edge: an idle hook refetches AT ONCE (a fresh checkout must not
  // wait); further requests inside the window collapse into one trailing pull.
  const refetch = useCallback(() => {
    if (refetchTimerRef.current) {
      refetchPendingRef.current = true;
      return;
    }
    setTick((t) => t + 1);
    const close = () => {
      if (refetchPendingRef.current) {
        refetchPendingRef.current = false;
        setTick((t) => t + 1);
        refetchTimerRef.current = setTimeout(close, LOCKS_COALESCE_MS);
      } else {
        refetchTimerRef.current = null;
      }
    };
    refetchTimerRef.current = setTimeout(close, LOCKS_COALESCE_MS);
  }, []);

  useEffect(() => subscribeLockChanges(refetch), [refetch]);

  // Reads are numbered when they begin. One that is under way is never thrown
  // away for a newer request: every lock event used to supersede it, so a
  // teammate's bulk check-out could starve the list for as long as it ran. The
  // newer request waits its turn, unless the read before it seems to hang.
  // Whatever lands, an older answer never replaces a newer one.
  const [asOf, setAsOf] = useState(0);
  const reader = useRef<LockReader | null>(null);
  useEffect(() => {
    if (reader.current?.client !== client || !reader.current.alive) {
      if (reader.current) reader.current.alive = false;
      reader.current = makeReader(client, {
        begin: () => {
          setLoading(true);
          setError(null);
        },
        land: (seq, rows, err) => {
          if (err) {
            setError(err);
            setData(null);
          } else {
            // Drop optimistic overlay entries the server now confirms, then publish
            // the canonical rows: applyOverlay below reflects the reduced overlay.
            reconcileLockOverlay(rows);
            setData((prev) => (prev && sameLocks(prev, rows) ? prev : rows));
            setAsOf(seq);
          }
        },
        rest: () => setLoading(false),
      });
    }
    reader.current.request();
  }, [client, tick]);
  useEffect(() => () => {
    if (reader.current) reader.current.alive = false;
  }, []);

  // Project the optimistic overlay onto the canonical list. Same reference as
  // `data` when the overlay is empty (the common case), so this adds no churn.
  const view = useMemo(
    () => (data === null ? null : overlay ? applyOverlay(data, getLockOverlay()) : data),
    [data, overlayTick, overlay],
  );
  return { data: view, loading, error, refetch, asOf };
}
