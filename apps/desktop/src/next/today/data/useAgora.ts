import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { PurchasingData } from "../../../modules/purchasing/lib/usePurchasing";

/**
 * The one purchasing load Today and Search read. Agora's provider publishes its
 * own (`usePublishAgora`); until it does, AgoraFeed in next/today loads once and
 * again on return after five minutes. Never two pollers.
 */
interface State { own: PurchasingData | null; agora: PurchasingData | null; published: boolean }
let state: State = { own: null, agora: null, published: false };
const subs = new Set<() => void>();
const put = (p: Partial<State>) => {
  state = { ...state, ...p };
  for (const s of subs) s();
};
const sub = (cb: () => void) => {
  subs.add(cb);
  return () => void subs.delete(cb);
};

/** For Agora's provider: its data while mounted, null before the first answer. */
export function usePublishAgora(data: PurchasingData | null): void {
  useEffect(() => put({ agora: data, published: true }), [data]);
  useEffect(() => () => put({ agora: null, published: false }), []);
}
export const useAgoraPublished = (): boolean => useSyncExternalStore(sub, () => state.published, () => false);
export const putOwnAgora = (data: PurchasingData | null): void => put({ own: data });

export function useTodayAgora(): { data: PurchasingData } | null {
  const data = useSyncExternalStore(sub, () => (state.published ? state.agora : state.own), () => null);
  return useMemo(() => (data ? { data } : null), [data]);
}
