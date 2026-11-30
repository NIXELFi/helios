import { useCallback, useRef } from "react";
import { useCheckIn } from "./useCheckIn";
import { useRecordRefs } from "./useRecordRefs";
import { useRecordProperties } from "./useRecordProperties";
import { isStaleBaseError } from "./pg-errors";
import { setReadonly, flipSwReadonly, NOT_PROTECTED } from "./fs-readonly";
import { toast } from "./toast";
import { ledgerShaFor } from "./sync-ledger";
import { recordBreadcrumb } from "../../../lib/breadcrumbs";
import { localTarget, mtimeOf, readArrayBuffer, recordLedger, relForCtx, type LocalCtx } from "./local-target";
import type { FileId, Version, VersionId } from "./types";
import type { LocalFile } from "./useLocalFolderScan";

export interface CheckInTarget extends LocalCtx {
  fileId: FileId;
  localFile?: LocalFile;
  /** To tell "nothing changed" (the server answers with this id) from a new version. */
  latestVersionId?: VersionId | null;
  /** The bytes of that version. */
  latestSha?: string | null;
  /** Not checked in before. Adding a file makes its first version, so its first
   *  check-in has new bytes for nobody, and nothing is recorded of them yet. */
  draft?: boolean;
}

/** Bytes read for a check-in, with what is needed to notice a later save. */
export interface CheckInSource {
  bytes: ArrayBuffer;
  path: string;
  /** mtime when the bytes were read (null = unreadable, the guard stands down). */
  mtime: number | null;
  /** True when the bytes came from the vault working copy (not a file picked by
   *  hand), so the sync ledger's entry for that path is their base version. */
  fromWorkingCopy: boolean;
}

export type CheckInOutcome =
  | { kind: "done"; version: Version; savedAgain: boolean; unchanged: boolean }
  /** The server refused: a newer version landed after this copy was made. Nothing was written. */
  | { kind: "stale"; message: string }
  | { kind: "failed"; message: string | null };

/** Read a file for check-in. Null when it can't be read. */
export async function readForCheckIn(path: string, fromWorkingCopy: boolean): Promise<CheckInSource> {
  const mtime = await mtimeOf(path);
  const bytes = await readArrayBuffer(path);
  return { bytes, path, mtime, fromWorkingCopy };
}

/** Prefer the scan-matched local file, but fall back to the canonical vault
 *  working-copy path (vaultRoot + sanitized folder/name) when the scan didn't
 *  match one. The background scan legitimately misses files (open in
 *  SOLIDWORKS, a rescan still in flight, or a name that needed sanitizing). */
export function checkInCandidate(t: CheckInTarget): string | null {
  return t.localFile?.absolutePath ?? localTarget(t);
}

/**
 * Send one file's bytes as a new version and settle the working copy: read-only
 * again and in the ledger, unless it was saved again meanwhile.
 */
export function useCheckInFile() {
  const checkIn = useCheckIn();
  const recordRefs = useRecordRefs();
  const recordProperties = useRecordProperties();
  const hooks = useRef({ checkIn, recordRefs, recordProperties });
  hooks.current = { checkIn, recordRefs, recordProperties };

  const settle = async (t: CheckInTarget, src: { path: string; mtime: number | null }, result: Version): Promise<CheckInOutcome> => {
    recordBreadcrumb("action", `vault: check-in ${t.fileName ?? "file"}`);
    // The file is now the latest version and no longer checked out, so make the
    // local copy read-only (real-vault). Prefer the actual file we read; fall
    // back to the computed vault path.
    const dest = checkInCandidate(t);
    // Saved again while the comment was typed or the upload ran? Then the
    // disk no longer holds what was checked in. Freezing it would turn that
    // newer edit into a read-only "stale" copy the next sync overwrites, so
    // leave it writable (sync holds back writable edits) and say so.
    const mtimeAfter = await mtimeOf(src.path);
    const savedAgain = src.mtime !== null && mtimeAfter !== null && mtimeAfter !== src.mtime;
    if (!savedAgain) {
      if (dest) {
        if ((await setReadonly(dest, true)) === false && dest === src.path) toast(NOT_PROTECTED(t.fileName ?? "The file"), "error");
        flipSwReadonly(dest, true);
      }
      // Record the just-checked-in content in the ledger (T6): the local copy
      // now matches result.sha256, so a later local delete is detectable.
      recordLedger(t, result.sha256);
    }
    // Record this version's assembly references (best-effort, fire-and-forget:
    // must never block or fail the check-in the user just completed).
    const unchanged = !!t.latestVersionId && result.id === t.latestVersionId;
    const refName = t.localFile?.basename ?? t.fileName ?? "";
    if (refName && (!unchanged || t.draft)) {
      void hooks.current.recordRefs.run(result.id, src.path, refName, t.vaultId);
      void hooks.current.recordProperties.run(result.id, src.path, refName, true);
    }
    return { kind: "done", version: result, savedAgain, unchanged };
  };

  /** `force` skips the base-version check (the user chose "Check in anyway").
   *  `over` is the version that answer was given about: the server refuses when
   *  another one is newest by the time it lands. */
  const send = useCallback(async (t: CheckInTarget, src: CheckInSource, comment: string | null, force = false, over: string | null = null): Promise<CheckInOutcome> => {
    const h = hooks.current;
    const rel = relForCtx(t);
    const baseSha = force ? over : src.fromWorkingCopy && t.vaultId && rel
      ? (await ledgerShaFor(t.vaultId, rel)) ?? null
      : null;
    let why: string | null = null;
    const result = await h.checkIn.run(t.fileId, src.bytes, comment, {
      baseSha,
      fileName: t.fileName ?? undefined,
      latestSha: force ? null : t.latestSha,
      onError: (e) => { why = e.message; },
    });
    if (!result) {
      // Nothing was written and the checkout is still held on a stale base.
      return isStaleBaseError(why) ? { kind: "stale", message: why! } : { kind: "failed", message: why };
    }
    return settle(t, src, result);
  }, []);

  /** Send a file the caller has just hashed as the newest version: no bytes travel. */
  const sendSame = useCallback(async (t: CheckInTarget, src: { path: string; mtime: number | null }, latest: { sha256: string; size_bytes: number }, comment: string | null): Promise<CheckInOutcome> => {
    let why: string | null = null;
    const result = await hooks.current.checkIn.runSame(t.fileId, latest, comment, { onError: (e) => { why = e.message; } });
    if (!result) return isStaleBaseError(why) ? { kind: "stale", message: why! } : { kind: "failed", message: why };
    return settle(t, src, result);
  }, []);

  return { send, sendSame, loading: checkIn.loading, error: checkIn.error };
}
