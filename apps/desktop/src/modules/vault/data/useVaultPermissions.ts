import { useEffect, useState } from "react";
import { useIsAdmin } from "./useIsAdmin";
import { useMyRole } from "./useMyRole";
import { useCanEditVault, useIsVaultAdmin } from "./useVaultRole";
import type { VaultId } from "./types";

export interface VaultPermissions {
  /** Global admin: only for truly global affordances. */
  isAdmin: boolean;
  /** May write in this vault. */
  canEdit: boolean;
  /** Vault admin: move files, delete a folder that still has files, release
   *  other people's locks, spotlight, archive, assembly alert. */
  isVaultAdmin: boolean;
  /** False for the first moments after a vault switch, when every answer above
   *  is still its "no" default. Say nothing about missing rights until then. */
  ready: boolean;
}

/** How long a "no" is treated as "not answered yet". */
const SETTLE_MS = 2500;

/**
 * Per-active-vault permissions, UNIONED with the global role. The per-vault
 * helper (pdm_can_edit_in) is authoritative when present; the global fallback
 * (admin/owner via pdm_is_admin, or a global editor via useMyRole) keeps edit
 * affordances working when that RPC isn't deployed yet (the server RLS
 * enforces the real rule regardless of what the client shows).
 */
export function useVaultPermissions(vaultId: VaultId | null): VaultPermissions {
  const isAdmin = useIsAdmin();
  const myRole = useMyRole();
  const canEditHere = useCanEditVault(vaultId);
  const adminHere = useIsVaultAdmin(vaultId);
  const canEdit = canEditHere || isAdmin || myRole === "editor" || myRole === "owner";
  const isVaultAdmin = adminHere || isAdmin;

  const [settled, setSettled] = useState(false);
  useEffect(() => {
    setSettled(false);
    const t = setTimeout(() => setSettled(true), SETTLE_MS);
    return () => clearTimeout(t);
  }, [vaultId]);

  return { isAdmin, canEdit, isVaultAdmin, ready: settled || canEdit };
}
