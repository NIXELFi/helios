// Everything a Vault surface needs to exist ONCE per window, whichever look is
// drawing it: the folder list, the lock list, the local scan and watcher, the
// deleted lists and the reaper, auto add, realtime and the cursor reconcile.
// BrowseScreen (classic) and the next provider both run on this. Never mount
// two of them: a second catalog was 30 percent of production database time.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSupabaseClient, useUser } from "@helios/auth";
import { useActiveVault } from "./useActiveVault";
import { useFolders } from "./useFolders";
import { useLocks } from "./useLocks";
import { useVaultPermissions } from "./useVaultPermissions";
import { useVaultFolder } from "./useVaultFolder";
import { leaveOutTest } from "./leave-out";
import { useReadonlyGuard } from "./useReadonlyGuard";
import { useMyLeaveOut, useTeamLeaveOut } from "./useLeaveOut";
import { useDownloadMode } from "./useDownloadMode";
import { useLocalFolderScan } from "./useLocalFolderScan";
import { useVaultFiles } from "./vault-files-context";
import { useDeletedFiles } from "./useDeletedFiles";
import { useDeletedFolders } from "./useDeletedFolders";
import { useDeletedFileReaper } from "./useDeletedFileReaper";
import { ensureLocalFolderTree } from "./ensureLocalFolderTree";
import { deletedByPath } from "./deleted-paths";
import { normalizePathForCompare } from "./local-match";
import type { LocalFile } from "./useLocalFolderScan";
import { useVaultRealtime } from "./useVaultRealtime";
import { useVaultCursor } from "./useVaultCursor";
import { useVaultUsers } from "./useVaultUsers";
import { usePeopleNames } from "./usePeopleNames";
import { useAutoAddDrafts } from "./useAutoAddDrafts";
import { applyFileEvent, applyVersionEvent, lacksLatest, REFETCH, type RowEvent } from "./apply-events";
import { useCheckInDelta } from "./useCheckInDelta";
import { findUnmatchedLocal, vaultSnapshotConsistent } from "./find-unmatched";
import { partitionSolverOutput } from "./ansys-solver-output";
import type { VaultCursor } from "./vault-cursor";
import type { FileId, UserId, VaultFile, Version } from "./types";

// How often to fall back to a full local rescan if the filesystem watcher
// drops events. 30s is short enough to feel live, long enough to be cheap.
const LOCAL_RESCAN_INTERVAL_MS = 30_000;

// How often to probe the vault's cheap change-signature (useVaultCursor) as a
// safety net behind realtime. Each probe is a handful of empty head requests,
// not a full-list refetch, so 15s stays near-live without the egress cost — a
// full reconcile only runs when the signature actually moves.
const VAULT_POLL_MS = 15_000;

// Apply realtime payloads incrementally (patch the changed row into the list)
// instead of re-pulling the whole vault on every event. Makes a teammate's
// check-in/add/delete/rename appear in the next React commit instead of after a
// full refetch (noticeable at the vault root on big vaults). Any unusable
// payload falls back to a refetch (REFETCH sentinel), and the useVaultCursor
// count poll self-heals drift — flip to false for the pure-refetch behavior.
const VAULT_INCREMENTAL_APPLY = true;

const NOTHING: LocalFile[] = [];

// Rows that arrived without their version are re-read together after this long,
// so a teammate's bulk first check-in is a few requests, not one per file.
const LATEST_FILL_MS = 500;

export interface VaultSessionOptions {
  /**
   * Vault is on screen in a visible window. While it isn't, the periodic disk
   * walk, the focus rescan and the Supabase change-probe stand down; the
   * filesystem WATCHER and realtime stay on so background auto-sync still
   * reacts to a SOLIDWORKS save.
   */
  live: boolean;
  /** Read the server's locks only, never the optimistic overlay. */
  canonicalLocks?: boolean;
  /** The only root the folder tree may be made under: one a scan found, not a drive that is gone. Left out: any. */
  treeAt?: string | null;
  /** Background adds leave what stands in Deleted alone: adding it brings the old row back for everyone. */
  skipDeleted?: boolean;
  /** Asked before the reaper removes a copy. Left out: the read-only mark alone decides. */
  disk?: { bytesAre: (path: string, sha: string) => Promise<boolean> };
}

export function useVaultSession({ live, canonicalLocks = false, treeAt, skipDeleted = false, disk }: VaultSessionOptions) {
  const user = useUser();
  const supabase = useSupabaseClient();

  const { activeVault: vault, activeVaultId: vaultId, vaults, loading: vaultsLoading, error: vaultsError, setActiveVaultId, refetch: refetchVaults } = useActiveVault();
  const perms = useVaultPermissions(vaultId);

  const { data: folders, loading: foldersLoading, error: foldersError, refetch: refetchFolders } = useFolders(vaultId ?? undefined);
  const { data: locks, error: locksError, loading: locksLoading, refetch: refetchLocks, asOf: locksAsOf } = useLocks({ overlay: !canonicalLocks });

  // Local vault folder scan — auto-rescan on window focus + 30s interval +
  // native filesystem watcher so the synced/modified state stays live without
  // the user touching a button. The folder is per-vault: SDM26 and SDM27 each
  // remember their own working directory.
  // Shared-root model: user picks ONE root in Settings, each vault syncs
  // into `<root>/<vault.name>/`. The hook computes the effective path for
  // the active vault from its name. We thread BOTH the root and the vault
  // name into useBulkDownload so a prompt-for-destination flow still nests
  // the files under the vault name correctly.
  const { root: heliosRoot, path: vaultFolderPath, setRoot: setHeliosRoot } =
    useVaultFolder({ vaultName: vault?.name ?? null });
  const { mode: chosenDownloadMode, setMode: setDownloadMode } = useDownloadMode(vaultId);
  // An archived vault (a previous year's car) behaves as download-on-click
  // whatever this computer chose: nobody auto-syncs old cars.
  const vaultArchived = vault?.archived === true;
  const downloadMode = vaultArchived ? "manual" : chosenDownloadMode;
  const autoSyncEnabled = downloadMode === "auto";
  // What is not downloaded by itself, for everyone and on this computer.
  const { mine: leaveOutMine, setMine: setLeaveOutMine } = useMyLeaveOut(vaultId);
  const { team: leaveOutTeam } = useTeamLeaveOut(vault);
  const leaveOut = useMemo(() => leaveOutTest(leaveOutTeam, leaveOutMine, folders ?? []), [leaveOutTeam, leaveOutMine, folders]);
  // useAutoSync (run by the caller) → setSyncBusy → useLocalFolderScan paused.
  // While a sync pass is writing files we suppress automatic rescans so the
  // file table doesn't flicker between modified/synced as bytes land; the
  // explicit rescan from onComplete catches the final state.
  const [syncBusy, setSyncBusy] = useState(false);
  const {
    files: localFilesRaw,
    scanRoot,
    rootMissing,
    openInSw,
    loading: scanLoading,
    error: scanError,
    lastScan,
    refetch: rescan,
  } = useLocalFolderScan(vaultFolderPath, {
    intervalMs: live ? LOCAL_RESCAN_INTERVAL_MS : 0,
    rescanOnFocus: live,
    watchFs: true,
    paused: syncBusy,
  });
  // Only accept a scan snapshot that was produced from the ACTIVE vault's
  // root. The hook nulls its snapshot on a root change, but that lands one
  // commit later — and in that window vault A's disk listing pairs with vault
  // B's rows, fabricating "locally deleted" / "add to vault" verdicts (and,
  // worse, letting a sync pass re-download the whole vault over itself). Null
  // is the safe "no data yet" state every consumer already handles.
  const localFiles = scanRoot === vaultFolderPath ? localFilesRaw : null;

  // The vault-wide catalog, provided ONCE (vault-files-context).
  // It drives the auto-sync pass (so it covers folders the user hasn't opened
  // yet), unmatched-local detection, AND the file table — the per-folder query
  // that used to run alongside it is gone; a folder view is a filter over this
  // list, refreshed folder-at-a-time after a mutation.
  const {
    data: allFiles,
    loading: allFilesLoading,
    error: allFilesError,
    refetch: refetchAllFiles,
    patch: patchAllFiles,
    refreshFolder,
    refreshIds,
  } = useVaultFiles();

  // Soft-deleted files (the recycle bin). Threaded into the realtime/poll
  // refetch below so a delete by another member lands here promptly, and fed to
  // the reaper that removes their local working copies on this machine.
  const { data: deletedFiles, loading: deletedFilesLoading, error: deletedFilesError, refetch: refetchDeleted, patch: patchDeleted } = useDeletedFiles(vaultId ?? undefined);
  // Soft-deleted folders — fed to the reaper so it can clean up their local
  // directories, and also re-fetched wherever refetchDeleted is called so
  // folder deletions propagate to this machine promptly.
  const { data: deletedFolders, error: deletedFoldersError, refetch: refetchDeletedFolders } = useDeletedFolders(vaultId ?? undefined);
  // Propagate deletes to disk: remove the local copy of any soft-deleted file
  // and attempt to remove the local directory of any soft-deleted folder
  // (non-recursive — a dir still containing untracked files fails safely).
  // Only in auto-sync mode — in manual mode the user owns their local files and
  // we never delete them out from under them.
  useDeletedFileReaper({
    enabled: autoSyncEnabled,
    deletedFiles,
    localFiles,
    folders: folders ?? [],
    deletedFolders,
    vaultRoot: vaultFolderPath,
    vaultId: vaultId ?? null,
    // Enables the ledgered-clean-orphan pass: stranded old-path copies left
    // behind by remote moves are removed instead of surfacing forever as
    // phantom "not in vault" files.
    liveFiles: allFiles,
    onReaped: rescan,
    disk,
  });
  // Materialize the vault folder scaffolding locally in BOTH download modes —
  // empty folders included — so the local tree always mirrors the vault
  // (spec 2a). Auto mode also runs this per sync pass; this effect covers
  // manual mode and the time before the first pass.
  useEffect(() => {
    if (treeAt !== undefined && treeAt !== vaultFolderPath) return;
    if (!vaultFolderPath || !folders || folders.length === 0) return;
    // Vault-switch race guard: vaultFolderPath updates the instant the active
    // vault changes (it's derived from the vault name), but `folders` keeps
    // the PREVIOUS vault's rows until its refetch lands — materializing in
    // that window builds vault A's tree inside vault B's local dir. Only
    // proceed once every folder row actually belongs to the active vault.
    if (!vaultId || folders.some((f) => f.vault_id !== vaultId)) return;
    void ensureLocalFolderTree(folders, vaultFolderPath);
  }, [folders, vaultFolderPath, vaultId, treeAt]);
  // Auto sync keeps the read-only marks; without it nothing did. A check-out that
  // went away on its own (an admin, another computer, a crash) is put right here.
  useReadonlyGuard({
    enabled: live && !autoSyncEnabled && !locksError && !rootMissing,
    files: allFiles ?? null,
    localFiles,
    locks,
    currentUserId: user?.id ?? null,
    folders: folders ?? null,
    vaultId,
  });
  // Lock-holder names: map each user id → display name (fall back to email) so
  // lists can say who has a file instead of the generic label.
  // Resolve via the VAULT-SCOPED list (pdm_list_vault_roles): the global RPC
  // (pdm_admin_list_users) is gated to GLOBAL admins only, so a per-vault admin
  // got an empty map and saw the generic "someone else" label for their own teammates. Both
  // raise for non-members; we ignore the error and fall back to the generic
  // label, so a viewer still sees the screen.
  const { data: vaultUsers } = useVaultUsers(vaultId, { enabled: perms.isVaultAdmin });
  // Org directory names as the fallback base so a non-admin member (for whom
  // the vault user RPC raises) still sees "Checked out by Jane".
  const peopleNames = usePeopleNames(vaultUsers);
  const holderEmailById = useMemo(() => {
    const m = new Map<UserId, string>(peopleNames);
    for (const u of vaultUsers ?? []) {
      const label = u.display_name?.trim() || u.email;
      if (label) m.set(u.user_id, label);
    }
    return m;
  }, [vaultUsers, peopleNames]);
  // Memoized: findUnmatchedLocal allocates a fresh array each call, so without
  // this every render handed a new identity to <UnmatchedFilesBanner>.
  // Consistency-gated (same discipline as useAutoSync / the reaper / the
  // folder-tree materializer): rows from another vault, or file rows whose
  // folder hasn't been fetched yet, make the comparison set wrong — local
  // files then read as phantom "add" candidates, and auto-add below would act
  // on them for real (cross-vault draft adds during a vault switch). An
  // inconsistent pass yields [] and the refetch self-heals.
  // ANSYS solver output is split off here so neither auto-add nor the manual
  // banner ever offers it; the notice below tells the user to zip it instead.
  const { allowed: unmatched, blocked: blockedSolverOutput } = useMemo(
    () =>
      partitionSolverOutput(
        allFiles && localFiles && folders && vaultSnapshotConsistent(vaultId, allFiles, folders)
          ? findUnmatchedLocal(allFiles, localFiles, folders)
          : [],
      ),
    [allFiles, localFiles, folders, vaultId],
  );

  /** Files landed, folders may have been created, locks taken. */
  const refetchAfterAdd = useCallback(() => {
    refetchAllFiles();
    refetchFolders();
    refetchLocks();
    rescan();
  }, [refetchAllFiles, refetchFolders, refetchLocks, rescan]);

  const autoAddable = useMemo(() => {
    if (!skipDeleted) return unmatched;
    if (!deletedFiles || !deletedFolders || !folders) return NOTHING;
    const gone = deletedByPath(deletedFiles, [...folders, ...deletedFolders]);
    return unmatched.filter((l) => !gone.has(normalizePathForCompare(l.relativePath)));
  }, [skipDeleted, unmatched, deletedFiles, deletedFolders, folders]);

  // SW-PDM-style auto-vaulting of new local files (auto mode only): each
  // becomes a private draft checked out to this user; others see it only
  // after the first check-in.
  const autoAdd = useAutoAddDrafts({
    vaultId: vaultId ?? undefined,
    // Gated on canEdit: a read-only user's auto-adds would hammer
    // pdm_add_and_lock with guaranteed RLS denials on every scan pass.
    enabled: autoSyncEnabled && perms.canEdit,
    // The folder the list came from: changing it stops a running pass.
    root: vaultFolderPath,
    unmatched: autoAddable,
    folders,
    onAdded: refetchAfterAdd,
  });

  // Latest version per file, read from the `latest` row EMBEDDED by the catalog
  // query — no separate per-vault version fetch. The folder view is a subset of
  // this list, so one pass covers both the visible rows and the folders the
  // user hasn't opened yet (auto-sync / bulk download).
  const versionsByFileId = useMemo(() => {
    const m = new Map<FileId, Version[]>();
    for (const f of allFiles ?? []) {
      if (f.latest) m.set(f.id, [{ ...f.latest, properties: null }]);
    }
    return m;
  }, [allFiles]);

  // Realtime: when anyone checks in / locks / unlocks / adds a file in this
  // vault, update the affected slice. With VAULT_INCREMENTAL_APPLY we patch the
  // changed row straight from the payload (instant, no round trip); otherwise —
  // or for any payload we can't apply safely (the patch updater returns REFETCH
  // and the hook refetches that list) — we fall back to a full refetch. The
  // auto-sync hook picks up the new version state and downloads the bytes.
  const onVersion = useCallback((payload?: unknown) => {
    if (!VAULT_INCREMENTAL_APPLY || !payload) { refetchAllFiles(); return; }
    const ev = payload as RowEvent<Version>;
    // One patch, one list: the folder view is derived from the catalog, so the
    // second patch the old code needed (the per-folder list) is gone.
    patchAllFiles((rows) => applyVersionEvent(rows, ev));
  }, [refetchAllFiles, patchAllFiles]);
  const onLock = useCallback(() => { refetchLocks(); }, [refetchLocks]);
  // Files whose row came in pointing at a version the catalog has no embed for.
  const allFilesRef = useRef(allFiles);
  allFilesRef.current = allFiles;
  const fillRef = useRef<{ ids: Set<FileId>; timer: ReturnType<typeof setTimeout> | null }>({ ids: new Set(), timer: null });
  useEffect(() => () => {
    if (fillRef.current.timer) clearTimeout(fillRef.current.timer);
    fillRef.current = { ids: new Set(), timer: null };
  }, [vaultId]);
  const fillLatest = useCallback((id: FileId) => {
    const fill = fillRef.current;
    fill.ids.add(id);
    if (fill.timer) return;
    fill.timer = setTimeout(() => {
      fill.timer = null;
      // The version event may have filled it in meanwhile.
      const ids = [...fill.ids].filter((x) => lacksLatest(allFilesRef.current ?? [], x));
      fill.ids.clear();
      if (ids.length > 0) refreshIds(ids);
    }, LATEST_FILL_MS);
  }, [refreshIds]);
  const onFile = useCallback((payload?: unknown) => {
    if (!VAULT_INCREMENTAL_APPLY || !payload || !vaultId) {
      refetchAllFiles(); refetchDeleted(); refetchDeletedFolders(); return;
    }
    const ev = payload as RowEvent<VaultFile>;
    // Each list's `belongs` predicate mirrors its query WHERE clause; a single
    // soft-delete UPDATE thus drops the row from `allFiles` AND adds it to
    // `deletedFiles` (and vice-versa on restore). The folder view follows for
    // free because it filters the same list.
    let bare = false;
    patchAllFiles((rows) => {
      const next = applyFileEvent(rows, ev, { vaultId, belongs: (f) => f.deleted_at == null });
      bare = next !== REFETCH && lacksLatest(next, ev.new?.id);
      return next;
    });
    if (bare && ev.new) fillLatest(ev.new.id);
    patchDeleted((rows) => applyFileEvent(rows, ev, { vaultId, belongs: (f) => f.deleted_at != null }));
    // A folder-cascade delete soft-deletes child files (fires file events,
    // handled above) but the deleted FOLDERS list is refreshed by onFolder.
  }, [vaultId, refetchAllFiles, refetchDeleted, refetchDeletedFolders, patchAllFiles, patchDeleted, fillLatest]);
  // Folder create/rename/move/delete by anyone. The folder set is small, so a
  // refetch feels instant — no incremental apply needed. Without this, folder
  // changes weren't realtime at all (folders weren't subscribed), and a rename
  // never propagated (the cursor count can't see it) until reload.
  const onFolder = useCallback(() => { refetchFolders(); refetchDeletedFolders(); }, [refetchFolders, refetchDeletedFolders]);
  useVaultRealtime(vaultId ?? undefined, { onVersion, onLock, onFile, onFolder });

  // A version count that moved: which files, if any, the catalog is behind on.
  const { run: readCheckIns, covered: checkInsCovered } = useCheckInDelta({ client: supabase, vaultId, files: allFiles, refetchAll: refetchAllFiles, refreshIds });

  // Full reconcile of the vault metadata — the heavy path that re-pulls the
  // file catalog, locks and recycle-bin lists. The safety net of last resort:
  // used when the probe itself failed, so we can't know what moved.
  const reconcileAll = useCallback(() => {
    refetchAllFiles();
    refetchFolders();
    refetchLocks();
    refetchDeleted();
    refetchDeletedFolders();
  }, [refetchAllFiles, refetchFolders, refetchLocks, refetchDeleted, refetchDeletedFolders]);

  // Targeted reconcile: the cursor tells us WHICH of the four signals moved, so
  // refresh only the list behind it. Before this, any single change re-pulled
  // all six lists — the catalog page alone was 30% of prod database time.
  const [probeFailed, setProbeFailed] = useState(false);
  const reconcile = useCallback(
    (prev: VaultCursor | null, next: VaultCursor | null) => {
      setProbeFailed(next === null);
      if (!prev || !next) { reconcileAll(); checkInsCovered(); return; } // probe failed: reconcile everything
      // The full pull brings every version with it, so the count needs no second look.
      if (prev.liveFiles !== next.liveFiles) { refetchAllFiles(); refetchDeleted(); checkInsCovered(); }
      else if (prev.versions !== next.versions) { void readCheckIns(next.versions - prev.versions); }
      if (prev.liveFolders !== next.liveFolders) { refetchFolders(); refetchDeletedFolders(); }
      if (prev.activeLocks !== next.activeLocks) { refetchLocks(); }
    },
    [reconcileAll, refetchAllFiles, refetchDeleted, readCheckIns, checkInsCovered, refetchFolders, refetchDeletedFolders, refetchLocks],
  );
  // Periodic safety net behind realtime, but WITHOUT a per-cycle full re-pull.
  // If realtime's channel drops, the app was backgrounded, or an event is
  // missed, the old code re-fetched the entire catalog (~MBs) every 15s to find
  // out — usually that nothing had changed. useVaultCursor instead probes a
  // cheap count signature each cycle and only runs `reconcile` when something
  // actually changed, so an idle vault costs a few empty head requests instead
  // of megabytes. Realtime still delivers the live, instant updates.
  // `enabled: live` stops the probe entirely while another module is on screen.
  // The hook remembers the last cursor it saw per vault, so the first probe
  // after the user comes back compares against what was true when they left and
  // reconciles anything that moved in between.
  useVaultCursor(vaultId ?? undefined, {
    intervalMs: VAULT_POLL_MS,
    onChange: reconcile,
    enabled: live,
  });

  return {
    user,
    vault, vaultId, vaults, vaultsLoading, vaultsError, setActiveVaultId, refetchVaults,
    perms,
    folders, foldersLoading, foldersError, refetchFolders,
    locks, locksLoading, locksError, refetchLocks, locksAsOf,
    heliosRoot, vaultFolderPath, setHeliosRoot,
    chosenDownloadMode, downloadMode, setDownloadMode, vaultArchived, autoSyncEnabled,
    leaveOut, leaveOutMine, setLeaveOutMine, leaveOutTeam,
    syncBusy, setSyncBusy,
    localFiles, rootMissing, openInSw, scanLoading, scanError, lastScan, rescan,
    allFiles, allFilesLoading, allFilesError, refetchAllFiles, patchAllFiles, refreshFolder, refreshIds,
    deletedFiles, deletedFilesLoading, deletedFilesError, refetchDeleted,
    deletedFolders, deletedFoldersError, refetchDeletedFolders,
    vaultUsers, peopleNames, holderEmailById,
    unmatched, blockedSolverOutput, autoAdd, refetchAfterAdd,
    versionsByFileId,
    reconcileAll, probeFailed,
  };
}

export type VaultSession = ReturnType<typeof useVaultSession>;
