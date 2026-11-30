import { useEffect, useRef, useState } from "react";
import { useVersions } from "../../modules/vault/data/useVersions";
import type { FileId, Version, VersionId } from "../../modules/vault/data/types";

/**
 * A file's versions, oldest first. Reads again when a new one lands (the hook
 * alone only does when the file changes) and keeps the old list meanwhile.
 */
export function useFileVersions(fileId: FileId | null, latestVersionId: VersionId | null): { versions: Version[] | null; loading: boolean; error: string | null; refetch: () => void } {
  const q = useVersions(fileId ?? undefined);
  const { refetch } = q;
  const [kept, setKept] = useState<{ id: FileId; rows: Version[] } | null>(null);
  useEffect(() => {
    if (q.data && fileId && q.data.every((v) => v.file_id === fileId)) setKept({ id: fileId, rows: [...q.data].reverse() });
  }, [q.data, fileId]);
  const last = useRef<{ file: FileId | null; version: VersionId | null }>({ file: null, version: null });
  useEffect(() => {
    const l = last.current;
    last.current = { file: fileId, version: latestVersionId };
    if (fileId && l.file === fileId && l.version !== latestVersionId) refetch();
  }, [fileId, latestVersionId, refetch]);
  const rows = kept && kept.id === fileId ? kept.rows : null;
  return { versions: rows, loading: q.loading && !rows, error: q.error ? q.error.message : null, refetch };
}
