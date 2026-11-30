import type { TodayFile } from "../model/files";

/** Everything Today and Search take from the Vault. The only file that knows its provider. */
export interface TodayVault {
  /** `off`: not signed in or no access to look. */
  status: "off" | "loading" | "ready" | "error" | "noRole" | "noVault";
  error: string | null;
  vaultName: string | null;
  files: readonly TodayFile[];
  byId: ReadonlyMap<string, TodayFile>;
  /** The disk and the lock list were both read: states can be believed. */
  known: boolean;
  noFolder: boolean;
  rootMissing: boolean;
  offlineSince: Date | null;
  /** Set: this is the last whole picture, from then. */
  staleAt: Date | null;
  spotlightId: string | null;
  canEdit: boolean;
  /** Get the newest bytes of these. Reaches nobody. Null when the app cannot now. */
  /** Answers how it went, in the Vault's words. */
  get: ((ids: string[]) => Promise<{ text: string; tone?: "error" } | null>) | null;
  getWhy: string | null;
  getting: { done: number; total: number } | null;
  getError: string | null;
  retry: () => void;
  folders: readonly { id: string; name: string; where: string }[];
}
