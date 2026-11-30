import { useCallback, useState, useRef } from "react";
import { mkdir, rename } from "@tauri-apps/plugin-fs";
import { useSupabaseClient } from "@helios/auth";
import type { Folder, FolderId, VaultFile } from "./types";
import { friendlyPgError } from "./pg-errors";
import { localDestPath, vaultRelPathFor } from "./folder-paths";
import { bytesAre, onDisk } from "./disk-guard";
import { ledgerRecord, ledgerRemove, loadLedger } from "./sync-ledger";
import { normalizePathForCompare } from "./local-match";

/**
 * Move a file to another folder (tree drag-and-drop). Two halves:
 *   1. Server: UPDATE files.folder_id. RLS allows this for VAULT ADMINS only
 *      (files_update_admin) — the UI gates the drag affordance accordingly.
 *      Opening moves to editors needs a pdm_move_file RPC (lock-holder check
 *      server-side); tracked as a follow-up migration.
 *   2. Local: if a working copy exists at the old vault-relative path, rename
 *      it to the new one (creating directories as needed) and carry its sync
 *      ledger entry along, so the move doesn't leave a stray local file that
 *      scans as unmatched. The entry says which version the copy was made
 *      from; a move changes the path, never that.
 *
 * A rename replaces what is at its target (std::fs::rename, on every system),
 * so the target is looked at before the server is asked, and again right before
 * the rename. Anything there, or a look that fails, and nothing is renamed.
 */
export const OCCUPIED = "A file of that name is already in that folder on this computer. Move or rename it first, so nothing is lost.";
export const COPY_STAYED = "The copy on this computer stayed in the old folder";
export function useMoveFile() {
  const client = useSupabaseClient();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  /** `error`, readable in the same tick run() answers (state is stale there). */
  const errorRef = useRef<Error | null>(null);

  /** The server moved it, the copy here did not go along. In words, or null. */
  const leftRef = useRef<string | null>(null);

  const run = useCallback(
    async (
      file: VaultFile,
      targetFolderId: FolderId | null,
      ctx: { vaultRoot: string | null; folders: Folder[]; vaultId: string | null },
    ): Promise<boolean> => {
      if (file.folder_id === targetFolderId) return true; // no-op drop on own folder
      setLoading(true);
      errorRef.current = null;
      setError(null);
      leftRef.current = null;
      const refuse = (why: string): false => {
        errorRef.current = new Error(why);
        setError(errorRef.current);
        setLoading(false);
        return false;
      };
      const oldRel = vaultRelPathFor(file.folder_id, file.name, ctx.folders);
      const newRel = vaultRelPathFor(targetFolderId, file.name, ctx.folders);
      const from = ctx.vaultRoot ? localDestPath(ctx.vaultRoot, file.folder_id, file.name, ctx.folders) : null;
      const to = ctx.vaultRoot ? localDestPath(ctx.vaultRoot, targetFolderId, file.name, ctx.folders) : null;
      // Folders that differ only in case are one place on macOS and Windows, and
      // one path to the matching: nothing to rename, and nothing to lose.
      const samePlace = normalizePathForCompare(oldRel) === normalizePathForCompare(newRel);
      const latest = file.latest?.sha256;
      let base: string | undefined;
      if (ctx.vaultId) {
        const entry = (await loadLedger(ctx.vaultId)).entries[normalizePathForCompare(oldRel)];
        if (entry && !entry.deletedAt) base = entry.sha256;
      }
      let here = false;
      if (from && to && !samePlace) {
        here = await onDisk(from);
        if (await onDisk(to)) {
          // Carried over by hand before the move: the same bytes, and none left behind.
          const carried = !here && !!(latest || base) && ((!!latest && (await bytesAre(to, latest))) || (!!base && (await bytesAre(to, base))));
          if (!carried) return refuse(OCCUPIED);
        }
      }
      // Scope the UPDATE to the active vault as defence-in-depth: a global admin's
      // RLS role spans vaults, so without this a drop could re-parent a row into a
      // folder that belongs to a DIFFERENT vault. file.id alone is globally unique,
      // but the vault_id predicate makes a cross-vault re-parent structurally
      // impossible (the row simply won't match).
      let q = (client.from("files") as any)
        .update({ folder_id: targetFolderId })
        .eq("id", file.id);
      if (ctx.vaultId) q = q.eq("vault_id", ctx.vaultId);
      const { data, error: err } = await q.select("id");
      if (err) return refuse(friendlyPgError(err, "file").message);
      // RLS refuses by touching nothing, and answers without an error.
      if (!data || data.length === 0) return refuse("The server did not move it. Only admins of this vault move files, or it is gone.");
      // Re-key the sync ledger: DROP the old vault-relative path's entry. Leaving
      // it behind makes a later move-BACK to this path look like a local deletion
      // to the auto-sync pass, which (if the user holds the lock) would call
      // pdm_delete_file and soft-delete the live vault row. The new path is
      // recorded in the local-rename block below.
      if (ctx.vaultId) void ledgerRemove(ctx.vaultId, oldRel);
      // Best-effort local rename: a failure here must not fail the move the
      // server already accepted.
      if (from && to) {
        try {
          if (samePlace) {
            if (ctx.vaultId && base) void ledgerRecord(ctx.vaultId, newRel, base);
          } else if (here) {
            const dir = to.slice(0, to.lastIndexOf("/"));
            await mkdir(dir, { recursive: true }).catch(() => { /* may exist */ });
            // Looked at again: something may have been put there meanwhile.
            if (await onDisk(to)) throw new Error("occupied");
            await rename(from, to);
            // Recording the newest version for a copy made from an older one
            // would erase the proof that it is a fork: the check-in would send
            // a base it was never made from and replace somebody's version.
            const sha = base || (latest && (await bytesAre(to, latest)) ? latest : undefined);
            if (ctx.vaultId && sha) void ledgerRecord(ctx.vaultId, newRel, sha);
          } else if (ctx.vaultId && (await onDisk(to))) {
            const sha = latest && (await bytesAre(to, latest)) ? latest : base && (await bytesAre(to, base)) ? base : undefined;
            if (sha) void ledgerRecord(ctx.vaultId, newRel, sha);
          }
        } catch {
          // The copy stays at the old path. What stands at the new one, if
          // anything, is not what this computer once got there.
          leftRef.current = COPY_STAYED;
          if (ctx.vaultId) {
            void ledgerRemove(ctx.vaultId, newRel);
            // Still there, and still that version: without this it looks like a new
            // file nobody added, and auto add makes a second one of it.
            if (base && !samePlace && (await onDisk(from))) void ledgerRecord(ctx.vaultId, oldRel, base);
          }
        }
      }
      setLoading(false);
      return true;
    },
    [client],
  );

  return { run, loading, error, errorRef, leftRef };
}
