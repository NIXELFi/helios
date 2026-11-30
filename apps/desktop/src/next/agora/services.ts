import { useSyncExternalStore } from "react";
import type { SupabaseClient } from "@helios/auth";
import type { Caps, Item, Subteam } from "../../modules/purchasing/lib/api";
import type { PurchasingData } from "../../modules/purchasing/lib/usePurchasing";
import type { FinanceData } from "../../modules/purchasing/finance/useFinance";
import type { ApprovalRule } from "../../modules/purchasing/lib/queue";

/** Everything Agora's screens read. Published by Runtime, null while nobody is signed in. */
export interface AgoraServices {
  client: SupabaseClient;
  uid: string | null;
  /** The signed in person's name, for `entered by`. */
  me: string;
  pur: PurchasingData;
  /** Null until one load succeeded: before that nothing may read as a fact. */
  purAt: number | null;
  purError: string | null;
  fin: FinanceData;
  finAt: number | null;
  finError: string | null;
  loading: boolean;
  /** Reads the parts once more and answers what came back. Throws when it could not: a vote is not sent on an old answer. */
  read: () => Promise<PurchasingData>;
  /** Both, after a write or by hand. Never throws. */
  reload: () => Promise<void>;
  caps: Caps | null;
  can: {
    approve: boolean; order: boolean; override: boolean;
    books: boolean; editBooks: boolean; structure: boolean;
    /** Subteams this person asks for parts in. Every one for an exec. */
    ask: Subteam[];
    /** Their own subteams (a role in it), not everything an exec may touch. */
    mine: Subteam[];
  };
  rule: ApprovalRule;
  taxPct: number | null;
  /** Who a vote or an event is by. Null until the directory answered. */
  names: ReadonlyMap<string, string> | null;
  byId: ReadonlyMap<string, Item>;
  /** Why nothing can be written now, or null. */
  off: string | null;
}

let state: AgoraServices | null = null;
const subs = new Set<() => void>();
export function putAgora(next: AgoraServices | null): void {
  state = next;
  for (const s of subs) s();
}
const sub = (cb: () => void) => {
  subs.add(cb);
  return () => void subs.delete(cb);
};
export const useAgora = (): AgoraServices | null => useSyncExternalStore(sub, () => state, () => null);
export const agoraNow = (): AgoraServices | null => state;
/** Read only, for other modules: null before the first load. */
export const useAgoraData = (): PurchasingData | null => {
  const a = useAgora();
  return a && a.purAt !== null ? a.pur : null;
};
