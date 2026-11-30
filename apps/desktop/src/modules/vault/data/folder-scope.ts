// Which files and folders a folder stands for. Pure; every walk is guarded
// against a corrupt parent chain (a folder under itself).

import type { Folder, FolderId, VaultFile } from "./types";

/** Children of every folder id (null = the vault root). */
export function childFolderMap(folders: readonly Folder[]): Map<FolderId | null, Folder[]> {
  const m = new Map<FolderId | null, Folder[]>();
  for (const f of folders) {
    const list = m.get(f.parent_id);
    if (list) list.push(f);
    else m.set(f.parent_id, [f]);
  }
  return m;
}

/** The given folders and everything below them. */
export function descendantFolderIds(roots: Iterable<FolderId>, folders: readonly Folder[]): Set<FolderId> {
  const kids = childFolderMap(folders);
  const wanted = new Set<FolderId>();
  const stack = [...roots];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (wanted.has(id)) continue;
    wanted.add(id);
    for (const f of kids.get(id) ?? []) stack.push(f.id);
  }
  return wanted;
}

/** Every file under a folder, subfolders included. Null is the whole vault. */
export function filesUnder(folderId: FolderId | null, files: VaultFile[], folders: readonly Folder[]): VaultFile[] {
  if (folderId === null) return files;
  const wanted = descendantFolderIds([folderId], folders);
  return files.filter((f) => f.folder_id !== null && wanted.has(f.folder_id));
}

/** Recursive file count per folder. */
export function fileCountByFolder(files: readonly VaultFile[], folders: readonly Folder[]): Map<FolderId, number> {
  const direct = new Map<FolderId, number>();
  for (const f of files) {
    if (f.folder_id) direct.set(f.folder_id, (direct.get(f.folder_id) ?? 0) + 1);
  }
  return rollUp(direct, folders);
}

/** Adds each folder's number to every folder above it. */
export function rollUp(direct: ReadonlyMap<FolderId, number>, folders: readonly Folder[]): Map<FolderId, number> {
  const kids = childFolderMap(folders);
  const total = new Map<FolderId, number>();
  function count(id: FolderId, visiting: Set<FolderId>): number {
    const cached = total.get(id);
    if (cached !== undefined) return cached;
    // Cycle guard: a corrupt parent_id chain (a folder transitively under
    // itself) would otherwise recurse forever and stack-overflow the whole
    // screen. Seed the cache BEFORE recursing and skip any id already on the
    // current path so the walk always terminates.
    if (visiting.has(id)) return 0;
    visiting.add(id);
    total.set(id, 0);
    let n = direct.get(id) ?? 0;
    for (const child of kids.get(id) ?? []) n += count(child.id, visiting);
    visiting.delete(id);
    total.set(id, n);
    return n;
  }
  for (const f of folders) count(f.id, new Set());
  return total;
}

/** The folder and the ones above it, root first. Stops at a missing parent or a loop. */
export function ancestorsOf(folderId: FolderId | null, byId: ReadonlyMap<FolderId, Folder>): Folder[] {
  const out: Folder[] = [];
  const seen = new Set<FolderId>();
  let cur = folderId === null ? undefined : byId.get(folderId);
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    out.unshift(cur);
    cur = cur.parent_id === null ? undefined : byId.get(cur.parent_id);
  }
  return out;
}
