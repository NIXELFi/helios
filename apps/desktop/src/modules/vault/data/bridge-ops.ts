/**
 * What this window is doing for the SOLIDWORKS add-in right now, by the id the bridge
 * gave it. The bridge asks every few seconds (`bridge://ping`) and waits for an op as
 * long as it is named here: a large upload takes as long as it takes, and one that
 * nobody runs any more must not be waited for.
 */
const active = new Set<string>();

export const activeBridgeOps = (): string[] => [...active];

/** Returns what ends it (idempotent). */
export function beginBridgeOp(id: string): () => void {
  active.add(id);
  return () => void active.delete(id);
}
