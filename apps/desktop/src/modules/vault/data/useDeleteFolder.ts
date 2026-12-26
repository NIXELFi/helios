import { useCallback, useState, useRef } from "react";
import { useSupabaseClient } from "@helios/auth";
import type { FileId, FolderId, UserId } from "./types";
import { friendlyPgError } from "./pg-errors";
import { isOldFolderServer, readFolderNow, type FolderNow } from "./folder-now";
import { notifyLockChange } from "./lock-events";

/** Soft-delete a folder subtree via pdm_delete_folder. The SECURITY DEFINER RPC
 *  stamps one delete_batch on the folder + its live descendant folders/files,
 *  releasing any active locks, so a later restore brings back exactly that
 *  batch. Role rules (editor for empty subtrees, admin when live files remain)
 *  are enforced server-side; its RAISE EXCEPTION copy ("contains N file(s)…")
 *  passes through verbatim as the UI message. Mirror of useDeleteFile. */
export function useDeleteFolder() {
  const client = useSupabaseClient();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  /** `error`, readable in the same tick run() answers (state is stale there). */
  const errorRef = useRef<Error | null>(null);

  const run = useCallback(async (folder_id: FolderId): Promise<boolean> => {
    setLoading(true);
    errorRef.current = null;
    setError(null);
    const { error: err } = await client.rpc("pdm_delete_folder", { p_folder_id: folder_id });
    setLoading(false);
    if (err) {
      errorRef.current = new Error(friendlyPgError(err, "folder").message);
      setError(errorRef.current);
      return false;
    }
    // Deleting a subtree releases any locks on its files; broadcast so lock
    // views reconcile immediately rather than waiting on the realtime channel.
    notifyLockChange();
    return true;
  }, [client]);

  /**
   * The same, for exactly what was agreed to: `files` and `held` (checked out by
   * others) as the question named them. When more is in the folder by now nothing is
   * deleted, and what is there now comes back so it can be asked again. A server
   * without the check is asked just before the delete instead.
   */
  const runReviewed = useCallback(async (folder_id: FolderId, seen: { files: readonly FileId[]; held: readonly FileId[]; me: UserId | null }): Promise<"done" | "failed" | FolderNow> => {
    const no = (message: string) => {
      errorRef.current = new Error(message);
      setError(errorRef.current);
      return "failed" as const;
    };
    setLoading(true);
    errorRef.current = null;
    setError(null);
    try {
      const { error: err } = await client.rpc("pdm_delete_reviewed_folder", { p_folder_id: folder_id, p_file_ids: seen.files, p_held_file_ids: seen.held });
      if (!err) {
        notifyLockChange();
        return "done";
      }
      const old = isOldFolderServer(err);
      if (!old && err.code !== "PT409") return no(friendlyPgError(err, "folder").message);
      const now = await readFolderNow(client, folder_id, seen.me);
      const more = now.files.some((f) => !seen.files.includes(f.id)) || now.held.some((l) => !seen.held.includes(l.id));
      if (more) return now;
      if (!old) return no("The folder changed at that moment. Nothing was deleted. Try again.");
    } catch (e) {
      return no(`What is in the folder now could not be read, so nothing was deleted. ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setLoading(false);
    }
    return (await run(folder_id)) ? "done" : "failed";
  }, [client, run]);

  return { run, runReviewed, loading, error, errorRef };
}
