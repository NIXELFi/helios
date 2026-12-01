import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { useSupabaseClient } from "@helios/auth";
import type { Vault, VaultId } from "./types";
import { applyRule, parseLeaveOut, type LeaveOut, type RuleKind } from "./leave-out";
import { notifyVaultsChanged } from "./useVaults";

const STORAGE_KEY = "helios.vault.leaveOut";
type Saved = Record<string, unknown>;

function read(): Saved {
  try {
    const o = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    return o && typeof o === "object" && !Array.isArray(o) ? o : {};
  } catch {
    return {};
  }
}

const subs = new Set<() => void>();
function subscribe(cb: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY || e.key === null) cb();
  };
  subs.add(cb);
  window.addEventListener("storage", onStorage);
  return () => {
    subs.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}

/** What this computer leaves out of one vault. Kept beside the download mode, per vault. */
export function useMyLeaveOut(vaultId: VaultId | null): { mine: LeaveOut; setMine: (kind: RuleKind, value: string, on: boolean) => void } {
  // A string, so a read that changed nothing is the same value.
  const raw = useSyncExternalStore(subscribe, () => (vaultId ? JSON.stringify(read()[vaultId] ?? null) : "null"));
  const mine = useMemo(() => parseLeaveOut(JSON.parse(raw)), [raw]);
  const setMine = useCallback(
    (kind: RuleKind, value: string, on: boolean) => {
      if (!vaultId) return;
      const all = read();
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...all, [vaultId]: applyRule(parseLeaveOut(all[vaultId]), kind, value, on) }));
      } catch {
        /* storage full or off */
      }
      for (const s of subs) s();
    },
    [vaultId],
  );
  return { mine, setMine };
}

/** Every vault's rules of this computer, as text: for a reader of all vaults at once. */
export function useAllMyLeaveOut(): string {
  return useSyncExternalStore(subscribe, () => JSON.stringify(read()));
}

/**
 * What nobody's Helios gets by itself. The vault list is read again on every
 * focus; only a changed value is a new object, so a refetch restarts no sync.
 * `known`: the server has the setting (the 20261201 migration is applied).
 */
export function useTeamLeaveOut(vault: Vault | null): { team: LeaveOut; known: boolean } {
  const raw = JSON.stringify(vault?.leave_out ?? null);
  const team = useMemo(() => parseLeaveOut(JSON.parse(raw)), [raw]);
  return { team, known: !!vault && vault.leave_out !== undefined };
}

export const NO_TEAM_RULES = "The server does not have this setting yet";

/**
 * Admins only, through the vaults UPDATE policy. One rule at a time on a fresh
 * read, so two admins do not write over each other's whole list.
 */
export function useSetTeamLeaveOut() {
  const client = useSupabaseClient();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(
    async (vaultId: VaultId, kind: RuleKind, value: string, on: boolean): Promise<boolean> => {
      setSaving(true);
      setError(null);
      try {
        const table = () => client.from("vaults") as any;
        const fail = (e: { message?: string; code?: string }) =>
          new Error(e.code === "42703" || e.code === "PGRST204" ? NO_TEAM_RULES : String(e.message ?? e));
        const now = await table().select("id, leave_out").eq("id", vaultId);
        if (now.error) throw fail(now.error);
        const row = Array.isArray(now.data) ? now.data[0] : null;
        if (!row || row.leave_out === undefined) throw new Error(NO_TEAM_RULES);
        const next = applyRule(parseLeaveOut(row.leave_out), kind, value, on);
        const { data, error: err } = await table().update({ leave_out: next }).eq("id", vaultId).select("id, leave_out");
        if (err) throw fail(err);
        // A write RLS filtered out comes back with no row and no error.
        const back = Array.isArray(data) ? data[0] : null;
        if (!back || parseLeaveOut(back.leave_out)[kind === "folder" ? "folders" : "exts"].includes(value) !== on) {
          throw new Error("You don't have permission to change this vault.");
        }
        notifyVaultsChanged();
        return true;
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        return false;
      } finally {
        setSaving(false);
      }
    },
    [client],
  );
  return { run, saving, error };
}
