// Where the files in Deleted were, as a local path is compared. A local file at
// one of these paths is the copy of a deleted file: adding it brings the old row
// back for everyone, with its old version.

import { folderPath } from "./folder-paths";
import { normalizePathForCompare } from "./local-match";
import type { Folder, VaultFile } from "./types";

/** The newest delete of a path wins. `folders`: the live and the deleted ones. Pure. */
export function deletedByPath(files: readonly VaultFile[], folders: readonly Folder[]): Map<string, VaultFile> {
  const all = [...folders];
  const out = new Map<string, VaultFile>();
  for (const f of files) {
    const dir = f.folder_id ? folderPath(f.folder_id, all) : "";
    if (f.folder_id && !dir) continue;
    const key = normalizePathForCompare(dir ? `${dir}/${f.name}` : f.name);
    const was = out.get(key);
    if (!was || (f.deleted_at ?? "") > (was.deleted_at ?? "")) out.set(key, f);
  }
  return out;
}
