// What a moved version count means for the catalog, without pulling it again.
//
// The cursor probe says "N more versions in this vault". Realtime has usually
// put them into the catalog already, so the answer is mostly "nothing to do".
// The read below asks for this vault's versions since the last time the count
// was accounted for, and each is checked against the catalog: a file that is
// behind is re-read by id. Only a count the read does not explain (a version
// with an older date, as an import writes, or one this user cannot see) still
// pulls the whole catalog.

import { useCallback, useEffect, useRef } from "react";
import type { FileId, VaultFile, VaultId } from "./types";

/** This many versions or more in one read: the whole catalog is pulled instead. */
export const DELTA_CAP = 200;

export interface DeltaRow { id: string; file_id: FileId; created_at: string }

/** Is timestamp `a` later than `b`? Both are the server's, sometimes in two spellings. */
function after(a: string, b: string): boolean {
  const x = Date.parse(a);
  const y = Date.parse(b);
  return Number.isNaN(x) || Number.isNaN(y) || x === y ? a > b : x > y;
}

/** The newest version date the catalog of this vault holds, or "". */
export function newestVersionAt(files: VaultFile[] | null | undefined, vaultId: VaultId): string {
  let max = "";
  for (const f of files ?? []) {
    const t = f.vault_id === vaultId ? f.latest?.created_at : undefined;
    if (t && (!max || after(t, max))) max = t;
  }
  return max;
}

/**
 * `rows`: this vault's versions dated at or after `mark`, newest first.
 * `moved`: how far the version count moved since it was last accounted for.
 *
 * Rows later than the mark are the versions that moved it. Fewer of them than
 * the count moved, a count that went down, an empty or a full read: not
 * explained, pull everything. Otherwise only the files whose newest row is not
 * what the catalog points at are behind.
 */
export function readDelta(
  rows: DeltaRow[] | null,
  mark: string,
  moved: number,
  catalog: VaultFile[],
): { full: true } | { full: false; ids: FileId[]; mark: string } {
  if (!rows || rows.length === 0 || rows.length >= DELTA_CAP || moved < 0) return { full: true };
  let fresh = 0;
  let newestAt = mark;
  const newest = new Map<FileId, string>();
  for (const r of rows) {
    if (after(r.created_at, mark)) fresh++;
    if (after(r.created_at, newestAt)) newestAt = r.created_at;
    if (!newest.has(r.file_id)) newest.set(r.file_id, r.id);
  }
  if (fresh < moved) return { full: true };
  for (const f of catalog) if (f.latest && newest.get(f.id) === f.latest_version_id) newest.delete(f.id);
  return { full: false, ids: [...newest.keys()], mark: newestAt };
}

export function useCheckInDelta(o: {
  // Typed loosely like the other query helpers (see paginate.ts).
  client: { from: (table: string) => any };
  vaultId: VaultId | null | undefined;
  files: VaultFile[] | null | undefined;
  refetchAll: () => void;
  refreshIds: (ids: FileId[]) => void;
}) {
  const { client, vaultId, files, refetchAll, refreshIds } = o;
  const filesRef = useRef(files);
  filesRef.current = files;
  const vaultRef = useRef(vaultId);
  vaultRef.current = vaultId;

  // The newest version date already accounted for. It must NOT follow the
  // catalog: a version realtime patched in would then be missing from the next
  // read, the moved count would look unexplained, and every check-in pulled
  // the whole catalog again in every open window.
  const markRef = useRef("");
  useEffect(() => { markRef.current = ""; }, [vaultId]);
  useEffect(() => {
    if (markRef.current || !vaultId) return;
    markRef.current = newestVersionAt(files, vaultId);
  }, [files, vaultId]);

  /** A full pull was asked for: everything up to what the catalog shows is covered by it. */
  const covered = useCallback(() => {
    if (!vaultId) return;
    const at = newestVersionAt(filesRef.current, vaultId);
    if (at && (!markRef.current || after(at, markRef.current))) markRef.current = at;
  }, [vaultId]);

  /** The version count moved by `moved` and nothing else pulled the catalog. */
  const run = useCallback(async (moved: number) => {
    const vid = vaultId;
    const mark = markRef.current;
    if (!vid || !mark) { refetchAll(); return; }
    let rows: DeltaRow[] | null = null;
    try {
      // Scoped to this vault by the parent file; the FK is named because files
      // and versions point at each other both ways (see vault-cursor.ts).
      const { data, error } = await client.from("versions")
        .select("id,file_id,created_at,files!versions_file_id_fkey!inner(vault_id)")
        .eq("files.vault_id", vid)
        .gte("created_at", mark)
        .order("created_at", { ascending: false })
        .limit(DELTA_CAP);
      if (!error) rows = (data ?? []) as DeltaRow[];
    } catch {
      rows = null;
    }
    if (vaultRef.current !== vid) return; // another vault's answer
    const verdict = readDelta(rows, mark, moved, filesRef.current ?? []);
    if (verdict.full) {
      covered();
      refetchAll();
      return;
    }
    if (after(verdict.mark, markRef.current)) markRef.current = verdict.mark;
    if (verdict.ids.length > 0) refreshIds(verdict.ids);
  }, [client, vaultId, refetchAll, refreshIds, covered]);

  return { run, covered };
}
