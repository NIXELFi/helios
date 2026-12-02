import { useCallback, useState, useRef } from "react";
import { useSupabaseClient, useUser } from "@helios/auth";
import type { Vault } from "./types";
import { friendlyPgError } from "./pg-errors";

export function useCreateVault() {
  const client = useSupabaseClient();
  const user = useUser();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  /** `error`, readable in the same tick run() answers (state is stale there). */
  const errorRef = useRef<Error | null>(null);

  const run = useCallback(
    async (name: string): Promise<Vault | null> => {
      if (!user) {
        errorRef.current = new Error("Your session has expired — please sign in again.");
        setError(errorRef.current);
        return null;
      }
      setLoading(true);
      errorRef.current = null;
      setError(null);
      const { data, error: err } = await (client.from("vaults") as any)
        .insert({ name, created_by: user.id })
        .select()
        .single();
      setLoading(false);
      if (err) {
        errorRef.current = new Error(friendlyPgError(err, "vault").message);
        setError(errorRef.current);
        return null;
      }
      return data as Vault;
    },
    [client, user],
  );

  return { run, loading, error, errorRef };
}
