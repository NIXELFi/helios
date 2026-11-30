import { useCallback, useEffect, useState } from "react";
import { useSupabaseClient } from "@helios/auth";
import { fetchAllRows } from "./paginate";
import type { FileId, QueryResult, UserId, Version, VersionId } from "./types";

/** One check-in, without its data card. */
export type RecentVersion = Pick<Version, "file_id" | "version_num" | "sha256" | "size_bytes" | "comment" | "created_at"> & { id: VersionId; author_id: UserId | null };

/**
 * Every check-in since a moment, newest first, across vaults the caller can
 * read (callers keep the ids they know). The catalog holds only the newest
 * version per file, so counting check-ins from it undercounts.
 */
export function useRecentVersions(since: string | null, stamp?: unknown): QueryResult<RecentVersion[]> & { forIds: (has: (id: FileId) => boolean) => RecentVersion[] } {
  const client = useSupabaseClient();
  const [data, setData] = useState<RecentVersion[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!since) return;
    let mounted = true;
    setLoading(true);
    setError(null);
    (async () => {
      const { rows, error: err } = await fetchAllRows<RecentVersion>(
        () => (client.from("versions") as any)
          .select("id,file_id,version_num,sha256,size_bytes,author_id,comment,created_at")
          .gt("created_at", since)
          .order("created_at", { ascending: false })
          .order("id", { ascending: true }),
        () => !mounted,
      );
      if (!mounted) return;
      if (err) setError(err);
      else setData(rows);
      setLoading(false);
    })();
    return () => {
      mounted = false;
    };
  }, [client, since, tick, stamp]);

  const refetch = useCallback(() => setTick((t) => t + 1), []);
  const forIds = useCallback((has: (id: FileId) => boolean) => (data ?? []).filter((v) => has(v.file_id)), [data]);
  return { data, loading, error, refetch, forIds };
}
