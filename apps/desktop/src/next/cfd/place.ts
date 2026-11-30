export type CfdView = "inputs" | "curves" | "waves" | "studies" | "lap";
export type CfdPlace =
  | { at: "designs" }
  | { at: "compare" }
  | { at: "design"; path: string; view?: CfdView; run?: string | null; study?: string | null };

/** Config files this computer has opened. Forgetting one touches no file. */
export interface Known { path: string; at: number }
export const DESIGNS_KEY = "helios.next.cfd.designs";
export const HIDDEN_KEY = "helios.next.cfd.hidden";
