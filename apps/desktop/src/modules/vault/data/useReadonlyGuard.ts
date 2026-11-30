import { useEffect, useRef } from "react";
import type { Folder, Lock, VaultFile } from "./types";
import type { LocalFile } from "./useLocalFolderScan";
import { localFileIndex, normalizePathForCompare, vaultRelativePath } from "./local-match";
import { resolvableFolderIds } from "./folder-paths";
import { bytesAre } from "./disk-guard";
import { flipSwReadonly, setReadonly, touchedLately } from "./fs-readonly";

export interface ReadonlyFix {
  fileId: string;
  path: string;
  /** What the scan saw there; the disk must still hold it. */
  sha: string;
  readonly: boolean;
}

/**
 * Copies whose read-only mark does not fit who has the file: exactly the newest
 * version, and mine but read-only, or not mine but writable. A writable copy that
 * DIFFERS may be somebody's work and is never frozen; a read-only one of mine that
 * differs is an older version (the mark is what keeps it from being checked in as
 * an edit) and is never freed. Pure.
 */
export function readonlyFixes(files: readonly VaultFile[], localFiles: LocalFile[], locks: readonly Lock[], me: string, folders: Folder[]): ReadonlyFix[] {
  const mine = new Set(locks.filter((l) => l.released_at === null && l.user_id === me).map((l) => l.file_id));
  const index = localFileIndex(localFiles);
  const known = resolvableFolderIds(folders);
  const out: ReadonlyFix[] = [];
  for (const f of files) {
    if (f.folder_id !== null && !known.has(f.folder_id)) continue;
    const local = index.get(normalizePathForCompare(vaultRelativePath(f, folders)));
    if (!local?.sha256) continue;
    const at = { fileId: f.id, path: local.absolutePath, sha: local.sha256 };
    if (mine.has(f.id)) {
      if (local.readonly === true && (!f.latest || local.sha256.toLowerCase() === f.latest.sha256.toLowerCase())) out.push({ ...at, readonly: false });
    } else if (local.readonly !== true && f.latest && local.sha256.toLowerCase() === f.latest.sha256.toLowerCase()) {
      out.push({ ...at, readonly: true });
    }
  }
  return out;
}

/** Seen wrong for this long, over more than one look, before anything is changed. */
export const SETTLE_MS = 12_000;
const LOOK_MS = 10_000;
/** Each one is read and hashed first: a few at a time. */
const PER_LOOK = 20;

/**
 * Keeps the read-only marks right in manual mode (auto sync does it otherwise),
 * on the disk and in an open SOLIDWORKS session. Needs no add-in.
 *
 * Slow on purpose. The lock list lags the server, so a copy this computer just
 * marked is left alone for a minute, and a mark has to look wrong for a while.
 */
export function useReadonlyGuard(i: {
  enabled: boolean;
  files: VaultFile[] | null;
  localFiles: LocalFile[] | null;
  locks: Lock[] | null;
  currentUserId: string | null;
  folders: Folder[] | null;
  vaultId: string | null;
}): void {
  const now = useRef(i);
  now.current = i;
  const since = useRef(new Map<string, number>());
  const running = useRef(false);
  useEffect(() => {
    if (!i.enabled) return;
    since.current.clear();
    let live = true;
    const wrong = (): ReadonlyFix[] => {
      const { files, localFiles, locks, currentUserId, folders, vaultId, enabled } = now.current;
      if (!enabled || !files || !localFiles || !locks || !currentUserId || !folders || !vaultId) return [];
      // Right after a vault switch the lists belong to two vaults.
      if (files.some((f) => f.vault_id !== vaultId) || folders.some((f) => f.vault_id !== vaultId)) return [];
      return readonlyFixes(files, localFiles, locks, currentUserId, folders).filter((f) => !touchedLately(f.path));
    };
    const keyOf = (f: ReadonlyFix) => `${f.readonly}|${f.path}|${f.sha}`;
    const look = async () => {
      if (running.current) return;
      running.current = true;
      try {
        const list = wrong();
        const keys = new Set(list.map(keyOf));
        for (const k of since.current.keys()) if (!keys.has(k)) since.current.delete(k);
        const due: ReadonlyFix[] = [];
        for (const f of list) {
          const at = since.current.get(keyOf(f));
          if (at === undefined) since.current.set(keyOf(f), Date.now());
          else if (Date.now() - at >= SETTLE_MS) due.push(f);
        }
        for (const f of due.slice(0, PER_LOOK)) {
          // Saved since the scan: freezing it would make that edit look like a clean copy.
          if (f.readonly && !(await bytesAre(f.path, f.sha))) continue;
          if (!live || !wrong().some((x) => keyOf(x) === keyOf(f))) continue;
          if ((await setReadonly(f.path, f.readonly)) !== false) flipSwReadonly(f.path, f.readonly, f.readonly ? { reason: "released" } : {});
        }
      } finally {
        running.current = false;
      }
    };
    void look();
    const t = window.setInterval(() => void look(), LOOK_MS);
    return () => {
      live = false;
      window.clearInterval(t);
    };
  }, [i.enabled, i.vaultId]);
}
