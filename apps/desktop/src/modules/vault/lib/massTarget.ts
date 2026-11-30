// The weight target of a car. On this computer only, until the vault has a
// column for it (SERVER-NEEDS N13). Shared by both looks.

import type { Folder } from "../data/types";

const STORAGE_KEY = (vaultId: string) => `helios.mass-target.${vaultId}`;

export function loadTargetGrams(vaultId: string): number | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY(vaultId));
    if (!raw) return null;
    const n = parseFloat(raw);
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

export function saveTargetGrams(vaultId: string, grams: number | null) {
  try {
    if (grams === null) {
      localStorage.removeItem(STORAGE_KEY(vaultId));
    } else {
      localStorage.setItem(STORAGE_KEY(vaultId), String(grams));
    }
  } catch {
    // localStorage unavailable (e.g. private browsing with quota 0) — silently ignore
  }
}

/** Walk a file's folder chain to the top-level folder name.
 *  Mirrors the logic in vaultStats.ts topAreaOf() but uses pre-built folder map. */
function topAreaOf(folderId: string | null, byId: Map<string, Folder>): string {
  if (!folderId) return "(root)";
  let cur = byId.get(folderId);
  if (!cur) return "(unknown)";
  const seen = new Set<string>();
  while (cur.parent_id && !seen.has(cur.id)) {
    seen.add(cur.id);
    const parent = byId.get(cur.parent_id);
    if (!parent) break;
    cur = parent;
  }
  return cur.name;
}

/** Folder id → its top-level folder's name, for mass by subsystem. */
export function topAreaNames(folders: readonly Folder[]): Map<string, string> {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const m = new Map<string, string>();
  for (const f of folders) m.set(f.id, topAreaOf(f.id, byId));
  return m;
}
