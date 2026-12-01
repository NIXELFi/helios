import { useCallback, useEffect, useRef, useState } from "react";
import { useSupabaseClient } from "@helios/auth";
import { useIsVaultAdmin } from "./useVaultRole";
import type { QueryResult, VaultId, VaultUser } from "./types";

/** Every auth user + their role. With no `vaultId` (left out) this lists
 *  GLOBAL roles via the admin-gated `pdm_admin_list_users` RPC. With a
 *  `vaultId` it lists the EFFECTIVE per-vault role via `pdm_list_vault_roles`
 *  (the per-vault row if present, else the global one — `scope` distinguishes).
 *  Both raise for non-admins, surfaced as `error`. The client uses
 *  `db.schema = 'pdm'`, so the RPCs resolve to their `pdm.pdm_*` aliases.
 *
 *  `null` is "the vault is not known yet": nothing is asked. It used to fall
 *  through to the GLOBAL list, which raises for everyone but a global admin.
 *
 *  The per-vault list is only asked for by an admin of that vault (the server's
 *  own rule, `pdm_is_admin_in`): every member's Vault used to ask and be
 *  refused on each open, which was nearly all of the 'not authorized' errors in
 *  the database log. A caller that already knows passes `enabled`; without it
 *  the hook asks. Not asked means `data: null`, exactly what a refusal gave. */
export function useVaultUsers(vaultId?: VaultId | null, opts: { enabled?: boolean } = {}): QueryResult<VaultUser[]> {
  const client = useSupabaseClient();
  const adminHere = useIsVaultAdmin(opts.enabled === undefined ? vaultId ?? null : null);
  const on = vaultId === null ? false : opts.enabled ?? (vaultId === undefined ? true : adminHere);
  const [data, setData] = useState<VaultUser[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [tick, setTick] = useState(0);
  // Mirror of `data` so the fetch effect can tell an initial load from a
  // background refetch without re-running when data changes.
  const dataRef = useRef<VaultUser[] | null>(data);
  dataRef.current = data;

  useEffect(() => {
    if (!on) {
      setData(null);
      setError(null);
      setLoading(false);
      return;
    }
    let mounted = true;
    // Only show the loading state on the initial load (no data yet). A
    // background refetch (e.g. after a grant/revoke mutation) keeps the prior
    // rows on screen instead of blanking the whole table, then swaps them in
    // when the new data arrives.
    if (dataRef.current === null) setLoading(true);
    setError(null);
    (async () => {
      const { data: rows, error: err } = vaultId
        ? await client.rpc("pdm_list_vault_roles", { p_vault_id: vaultId })
        : await client.rpc("pdm_admin_list_users");
      if (!mounted) return;
      if (err) {
        setError(new Error(err.message ?? String(err)));
        setData(null);
      } else {
        setData((rows as VaultUser[]) ?? []);
      }
      setLoading(false);
    })();
    return () => {
      mounted = false;
    };
  }, [client, tick, vaultId, on]);

  const refetch = useCallback(() => setTick((t) => t + 1), []);
  return { data, loading, error, refetch };
}
