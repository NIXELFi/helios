// Where a vault file's working copy lives on this computer, and the sync
// ledger bookkeeping that goes with writing there. Shared by the row buttons
// (RowActions) and the verb hooks (useCheckOutFile, useCheckInFile, ...), so
// both looks of the Vault follow exactly the same rules.

import { readFile, stat } from "@tauri-apps/plugin-fs";
import { folderResolvable, localDestPathStrict, vaultRelPathFor } from "./folder-paths";
import { ledgerRecord } from "./sync-ledger";
import type { Folder, FolderId } from "./types";

/** Context needed to find + toggle the local working copy for the real-vault
 *  read-only transitions. Optional so callers without a vault folder (or tests)
 *  degrade gracefully to "lock-only" behavior. */
export interface LocalCtx {
  vaultRoot?: string | null;
  folderId?: FolderId | null;
  fileName?: string;
  folders?: Folder[];
  latestSha?: string | null;
  /** Active vault id. When set, a successful materialization here (download on
   *  checkout, get-latest, undo-checkout restore, or check-in) records the
   *  file in the sync ledger so a later local delete is detectable (T6). */
  vaultId?: string | null;
}

/** The vault-relative path for this file (folder hierarchy + sanitized name),
 *  or null if we lack a file name OR the folder id can't be resolved against
 *  the folder snapshot (a collapsed path would mis-key the sync ledger).
 *  Matches the key the sync ledger uses. */
export function relForCtx(ctx: LocalCtx): string | null {
  if (!ctx.fileName) return null;
  if (!folderResolvable(ctx.folderId ?? null, ctx.folders ?? [])) return null;
  return vaultRelPathFor(ctx.folderId ?? null, ctx.fileName, ctx.folders ?? []);
}

/** Record a successful materialization in the sync ledger. Fire-and-forget;
 *  no-op without both a vaultId and a known sha. */
export function recordLedger(ctx: LocalCtx, sha: string | null | undefined): void {
  const rel = relForCtx(ctx);
  if (ctx.vaultId && rel && sha) void ledgerRecord(ctx.vaultId, rel, sha);
}

/** The local working-copy path for this file, or null if no vault folder OR
 *  the folder id can't be resolved against the folder snapshot. STRICT on
 *  purpose: the collapsed-to-root fallback made a stale folder list read,
 *  chmod, or overwrite an unrelated same-named root-level file (a check-in
 *  could even publish that file's bytes as a new version). Callers already
 *  degrade gracefully on null. */
export function localTarget(ctx: LocalCtx): string | null {
  return ctx.vaultRoot && ctx.fileName
    ? localDestPathStrict(ctx.vaultRoot, ctx.folderId ?? null, ctx.fileName, ctx.folders ?? [])
    : null;
}

/** Read a file path into an ArrayBuffer, normalizing the Uint8Array view. */
export async function readArrayBuffer(path: string): Promise<ArrayBuffer> {
  const fileBytes = await readFile(path);
  return fileBytes.buffer.slice(
    fileBytes.byteOffset,
    fileBytes.byteOffset + fileBytes.byteLength,
  ) as ArrayBuffer;
}

/** Modification time in ms, or null when it can't be read (the mtime guard
 *  then stands down rather than blocking the flow). */
export async function mtimeOf(path: string): Promise<number | null> {
  try {
    const info = await stat(path);
    const t = info.mtime;
    return t instanceof Date ? t.getTime() : t == null ? null : new Date(t as unknown as string).getTime();
  } catch {
    return null;
  }
}
