/** Files SolidWorks has changed in memory that are not checked out by this person. Pure. */
import { normalizePathForCompare } from "../../../modules/vault/data/local-match";
import type { SwDoc } from "../../../modules/vault/data/useSwDocs";
import type { FileId, Folder, VaultFile } from "../../../modules/vault/data/types";
import { isAssembly, relKey, type FileState } from "../state";

export interface SwChange {
  file: VaultFile;
  st: FileState;
  /** It has a window. False: SolidWorks loaded it behind the part being edited. */
  open: boolean;
}

export function swChanges(docs: readonly SwDoc[], files: readonly VaultFile[], folders: Folder[], vaultPath: string | null, states: ReadonlyMap<FileId, FileState>): SwChange[] {
  if (!vaultPath || !docs.some((d) => d.dirty)) return [];
  // SolidWorks speaks backslashes.
  const norm = (p: string) => normalizePathForCompare(p.replace(/\\/g, "/"));
  const root = norm(vaultPath).replace(/\/+$/, "") + "/";
  const at = new Map<string, SwDoc>();
  for (const d of docs) {
    if (!d.dirty) continue;
    const p = norm(d.path);
    if (p.startsWith(root)) at.set(p.slice(root.length), d);
  }
  if (!at.size) return [];
  const out: SwChange[] = [];
  for (const f of files) {
    const d = at.get(relKey(f, folders));
    const st = d && states.get(f.id);
    // Mine, or the vault has not said: nothing to warn about.
    if (!d || !st || st.who === "me" || st.who === "asking") continue;
    out.push({ file: f, st, open: d.visible });
  }
  // Somebody else's first, then assemblies, then by name.
  const rank = (c: SwChange) => (c.st.who === "other" ? 0 : 2) + (isAssembly(c.file.name) ? 0 : 1);
  return out.sort((a, b) => rank(a) - rank(b) || (a.file.name < b.file.name ? -1 : 1));
}

/** The same set again is not news. */
export const swKey = (c: readonly SwChange[]): string => c.map((x) => `${x.file.id}:${x.st.who}`).sort().join("|");
