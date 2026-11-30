// Files SolidWorks has changed in memory that this person has not checked out. Pure.

import { normalizePathForCompare, vaultRelativePath } from "./local-match";
import type { SwDoc } from "./useSwDocs";
import type { Folder, Lock, UserId, VaultFile } from "./types";

export interface SwUnsaved {
  file: VaultFile;
  /** Who has it, when somebody else does. */
  holder: UserId | null;
}

export function swUnsaved(docs: readonly SwDoc[], files: readonly VaultFile[], folders: Folder[], vaultPath: string | null, locks: readonly Lock[] | null, me: UserId | null): SwUnsaved[] {
  // Who has what is not known: nothing to warn about.
  if (!vaultPath || !locks || !me || !docs.some((d) => d.dirty)) return [];
  const norm = (p: string) => normalizePathForCompare(p.replace(/\\/g, "/"));
  const root = norm(vaultPath).replace(/\/+$/, "") + "/";
  const at = new Set(docs.filter((d) => d.dirty).map((d) => norm(d.path)).filter((p) => p.startsWith(root)).map((p) => p.slice(root.length)));
  if (!at.size) return [];
  const held = new Map(locks.filter((l) => l.released_at === null).map((l) => [l.file_id, l.user_id]));
  const out: SwUnsaved[] = [];
  for (const file of files) {
    if (!at.has(normalizePathForCompare(vaultRelativePath(file, folders)))) continue;
    const by = held.get(file.id) ?? null;
    if (by !== me) out.push({ file, holder: by });
  }
  // Somebody else's first.
  return out.sort((a, b) => Number(!a.holder) - Number(!b.holder) || (a.file.name < b.file.name ? -1 : 1));
}
