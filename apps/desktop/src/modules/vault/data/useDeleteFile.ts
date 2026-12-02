import { useCallback, useState, useRef } from "react";
import { useSupabaseClient } from "@helios/auth";
import type { FileId } from "./types";
import { friendlyPgError } from "./pg-errors";
import { notifyLockChange } from "./lock-events";

export function useDeleteFile() {
  const client = useSupabaseClient();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  /** `error`, readable in the same tick run() answers (state is stale there). */
  const errorRef = useRef<Error | null>(null);

  const run = useCallback(async (file_id: FileId): Promise<boolean> => {
    setLoading(true);
    errorRef.current = null;
    setError(null);
    // Soft delete: pdm_delete_file sets deleted_at (recoverable from the recycle
    // bin) instead of a hard DELETE. Auth (lock holder or admin) is enforced
    // server-side in the SECURITY DEFINER function.
    const { error: err } = await client.rpc("pdm_delete_file", { p_file_id: file_id });
    setLoading(false);
    if (err) {
      errorRef.current = new Error(friendlyPgError(err, "file").message);
      setError(errorRef.current);
      return false;
    }
    // Deleting a file removes any lock on it; broadcast so lock views
    // (WhoHasWhat) reconcile a deleted-while-locked file immediately rather
    // than waiting on the realtime channel. Mirrors useReleaseLock.
    notifyLockChange();
    return true;
  }, [client]);

  return { run, loading, error, errorRef };
}
