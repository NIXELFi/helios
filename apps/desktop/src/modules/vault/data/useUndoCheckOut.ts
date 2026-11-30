import { useCallback, useRef, useState } from "react";
import { useReleaseLock } from "./useReleaseLock";
import { useDownloadVersion } from "./useDownloadVersion";
import { useDeleteFile } from "./useDeleteFile";
import { setReadonly, flipSwReadonly, NOT_PROTECTED } from "./fs-readonly";
import { toast } from "./toast";
import { recordBreadcrumb } from "../../../lib/breadcrumbs";
import { localTarget, recordLedger, type LocalCtx } from "./local-target";
import type { FileId } from "./types";
import type { LocalFile } from "./useLocalFolderScan";

export interface UndoTarget extends LocalCtx {
  fileId: FileId;
  localFile?: LocalFile;
}

export type UndoResult =
  | { kind: "done" }
  /** Released, but the latest version row isn't loaded: the copy was left alone. */
  | { kind: "released-only" }
  | { kind: "not-released"; error: string | null }
  /** The lock IS released; the edit is still on disk, writable. Retry restores only. */
  | { kind: "not-restored"; error: string };

/**
 * Give a check-out back and put the latest vault bytes on disk again. The lock
 * release and the restore are two steps: if the restore fails the lock is
 * ALREADY released, and a retry must only re-run the restore (`released`).
 */
export function useUndoCheckOut() {
  const releaseLock = useReleaseLock();
  const download = useDownloadVersion();
  const deleteFile = useDeleteFile();
  const hooks = useRef({ releaseLock, download, deleteFile });
  hooks.current = { releaseLock, download, deleteFile };
  const [restoreError, setRestoreError] = useState<string | null>(null);

  const run = useCallback(async (t: UndoTarget, opts: { released?: boolean; onReleased?: () => void; /** Asked right before the bytes are replaced: still the copy that was agreed to? */ stillOk?: () => Promise<boolean> } = {}): Promise<UndoResult> => {
    const h = hooks.current;
    setRestoreError(null);
    if (!opts.released) {
      const ok = await h.releaseLock.run(t.fileId);
      if (!ok) return { kind: "not-released", error: h.releaseLock.errorRef?.current?.message ?? null };
      opts.onReleased?.();
    }
    // Undo check-out (real-vault): discard local edits + restore the latest
    // vaulted version, then read-only. Done here so it works in manual mode
    // too (not only via auto-sync). The download clears read-only before the
    // write, so restoring over a read-only file is safe.
    const dest = localTarget(t);
    if (dest && !t.latestSha) {
      // Published file whose latest version row isn't loaded yet: nothing to
      // restore from. The lock is released; leave the local copy untouched.
      return { kind: "released-only" };
    }
    if (dest && t.latestSha) {
      // Restore the latest version (discarding local edits), THEN read-only,
      // but only freeze if the restore actually SUCCEEDED. On a failed download
      // the local edit is still on disk; leaving it writable keeps the
      // held-back rule protecting it. A read-only-but-dirty file would look like
      // a clean stale copy and get clobbered on the next pass.
      // Untouched checkout: the copy already IS the latest, so skip the
      // re-download and just make it read-only again.
      const unchanged = !!t.localFile?.sha256 && t.localFile.sha256.toLowerCase() === t.latestSha.toLowerCase();
      const restored = unchanged || (opts.stillOk ? await h.download.run(t.latestSha, dest, undefined, opts.stillOk) : await h.download.run(t.latestSha, dest));
      if (!restored) {
        // Read the reason from the hook's ref: `download.error` is stale state
        // inside this already-running closure.
        const error = h.download.errorRef?.current?.message ?? "could not restore the latest version";
        setRestoreError(error);
        return { kind: "not-restored", error };
      }
      if ((await setReadonly(dest, true)) === false) toast(NOT_PROTECTED(t.fileName ?? "The file"), "error");
      flipSwReadonly(dest, true, { reason: "cancel" });
      // Undo-checkout restored the latest vaulted version locally, so record it
      // (T6): the local copy now matches latestSha and is ledger-tracked.
      recordLedger(t, t.latestSha);
    }
    recordBreadcrumb("action", `vault: undo check-out ${t.fileName ?? "file"}`);
    return { kind: "done" };
  }, []);

  /** A never-checked-in draft has no version to restore: undo removes the row
   *  (which releases the lock server-side). */
  const discardDraft = useCallback(async (t: UndoTarget): Promise<boolean> => {
    const ok = await hooks.current.deleteFile.run(t.fileId);
    if (ok) recordBreadcrumb("action", `vault: discard draft ${t.fileName ?? ""}`.trimEnd());
    return ok;
  }, []);

  return {
    run,
    discardDraft,
    loading: releaseLock.loading || deleteFile.loading || download.loading,
    error: releaseLock.error?.message ?? deleteFile.error?.message ?? restoreError,
  };
}
