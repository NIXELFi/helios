import { useEffect, useState } from "react";
import { useSupabaseClient } from "@helios/auth";
import type { FileId, VersionId } from "./types";
import { fetchByIdsChunked } from "./vault-bulk";
import { fetchAllRows } from "./paginate";

type SupabaseClientLike = ReturnType<typeof useSupabaseClient>;

// ---------------------------------------------------------------------------
// Pure helper — extracted so it can be unit-tested without a live DB
// ---------------------------------------------------------------------------

/** Raw shapes the helper operates on (subset of what the DB returns). */
interface _RefRow       { parent_version_id: string }
interface _VersionRow   { id: string; file_id: string }
interface _FileRow      { id: string; name: string; latest_version_id: string | null; deleted_at?: string | null }

/**
 * Given the raw rows fetched during a where-used query, return only the
 * parents whose referencing version IS their file's current latest version
 * AND whose file has not been soft-deleted.
 *
 * This matches SolidWorks PDM behaviour: only the HEAD revision of each
 * assembly counts as a live "user" of the child part.
 */
export function filterWhereUsedToLatest(
  refs: _RefRow[],
  versionsById: Map<string, _VersionRow>,
  filesById: Map<string, _FileRow>,
): WhereUsedRow[] {
  const seen = new Set<string>();
  const result: WhereUsedRow[] = [];
  for (const ref of refs) {
    const version = versionsById.get(ref.parent_version_id);
    if (!version) continue;
    const file = filesById.get(version.file_id);
    if (!file) continue;                          // soft-deleted parents were excluded from filesById
    if (file.deleted_at) continue;               // belt-and-suspenders soft-delete guard
    if (file.latest_version_id !== ref.parent_version_id) continue; // stale ref — not current head
    if (seen.has(file.id)) continue;             // de-duplicate
    seen.add(file.id);
    result.push({ parentFileId: file.id, parentVersionId: ref.parent_version_id, parentName: file.name });
  }
  return result;
}

export interface ContainsRow {
  childPathHint: string;
  childFileId: FileId | null;
  childVersionId: VersionId | null;
  childName: string;   // resolved file name, or the hint's basename when unresolved
  resolved: boolean;
}
export interface WhereUsedRow {
  parentFileId: FileId;
  parentVersionId: VersionId;
  parentName: string;
}

function basename(p: string): string {
  const i = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
  return i >= 0 ? p.slice(i + 1) : p;
}

/**
 * Children referenced BY a parent version ("Contains"). Two-step query (refs,
 * then files by id) rather than a PostgREST embed — `pdm.refs` has two FKs into
 * `versions` (parent + child), which makes an embed ambiguous.
 */
export function useContains(versionId: VersionId | null) {
  return useReferenceRows(versionId, fetchContains);
}

async function fetchContains(client: SupabaseClientLike, versionId: VersionId): Promise<ContainsRow[]> {
  type Child = { child_path_hint: string; child_file_id: FileId | null; child_version_id: VersionId | null };
  const { rows, error } = await fetchAllRows<Child>(() =>
    client.from("refs").select("child_path_hint,child_file_id,child_version_id")
      .eq("parent_version_id", versionId).order("child_path_hint"),
  );
  if (error) throw error;
  const ids = [...new Set(rows.flatMap(r => r.child_file_id ? [r.child_file_id] : []))];
  const files = await fetchByIdsChunked<{ id: string; name: string; deleted_at: string | null }>(
    client, "files", "id,name,deleted_at", ids,
  );
  const names = new Map(files.filter(f => !f.deleted_at).map(f => [f.id, f.name]));
  return rows.map(r => ({
    childPathHint: r.child_path_hint,
    childFileId: r.child_file_id,
    childVersionId: r.child_version_id,
    childName: names.get(r.child_file_id ?? "") ?? basename(r.child_path_hint),
    resolved: !!r.child_file_id && names.has(r.child_file_id),
  }));
}

/**
 * Async helper: fetch the current where-used parents for a file on demand.
 * Usable outside React (e.g. in click handlers). Same query + filter logic
 * as useWhereUsed.
 */
export async function fetchWhereUsed(
  client: SupabaseClientLike,
  fileId: FileId,
): Promise<WhereUsedRow[]> {
  // Historical versions can fill a whole page before the first live parent.
  // Order by the complete refs primary key so tied parents page consistently.
  const { rows: refs, error: e1 } = await fetchAllRows<_RefRow>(() =>
    client.from("refs").select("parent_version_id").eq("child_file_id", fileId)
      .order("parent_version_id").order("child_path_hint"),
  );
  if (e1) throw e1;
  const verIds = Array.from(new Set(refs.map(r => r.parent_version_id)));
  if (!verIds.length) return [];
  // Chunked .in() to avoid the PostgREST 1 000-row cap and HTTP 414 for large
  // version-id lists (a highly-referenced part can appear in thousands of
  // assembly versions).
  const versions = await fetchByIdsChunked<{ id: string; file_id: string }>(
    client,
    "versions",
    "id,file_id",
    verIds,
  );
  const fileIds = Array.from(new Set(versions.map((v) => v.file_id)));
  if (!fileIds.length) return [];
  // LIVE parents only — exclude soft-deleted files. fetchByIdsChunked issues a
  // plain .in("id", ...) without extra filters, so we select deleted_at and
  // filter client-side. This is equivalent to the original
  // `.in("id", fileIds).is("deleted_at", null)` query.
  const liveFetchFields = await fetchByIdsChunked<{
    id: string;
    name: string;
    latest_version_id: string | null;
    deleted_at: string | null;
  }>(
    client,
    "files",
    "id,name,latest_version_id,deleted_at",
    fileIds,
  );
  const versionsById = new Map<string, { id: string; file_id: string }>(
    versions.map((v) => [v.id, v]),
  );
  const filesById = new Map<string, { id: string; name: string; latest_version_id: string | null; deleted_at: string | null }>(
    // Include all files — filterWhereUsedToLatest's deleted_at guard excludes soft-deleted ones.
    liveFetchFields.map((f) => [f.id, f]),
  );
  return filterWhereUsedToLatest(refs, versionsById, filesById);
}

/** Parents that reference a given file ("Where Used"). */
export function useWhereUsed(fileId: FileId | null) {
  return useReferenceRows(fileId, fetchWhereUsed);
}

function useReferenceRows<T>(id: string | null, read: (client: SupabaseClientLike, id: string) => Promise<T[]>) {
  const client = useSupabaseClient();
  const [result, setResult] = useState<{
    client: SupabaseClientLike;
    id: string;
    data: T[] | null;
    error: Error | null;
  } | null>(null);
  useEffect(() => {
    setResult(null);
    if (!id) return;
    let alive = true;
    void read(client, id).then(
      data => { if (alive) setResult({ client, id, data, error: null }); },
      error => { if (alive) setResult({ client, id, data: null, error }); },
    );
    return () => { alive = false; };
  }, [client, id, read]);
  // Hide stale links on the selection render, before the effect runs.
  if (!result || result.id !== id || result.client !== client)
    return { data: null, loading: !!id, error: null };
  return { data: result.data, loading: false, error: result.error };
}
