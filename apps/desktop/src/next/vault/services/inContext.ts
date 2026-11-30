/** Assemblies a part names, as files of this vault. Pure. */
import type { ContextRef } from "../../../modules/vault/data/useInContext";
import type { FileId, VaultFile } from "../../../modules/vault/data/types";

/** By what the server resolved; failing that by name, only when one live file has it: two would be a guess. */
export function filesOf(refs: readonly ContextRef[], files: readonly VaultFile[], fileById: ReadonlyMap<FileId, VaultFile>): VaultFile[] {
  const want = new Set(refs.filter((r) => !r.fileId).map((r) => r.name.toLowerCase()));
  const hit = new Map<string, VaultFile | null>();
  if (want.size) for (const f of files) {
    const k = f.name.toLowerCase();
    if (!want.has(k) || f.deleted_at) continue;
    hit.set(k, hit.has(k) ? null : f);
  }
  const out = new Map<FileId, VaultFile>();
  for (const r of refs) {
    const f = r.fileId ? fileById.get(r.fileId) : hit.get(r.name.toLowerCase());
    if (f && !f.deleted_at) out.set(f.id, f);
  }
  return [...out.values()];
}
