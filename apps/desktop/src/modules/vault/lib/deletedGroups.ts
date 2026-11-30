// The Deleted list as acts, not as rows: one folder delete is one thing to put
// back, and so are twenty files one person deleted in the same minute.

import type { Folder, UserId, VaultFile } from "../data/types";

export interface DeletedAct {
  id: string;
  by: UserId | null;
  /** Newest delete in the act. */
  at: string;
  files: VaultFile[];
  /** Folders that went with it. The topmost one restores the rest. */
  folders: Folder[];
  /** The delete_batch a folder delete stamped, when there is one. */
  batch: string | null;
}

const MINUTE = 60_000;

export function groupDeleted(files: readonly VaultFile[], folders: readonly Folder[]): DeletedAct[] {
  const byBatch = new Map<string, DeletedAct>();
  const loose: VaultFile[] = [];
  const act = (batch: string, by: UserId | null, at: string): DeletedAct => {
    let a = byBatch.get(batch);
    if (!a) {
      a = { id: `b:${batch}`, by, at, files: [], folders: [], batch };
      byBatch.set(batch, a);
    }
    if (at > a.at) a.at = at;
    if (a.by === null) a.by = by;
    return a;
  };
  for (const f of folders) {
    const at = f.deleted_at ?? "";
    act(f.delete_batch ?? `folder:${f.id}`, f.deleted_by ?? null, at).folders.push(f);
  }
  for (const f of files) {
    if (f.delete_batch) act(f.delete_batch, f.deleted_by ?? null, f.deleted_at ?? "").files.push(f);
    else loose.push(f);
  }
  const out = [...byBatch.values()];
  // Loose files: same person, each within a minute of the one before.
  loose.sort((a, b) => (a.deleted_at ?? "").localeCompare(b.deleted_at ?? ""));
  const open = new Map<string, { act: DeletedAct; last: number }>();
  for (const f of loose) {
    const who = f.deleted_by ?? "";
    const t = Date.parse(f.deleted_at ?? "") || 0;
    const cur = open.get(who);
    if (cur && t - cur.last <= MINUTE) {
      cur.act.files.push(f);
      cur.act.at = f.deleted_at ?? cur.act.at;
      cur.last = t;
      continue;
    }
    const a: DeletedAct = { id: `f:${f.id}`, by: f.deleted_by ?? null, at: f.deleted_at ?? "", files: [f], folders: [], batch: null };
    out.push(a);
    open.set(who, { act: a, last: t });
  }
  for (const a of out) a.files.sort((x, y) => x.name.localeCompare(y.name) || x.id.localeCompare(y.id));
  return out.sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
}

/** Folders of an act whose parent is not also in it: restoring these brings the rest. */
export function topFolders(a: DeletedAct): Folder[] {
  const ids = new Set(a.folders.map((f) => f.id));
  return a.folders.filter((f) => f.parent_id === null || !ids.has(f.parent_id));
}
