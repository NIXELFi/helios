import { useEffect, useMemo, useState } from "react";
import type { Version } from "../../modules/vault/data/types";

/** References are written after the version is listed. Older than this, there are none. */
const FRESH_MS = 60_000;
/** Somebody else's check-in says nothing here: looked at again this long after, and then no more. */
const AGAIN_MS = [5_000, 20_000];

/** Of versions without references, the ones young enough that they may still be coming (by id). Reads again for them. */
export function useReading(unread: readonly Pick<Version, "id" | "created_at">[], refetch: () => void): ReadonlySet<string> {
  /** Waited for long enough. By this clock: the server's may be ahead of it. */
  const [over, setOver] = useState<ReadonlySet<string>>(new Set());
  const young = unread.filter((x) => !over.has(x.id) && Date.now() - Date.parse(x.created_at) < FRESH_MS);
  const key = young.map((x) => x.id).sort().join(" ");
  const left = young.reduce((m, x) => Math.max(m, FRESH_MS - Math.max(0, Date.now() - Date.parse(x.created_at))), 0);
  useEffect(() => {
    if (!key) return;
    const timers = AGAIN_MS.map((ms) => setTimeout(refetch, ms));
    timers.push(setTimeout(() => setOver((o) => new Set([...o, ...key.split(" ")])), left));
    return () => timers.forEach(clearTimeout);
    // How long is left is counted from when they were first seen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, refetch]);
  return useMemo(() => new Set(key ? key.split(" ") : []), [key]);
}
