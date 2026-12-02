// What a new folder or file may be called. The server's unique constraint is
// the authority; this says it in words before the round trip.

import type { Folder, FolderId, VaultFile } from "./types";

/** Null when the name is fine. Reject path separators / traversal / control
 *  chars: the DB stores the name verbatim and ensureFolderHierarchy splits
 *  folder paths on "/", so "a/b" or ".." would inject phantom folders or
 *  escape the intended location. SW PDM rejects these outright too. */
export function nameProblem(name: string): string | null {
  // eslint-disable-next-line no-control-regex
  if (/[\\/]/.test(name) || name === "." || name === ".." || /[\x00-\x1f]/.test(name)) {
    return 'Names can’t contain "/" or "\\", be "." or "..", or include control characters.';
  }
  return null;
}

/** A new file without a type is one no program opens. Files that are dropped in keep
 *  their names. */
export function fileTypeProblem(name: string): string | null {
  return /[^.]\.[^.\s]+$/.test(name.trim()) ? null : "Add the file type at the end, such as .SLDPRT or .SLDASM. Without it SolidWorks cannot open the file.";
}

/** "A folder named X already exists here" beats a raw 23505. Case folded, as
 *  Windows and macOS disks are. */
export function duplicateProblem(
  kind: "folder" | "file",
  name: string,
  parentId: FolderId | null,
  folders: readonly Folder[],
  files: readonly VaultFile[],
): string | null {
  const lower = name.toLowerCase();
  const dup = kind === "folder"
    ? folders.some((f) => f.parent_id === parentId && f.name.toLowerCase() === lower)
    : files.some((f) => f.folder_id === parentId && f.name.toLowerCase() === lower);
  return dup ? `A ${kind} named "${name}" already exists here.` : null;
}
