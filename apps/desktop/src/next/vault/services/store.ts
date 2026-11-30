/**
 * What the Vault knows, published once per window by the engine and read
 * anywhere: Vault, Today, Search, Agora. Reading never fetches anything.
 */
import type { SwDoc } from "../../../modules/vault/data/useSwDocs";
import type { LeaveOut, LeaveOutTest, RuleKind } from "../../../modules/vault/data/leave-out";
import { useCallback, useRef, useSyncExternalStore } from "react";
import type { AutoSyncStatus } from "../../../modules/vault/data/useAutoSync";
import type { AutoAddStatus } from "../../../modules/vault/data/useAutoAddDrafts";
import type { VaultAccess } from "../../../modules/vault/data/useVaultAccess";
import type { DownloadMode } from "../../../modules/vault/data/useDownloadMode";
import type { VaultPermissions } from "../../../modules/vault/data/useVaultPermissions";
import type { UseWatchedFiles } from "../../../modules/vault/data/useWatchedFiles";
import type { LocalFile } from "../../../modules/vault/data/useLocalFolderScan";
import type { FileId, Folder, FolderId, Lock, UserId, Vault, VaultFile, VaultId, Version } from "../../../modules/vault/data/types";
import type { FileState } from "../state";
import type { Verbs } from "./verbs";

export interface VaultServices {
  me: UserId;
  access: VaultAccess;
  retryAccess: () => void;

  vault: Vault | null;
  vaultId: VaultId | null;
  vaults: Vault[];
  /** `none` is a fact (the list came and is empty), never a failed or pending load. */
  vaultsState: "loading" | "error" | "none" | "ready";
  vaultsError: string | null;
  refetchVaults: () => void;
  /** Refused while something is being sent: the answer is the sentence to print. */
  setVault: (id: VaultId) => string | null;

  perms: VaultPermissions;
  root: string | null;
  vaultPath: string | null;
  setRoot: (path: string | null) => void;
  /** What this computer does. Archived vaults are always `manual`. */
  mode: DownloadMode;
  chosenMode: DownloadMode;
  setMode: (m: DownloadMode) => void;
  archived: boolean;
  /** What is not downloaded by itself. Absent only in tests. */
  leaveOut?: { test: LeaveOutTest | null; mine: LeaveOut; team: LeaveOut; setMine: (kind: RuleKind, value: string, on: boolean) => void };

  /** Null until the catalog arrived once. */
  files: VaultFile[] | null;
  filesError: string | null;
  fileById: ReadonlyMap<FileId, VaultFile>;
  versionsByFileId: Map<FileId, Version[]>;
  folders: Folder[] | null;
  foldersError: string | null;
  folderById: ReadonlyMap<FolderId, Folder>;
  /** When the lists last answered. For `From 1:52 PM`. */
  loadedAt: Date | null;

  /** The server's locks, never a guess. Null: it has not said. Not "nobody". */
  locks: Lock[] | null;
  lockByFile: ReadonlyMap<FileId, Lock> | null;
  locksError: string | null;
  /** Number of the read `locks` came from. */
  locksAsOf: number;
  /** A lock was asked for and the list has not settled it. Nothing is armed on these. */
  asked: ReadonlySet<FileId>;

  deletedFiles: VaultFile[] | null;
  deletedFolders: Folder[] | null;
  deletedError: string | null;

  localFiles: LocalFile[] | null;
  rootMissing: boolean;
  openInSw: ReadonlySet<string>;
  scanError: string | null;
  /** SolidWorks is running with the add-in: nothing can say what it holds unsaved. */
  cadRunning: boolean;
  /** What SolidWorks holds unsaved, as the add-in reports it. Empty without one that does. */
  swDocs: readonly SwDoc[];

  states: ReadonlyMap<FileId, FileState>;
  nameOf: (id: UserId | null | undefined) => string;
  names: ReadonlyMap<UserId, string>;

  unmatched: LocalFile[];
  blockedSolverOutput: LocalFile[];
  autoAdd: AutoAddStatus;
  /** Which versions the copies here are: files the server did not answer about, and all it has not answered about yet. */
  lookups: { failed: number; waiting: number };

  watched: UseWatchedFiles;
  offlineSince: Date | null;

  refresh: () => void;
  rescan: () => void;
  /** Resolves true when a scan that began after this call has landed. */
  freshScan: () => Promise<boolean>;

  verbs: Verbs;
}

export interface SyncView {
  enabled: boolean;
  status: AutoSyncStatus;
  resume: () => void;
}

export function makeStore<T>(initial: T) {
  let v = initial;
  const subs = new Set<() => void>();
  return {
    get: () => v,
    set(next: T) {
      if (Object.is(next, v)) return;
      v = next;
      for (const s of [...subs]) s();
    },
    subscribe(cb: () => void) {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
  };
}
export type Store<T> = ReturnType<typeof makeStore<T>>;

export function useStore<T>(s: Store<T>): T {
  return useSyncExternalStore(s.subscribe, s.get, s.get);
}

/** Re-renders only when what `pick` returns changes. */
export function useStoreSlice<T, R>(s: Store<T>, pick: (v: T) => R): R {
  const p = useRef(pick);
  p.current = pick;
  const get = useCallback(() => p.current(s.get()), [s]);
  return useSyncExternalStore(s.subscribe, get, get);
}

export const vaultStore = makeStore<VaultServices | null>(null);
export const syncStore = makeStore<SyncView | null>(null);
/** Search, Agora: a surface that needs the files, without Vault being opened. */
export const wantStore = makeStore(false);

/** Null until somebody is signed in and the Vault part is up. */
export const useVaultServices = (): VaultServices | null => useStore(vaultStore);
export const useVaultSlice = <R,>(pick: (v: VaultServices | null) => R): R => useStoreSlice(vaultStore, pick);
export const useVaultSync = (): SyncView | null => useStore(syncStore);
export const needVault = (): void => wantStore.set(true);
/** Places outside a module that show vault facts right now (an open Search panel). They count as live. */
export const surfaceStore = makeStore<ReadonlySet<string>>(new Set());
export function setVaultSurface(id: string, on: boolean): void {
  if (on) wantStore.set(true);
  const n = new Set(surfaceStore.get());
  if (on ? n.has(id) : !n.has(id)) return;
  if (on) n.add(id);
  else n.delete(id);
  surfaceStore.set(n);
}

/** Resolves when `test` holds, or false after `ms`. */
export function waitForVault(test: (v: VaultServices) => boolean, ms = 5000): Promise<boolean> {
  const now = vaultStore.get();
  if (now && test(now)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = (ok: boolean) => {
      clearTimeout(t);
      un();
      resolve(ok);
    };
    const t = setTimeout(() => done(false), ms);
    const un = vaultStore.subscribe(() => {
      const v = vaultStore.get();
      if (!v) done(false);
      else if (test(v)) done(true);
    });
  });
}
