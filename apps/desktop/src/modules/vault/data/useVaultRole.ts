import { useEffect, useState } from "react";
import { useSupabaseClient, useUser } from "@helios/auth";
import type { VaultId } from "./types";

/**
 * Per-vault permission checks, backed by the server-side `pdm_is_admin_in` /
 * `pdm_can_edit_in` RPCs (which treat a global role as authoritative in every
 * vault). These gate UI affordances for the ACTIVE vault; the RLS + RPCs
 * enforce the same rules server-side regardless of what the client shows.
 *
 * `null` vaultId (no active vault yet) resolves to false.
 */
type PermissionRpc = "pdm_is_admin_in" | "pdm_can_edit_in";

// The rail, the session and the screen on show ask the same thing in the same
// moment when a vault opens: one request answers them all. Nothing is kept once
// it has answered, so a role that changed is seen by the next mount as before.
const asking = new WeakMap<object, Map<string, Promise<boolean>>>();
function ask(client: ReturnType<typeof useSupabaseClient>, rpc: PermissionRpc, vaultId: VaultId, userId: string): Promise<boolean> {
  let mine = asking.get(client);
  if (!mine) {
    mine = new Map();
    asking.set(client, mine);
  }
  const key = `${rpc}|${vaultId}|${userId}`;
  const out = mine.get(key);
  if (out) return out;
  const m = mine;
  const p = (async () => {
    const { data } = await client.rpc(rpc, { p_vault_id: vaultId });
    return Boolean(data);
  })();
  m.set(key, p);
  const done = () => { if (m.get(key) === p) m.delete(key); };
  p.then(done, done);
  // One that hangs must not answer for a mount minutes later.
  setTimeout(done, 5_000);
  return p;
}

function useVaultPermission(rpc: PermissionRpc, vaultId: VaultId | null): boolean {
  const client = useSupabaseClient();
  const user = useUser();
  const [allowed, setAllowed] = useState(false);

  useEffect(() => {
    if (!user || !vaultId) {
      setAllowed(false);
      return;
    }
    let mounted = true;
    (async () => {
      const ok = await ask(client, rpc, vaultId, user.id);
      if (mounted) setAllowed(ok);
    })();
    return () => {
      mounted = false;
    };
  }, [client, user, vaultId, rpc]);

  return allowed;
}

/** Is the current user an admin (or owner) of this vault? */
export function useIsVaultAdmin(vaultId: VaultId | null): boolean {
  return useVaultPermission("pdm_is_admin_in", vaultId);
}

/** May the current user edit (admin/editor/owner) in this vault? */
export function useCanEditVault(vaultId: VaultId | null): boolean {
  return useVaultPermission("pdm_can_edit_in", vaultId);
}

/** May the current user create a NEW vault? Mirrors the vaults_insert_admin
 *  policy (20260714030000): `pdm.is_admin_in(id)` evaluated for a
 *  not-yet-existing id, which only a GLOBAL legacy admin row or the
 *  vault.admin capability can satisfy — so probing is_admin_in with a fresh
 *  random uuid evaluates exactly that predicate. (The old gate was the
 *  legacy-only global pdm_is_admin, which hid the New-vault form from
 *  capability-only admins the policy accepts.) */
export function useCanCreateVault(): boolean {
  const [probeId] = useState(() => crypto.randomUUID());
  return useVaultPermission("pdm_is_admin_in", probeId);
}
