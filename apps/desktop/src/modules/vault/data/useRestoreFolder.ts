import { useCallback, useState, useRef } from "react";
import { useSupabaseClient } from "@helios/auth";
import type { FolderId } from "./types";
import { friendlyPgError } from "./pg-errors";
import { isOldFolderServer } from "./folder-now";
import { notifyLockChange } from "./lock-events";

/** Restore a soft-deleted folder via pdm_restore_folder (clears deleted_at on
 *  its whole delete_batch + re-anchors deleted ancestors). Inverse of
 *  useDeleteFolder. Authorization (only the deleter or a vault admin) is
 *  enforced server-side in the SECURITY DEFINER function. Mirror of
 *  useRestoreFile. */
export function useRestoreFolder() {
  const client = useSupabaseClient();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  /** `error`, readable in the same tick run() answers (state is stale there). */
  const errorRef = useRef<Error | null>(null);

  const run = useCallback(async (folder_id: FolderId): Promise<boolean> => {
    setLoading(true);
    errorRef.current = null;
    setError(null);
    const { error: err } = await client.rpc("pdm_restore_folder", { p_folder_id: folder_id });
    setLoading(false);
    if (err) {
      errorRef.current = new Error(friendlyPgError(err, "folder").message);
      setError(errorRef.current);
      return false;
    }
    // Restoring brings the subtree (and its files) back; lock state is unchanged
    // (delete released them), but broadcast so lock views refresh promptly.
    notifyLockChange();
    return true;
  }, [client]);

  /** Only this folder and what is below it, of the same delete. "missing": the server is too old to know how. */
  const runOnly = useCallback(async (folder_id: FolderId): Promise<"done" | "missing" | "failed"> => {
    setLoading(true);
    errorRef.current = null;
    setError(null);
    const { error: err } = await client.rpc("pdm_restore_folder_only", { p_folder_id: folder_id });
    setLoading(false);
    if (isOldFolderServer(err)) return "missing";
    if (err) {
      errorRef.current = new Error(friendlyPgError(err, "folder").message);
      setError(errorRef.current);
      return "failed";
    }
    notifyLockChange();
    return "done";
  }, [client]);

  return { run, runOnly, loading, error, errorRef };
}
