import { useCallback, useRef } from "react";
import { useAcquireLock } from "./useAcquireLock";
import { useReleaseLock } from "./useReleaseLock";
import { useDownloadVersion } from "./useDownloadVersion";
import { setReadonly, flipSwReadonly } from "./fs-readonly";
import { ledgerMarkAway } from "./sync-ledger";
import { toast } from "./toast";
import { recordBreadcrumb } from "../../../lib/breadcrumbs";
import { localTarget, recordLedger, relForCtx, type LocalCtx } from "./local-target";
import type { FileId, Lock } from "./types";
import type { LocalFile } from "./useLocalFolderScan";

/** "keep": take the lock and leave the bytes on disk alone. */
export type CheckOutCopyMode = "keep" | "replace";

export interface CheckOutTarget extends LocalCtx {
  fileId: FileId;
  localFile?: LocalFile;
  /** False while the local scan has not landed: absence then proves nothing. */
  scanReady?: boolean;
  /** Asks the disk itself before a download that the scan says replaces nothing.
   *  A file can be there and missing from the scan (sharing violation). */
  onDisk?: (path: string) => Promise<boolean>;
  /** Asked again right before downloaded bytes replace what is there. */
  holdStill?: (path: string) => Promise<(() => Promise<boolean>) | null>;
  /** The same check, taken by the caller before the lock was asked for. Taken
   *  after it, a save that landed in between would count as what was there. */
  stillOk?: () => Promise<boolean>;
}

export type CheckOutResult =
  | { ok: true; downloaded: boolean; lock: Lock }
  /** `lock`: the server refused. `download`: the lock was taken, the bytes did
   *  not arrive; `rolledBack` says whether the lock is gone again. */
  | { ok: false; stage: "lock" | "download"; error: string; rolledBack?: boolean }
  /** There is a copy here the scan could not read. Nothing was asked of the server. */
  | { ok: false; stage: "disk"; error: string; rolledBack?: undefined };

export const UNREADABLE_HERE = "It is on this computer but could not be read. Is it open in another program?";

/** A WRITABLE local copy whose content differs from the latest version. It may
 *  be unsaved work (e.g. left behind by a failed undo-checkout), so checkout
 *  must not silently download over it. A read-only differing copy is just
 *  stale and is refreshed as before. */
export function hasUnsavedLocalCopy(t: CheckOutTarget): boolean {
  if (!t.localFile || t.localFile.readonly === true || !t.latestSha) return false;
  if (!localTarget(t)) return false;
  return t.localFile.sha256?.toLowerCase() !== t.latestSha.toLowerCase();
}

/**
 * Check one file out: lock, get the latest bytes if ours are missing or stale,
 * make the copy writable, tell an open SOLIDWORKS session. A failed download
 * gives the lock back.
 */
export function useCheckOutFile() {
  const acquire = useAcquireLock();
  const release = useReleaseLock();
  const download = useDownloadVersion();
  const hooks = useRef({ acquire, release, download });
  hooks.current = { acquire, release, download };

  const run = useCallback(async (t: CheckOutTarget, mode: CheckOutCopyMode = "replace"): Promise<CheckOutResult> => {
    const h = hooks.current;
    const path = localTarget(t);
    if (!t.localFile && mode !== "keep" && path && t.onDisk && (await t.onDisk(path))) {
      return { ok: false, stage: "disk", error: UNREADABLE_HERE };
    }
    // A copy this computer once had and no longer has: say so BEFORE the lock is
    // ours (its base stays: a refused lock must not lose which version it was). Auto-sync reads "mine + in the ledger + not on disk" as
    // "I deleted my checked-out copy" and deletes the file for everyone.
    if (!t.localFile && t.scanReady !== false && t.vaultRoot && t.vaultId) {
      const rel = relForCtx(t);
      try {
        if (rel) await ledgerMarkAway(t.vaultId, rel);
      } catch {
        // The ledger is best-effort; a miss only means an extra download.
      }
    }
    const lock = await h.acquire.run(t.fileId);
    if (!lock) {
      return { ok: false, stage: "lock", error: h.acquire.errorRef?.current?.message ?? "It could not be checked out." };
    }
    // Real-vault: checking out gets you the latest version (download it if you
    // don't have it locally) and makes the local copy WRITABLE so you can edit.
    const dest = localTarget(t);
    let downloaded = false;
    if (dest) {
      // Get the latest if we don't have it OR our local copy is stale, so the
      // user edits the CURRENT version, not an outdated base they'd then check
      // in over a teammate's newer work. Then make it writable.
      const stale =
        !t.localFile ||
        (!!t.latestSha && t.localFile.sha256?.toLowerCase() !== t.latestSha.toLowerCase());
      // "keep": take the lock only, leave the writable local file as is.
      if (t.latestSha && stale && mode !== "keep") {
        const stillOk = t.stillOk ?? (t.holdStill ? await t.holdStill(dest) : undefined);
        const ok = stillOk === undefined ? await h.download.run(t.latestSha, dest)
          : stillOk !== null && (await h.download.run(t.latestSha, dest, undefined, stillOk));
        if (!ok) {
          // The download failed but the lock is already held. Leaving the
          // STALE (or missing) local copy writable would invite editing an
          // outdated base and checking it in over a teammate's newer work, so
          // roll the checkout back instead and surface why.
          // release.run returns false when pdm_cancel_checkout itself failed:
          // the file is then STILL locked to this user. Telling them it was
          // rolled back in that case is a lie that leaves an invisible lock
          // teammates can't work around, so branch and name the recovery.
          const rolledBack = await h.release.run(t.fileId);
          return {
            ok: false,
            stage: "download",
            rolledBack,
            error: rolledBack
              ? "couldn't download the latest version — check-out was rolled back. Try again."
              : "couldn't download the latest version, and the check-out could NOT be rolled back — the file is still checked out to you. Use Undo check-out.",
          };
        }
        // Record the freshly-downloaded latest version in the ledger (T6).
        recordLedger(t, t.latestSha);
        downloaded = true;
      } else if (t.localFile && t.latestSha && !stale) {
        // The copy already IS the latest: say so in the ledger, or the next
        // check-in sends an older base and is refused as stale.
        recordLedger(t, t.latestSha);
      }
      const writable = await setReadonly(dest, false);
      if (writable === false && (t.localFile || downloaded)) {
        toast(`${t.fileName ?? "The file"} is checked out to you, but its copy here could not be made editable. Close other programs that hold it, then undo the check-out and check it out again.`, "error");
      }
      // Make it editable even if open in SW (no add-in needed). If we just
      // downloaded newer bytes, SW may hold the OLD version in memory: reload
      // it from disk rather than unlocking the old copy in place.
      flipSwReadonly(dest, false, { reload: downloaded });
    }
    recordBreadcrumb("action", `vault: check-out ${t.fileName ?? "file"}`);
    return { ok: true, downloaded, lock };
  }, []);

  return { run, loading: acquire.loading, lockError: acquire.error };
}
