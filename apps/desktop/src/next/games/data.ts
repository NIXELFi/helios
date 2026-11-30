import { useCallback, useEffect, useState } from "react";
import type { SupabaseClient } from "@helios/auth";
import { fetchBudgets, fetchLedger, type BudgetStanding, type LedgerEntry } from "../../modules/games/api";
import { loadState, type Load } from "../kit";
import { usePmStore } from "@pm/lib/pmStore";
import { learnTeams } from "../system/teams";

interface Query<T> {
  load: Load<T[]>;
  retry: () => void;
}

/** One read per token while on screen; what was read stays when a refresh fails. */
function useRows<T>(client: SupabaseClient | null, read: (c: SupabaseClient) => Promise<T[]>, token: number, on: boolean): Query<T> {
  const [st, set] = useState<{ data: T[] | null; error: unknown; loading: boolean; at: Date | null }>({ data: null, error: null, loading: true, at: null });
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (!client || !on) return;
    let live = true;
    set((s) => ({ ...s, loading: true }));
    read(client)
      .then((data) => live && set({ data, error: null, loading: false, at: new Date() }))
      .catch((error: unknown) => live && set((s) => ({ ...s, error, loading: false })));
    return () => {
      live = false;
    };
  }, [client, read, token, again, on]);
  return {
    load: loadState<T[]>({ data: st.data, loading: st.loading, error: st.error, loadedAt: st.at, everLoaded: st.data !== null, isEmpty: (d) => d.length === 0 }),
    retry: useCallback(() => setAgain((n) => n + 1), []),
  };
}

const ledger = (c: SupabaseClient) => fetchLedger(c, 40);
export const useLedger = (client: SupabaseClient | null, token: number, on: boolean): Query<LedgerEntry> => useRows(client, ledger, token, on);
export const useBudgets = (client: SupabaseClient | null, token: number, on: boolean): Query<BudgetStanding> => useRows(client, fetchBudgets, token, on);

/** Subteam codes, learned from Projects when it has been read. */
export function useTeamNames(): void {
  const teams = usePmStore((s) => s.subteams);
  useEffect(() => learnTeams(teams), [teams]);
}
