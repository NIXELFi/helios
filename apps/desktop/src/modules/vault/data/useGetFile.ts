import { useCallback, useRef } from "react";
import { useDownloadVersion } from "./useDownloadVersion";
import { useRestoreVersion } from "./useRestoreVersion";
import { setReadonly } from "./fs-readonly";
import { localTarget, recordLedger, type LocalCtx } from "./local-target";
import type { FileId, Version, VersionId } from "./types";

export type GetOutcome = { kind: "done"; dest: string } | { kind: "no-path" } | { kind: "failed"; error: string | null };

/** Put vault bytes on this computer: the working copy, or a place the person picked. */
export function useGetFile() {
  const download = useDownloadVersion();
  const ref = useRef(download);
  ref.current = download;

  /** The latest version at its vault path: read-only (a non-checked-out copy)
   *  and in the ledger. Null path = the folder list is still loading; never
   *  fall back to the vault root. */
  const toVault = useCallback(async (t: LocalCtx, sha: string, stillOk?: () => Promise<boolean>): Promise<GetOutcome> => {
    const dest = localTarget(t);
    if (!dest) return { kind: "no-path" };
    const ok = stillOk ? await ref.current.run(sha, dest, undefined, stillOk) : await ref.current.run(sha, dest);
    if (!ok) return { kind: "failed", error: ref.current.errorRef?.current?.message ?? null };
    await setReadonly(dest, true);
    recordLedger(t, sha);
    return { kind: "done", dest };
  }, []);

  /** A file the person chose outside the vault: no read-only bit, no ledger. */
  const toPath = useCallback(async (sha: string, dest: string): Promise<GetOutcome> => {
    const ok = await ref.current.run(sha, dest);
    return ok ? { kind: "done", dest } : { kind: "failed", error: ref.current.errorRef?.current?.message ?? null };
  }, []);

  return { toVault, toPath, loading: download.loading, error: download.error };
}

/** Make an old version the new latest, then materialize it. The RPC needs the
 *  caller's lock and releases it, exactly like a check-in. */
export function useRestoreVersionFlow() {
  const restore = useRestoreVersion();
  const get = useGetFile();
  const ref = useRef({ restore, get });
  ref.current = { restore, get };

  /** `stillOk`: taken by the caller before the server was asked. When it says
   *  no, the copy here was saved meanwhile and is left as it is. */
  const run = useCallback(async (t: LocalCtx & { fileId: FileId }, versionId: VersionId, stillOk?: () => Promise<boolean>): Promise<Version | null> => {
    const restored = await ref.current.restore.run(t.fileId, versionId);
    if (!restored) return null;
    // Best-effort: the vault row is already correct; a failed download
    // self-heals on the next sync.
    if (restored.sha256 && localTarget(t)) await ref.current.get.toVault(t, restored.sha256, stillOk);
    return restored;
  }, []);

  return { run, loading: restore.loading || get.loading, error: restore.error };
}
