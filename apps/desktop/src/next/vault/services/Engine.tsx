/**
 * The one Vault session of the window. Draws nothing: it fetches, watches and
 * publishes to `vaultStore`. Loaded lazily by the provider.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useSupabaseClient, useUser } from "@helios/auth";
import { VaultFilesProvider } from "../../../modules/vault/data/vault-files-context";
import { useVaultAccess, type VaultAccess } from "../../../modules/vault/data/useVaultAccess";
import { useActiveVault } from "../../../modules/vault/data/useActiveVault";
import { IDLE_AUTO_ADD } from "../../../modules/vault/data/useAutoAddDrafts";
import { useVaultRealtimeFeed } from "../../../modules/vault/data/useVaultRealtime";
import { useVaultSession } from "../../../modules/vault/data/useVaultSession";
import { useAutoSync } from "../../../modules/vault/data/useAutoSync";
import { useDownloadMode } from "../../../modules/vault/data/useDownloadMode";
import { useVaultFolder } from "../../../modules/vault/data/useVaultFolder";
import { localVersionKey, useLocalVersionAnswers } from "../../../modules/vault/data/useLocalVersionNums";
import { useWatchedFiles } from "../../../modules/vault/data/useWatchedFiles";
import { loadLedger, ledgerRecord, flushAllLedgers, subscribeLedger, type LedgerEntry } from "../../../modules/vault/data/sync-ledger";
import * as diskGuard from "../../../modules/vault/data/disk-guard";
import { resetLockOverlay } from "../../../modules/vault/data/lock-overlay";
import type { BatchCtx } from "../../../modules/vault/data/useVaultBatchOps";
import type { Lock } from "../../../modules/vault/data/types";
import { IS_WINDOWS } from "../../../lib/platform";
import type { ShellPlace } from "../../shell";
import { useDocumentVisible, useBusy } from "../../shell";
import { computeStates, ledgerHeals, versionPairs, type StateInput } from "../state";
import { addinConnected, asked, askedStore, settleAsked, useVerbs } from "./verbs";
import { useFreshScan } from "./freshScan";
import { useReadSwYears } from "../../../modules/vault/data/useSwYears";
import { jobs, useBusyNow } from "./jobs";
import { useRemotePreviews } from "../../../modules/vault/data/remotePreview";
import { useSwDocs } from "../../../modules/vault/data/useSwDocs";
import { useVaultNotices } from "./notices";
import { surfaceStore, syncStore, useStore, vaultStore, wantStore, type VaultServices } from "./store";
import { SyncPublisher } from "./SyncPublisher";
import { useVaultRoot } from "./vaultRoot";

export const isNetworkError = (m: string): boolean => /failed to fetch|networkerror|\bload failed|fetch failed|network request failed/i.test(m);

/** Places that show vault facts. */
const SURFACES: ReadonlySet<ShellPlace> = new Set<ShellPlace>(["vault", "today"]);

const NO_IDS: ReadonlySet<string> = new Set();
const EMPTY_FILES: VaultServices["fileById"] = new Map();

export function Engine({ visited, active }: { visited: ReadonlySet<ShellPlace>; active: ShellPlace }) {
  const [attempt, setAttempt] = useState(0);
  return <Gate key={attempt} visited={visited} active={active} retry={() => setAttempt((n) => n + 1)} />;
}

function Gate({ visited, active, retry }: { visited: ReadonlySet<ShellPlace>; active: ShellPlace; retry: () => void }) {
  const access = useVaultAccess();
  const { activeVaultId, activeVault, vaults, loading, error, refetch, setActiveVaultId } = useActiveVault();
  const { root, setRoot } = useVaultFolder({ vaultName: activeVault?.name ?? null });
  const { mode } = useDownloadMode(activeVaultId);
  const wanted = useStore(wantStore);
  const user = useUser();
  const remoteClient = useSupabaseClient();

  // The probe runs again when the session object changes; what was true stays true meanwhile.
  const known = useRef<VaultAccess | null>(null);
  const knownFor = useRef<string | null>(null);
  if (knownFor.current !== (user?.id ?? null)) { knownFor.current = user?.id ?? null; known.current = null; }
  // A probe that could not be asked takes nothing away from a member.
  if (access.status !== "loading" && !(access.status === "error" && known.current?.status === "member")) known.current = access;
  const acc = known.current ?? access;

  useEffect(() => () => {
    resetLockOverlay();
    void flushAllLedgers();
    jobs.reset();
    // Signed out, or the whole engine starts again: sync waits for a list that begins after this.
    asked.clear();
    vaultStore.set(null);
    syncStore.set(null);
  }, []);

  useRemotePreviews(remoteClient, !!user);
  const opened = wanted || [...SURFACES].some((p) => visited.has(p));
  const syncs = mode === "auto" && root !== null && activeVault?.archived !== true;
  const heavy = acc.status === "member" && (opened || syncs) && activeVaultId !== null;

  // Before the heavy half is up (or when it never will be) the views still need
  // to know why: no access, no vaults, could not ask.
  const light = useMemo<VaultServices | null>(() => {
    if (heavy || !user) return null;
    const refuse = async () => ({ ok: false, text: "The vault is not open." });
    return {
      me: user.id, access: acc, retryAccess: retry,
      vault: activeVault, vaultId: activeVaultId, vaults, vaultsState: vaults.length ? "ready" : error ? "error" : loading ? "loading" : "none", vaultsError: error?.message ?? null, refetchVaults: refetch,
      setVault: (id) => (setActiveVaultId(id), null),
      perms: { isAdmin: false, canEdit: false, isVaultAdmin: false, ready: false },
      root, vaultPath: null, setRoot, mode: "manual", chosenMode: mode, setMode: () => {}, archived: activeVault?.archived === true,
      files: null, filesError: null, fileById: EMPTY_FILES, versionsByFileId: new Map(), folders: null, foldersError: null, folderById: new Map(), loadedAt: null,
      locks: null, lockByFile: null, locksError: null, locksAsOf: 0, asked: NO_IDS, deletedFiles: null, deletedFolders: null, deletedError: null,
      localFiles: null, rootMissing: false, openInSw: new Set(), scanError: null, cadRunning: false, swDocs: [],
      states: new Map(), nameOf: () => "Unknown member", names: new Map(), unmatched: [], blockedSolverOutput: [], autoAdd: IDLE_AUTO_ADD, lookups: { failed: 0, waiting: 0 },
      watched: { watched: new Set(), isWatched: () => false, watch: () => {}, unwatch: () => {}, toggle: () => {} },
      offlineSince: null, refresh: refetch, rescan: () => {}, freshScan: async () => false,
      verbs: new Proxy({}, { get: (_t, k) => (k === "busy" ? () => false : k === "stop" ? () => {} : refuse) }) as VaultServices["verbs"],
    };
  }, [heavy, user, acc, retry, activeVault, activeVaultId, vaults, error, loading, refetch, setActiveVaultId, root, setRoot, mode]);
  useLayoutEffect(() => {
    if (light) vaultStore.set(light);
  }, [light]);

  if (!heavy) return null;
  return (
    <Vault vaultId={activeVaultId}>
      <Core active={active} access={acc} retry={retry} />
    </Vault>
  );
}

function Vault({ vaultId, children }: { vaultId: string; children: React.ReactNode }) {
  useVaultRealtimeFeed(vaultId);
  return <VaultFilesProvider vaultId={vaultId}>{children}</VaultFilesProvider>;
}

/** The ledger as data: re-read shortly after it changes. */
function useLedger(vaultId: string | null): Record<string, LedgerEntry> | null {
  const [l, set] = useState<{ id: string; entries: Record<string, LedgerEntry> } | null>(null);
  useEffect(() => {
    if (!vaultId) return;
    let live = true;
    let t: ReturnType<typeof setTimeout> | null = null;
    const read = () => void loadLedger(vaultId).then((r) => live && set({ id: vaultId, entries: r.entries }), () => {});
    read();
    const un = subscribeLedger((id) => {
      if (id !== vaultId || t) return;
      t = setTimeout(() => {
        t = null;
        read();
      }, 250);
    });
    return () => {
      live = false;
      un();
      if (t) clearTimeout(t);
    };
  }, [vaultId]);
  return l && l.id === vaultId ? l.entries : null;
}

/** SolidWorks with the add-in, on Windows. Asked rarely: it only widens what counts as unsaved. */
function useCadRunning(live: boolean): boolean {
  const [on, set] = useState(false);
  useEffect(() => {
    if (!IS_WINDOWS || !live) return;
    let alive = true;
    const ask = () => void addinConnected().then((v) => alive && set(v));
    ask();
    const t = setInterval(ask, 15_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [live]);
  return on;
}

function useOnline(): boolean {
  const [on, set] = useState(() => navigator.onLine !== false);
  useEffect(() => {
    const up = () => set(true);
    const down = () => set(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);
  return on;
}

const ASKING_AGAIN = "Asking the vault again";

/** The last value that was not null, as long as the vault is the same one. */
function useKept<T>(now: T | null, vaultId: string | null | undefined): T | null {
  const ref = useRef<{ id: string | null | undefined; v: T | null }>({ id: vaultId, v: null });
  if (ref.current.id !== vaultId) ref.current = { id: vaultId, v: null };
  if (now !== null) ref.current.v = now;
  return now ?? ref.current.v;
}

function Core({ active, access, retry }: { active: ShellPlace; access: VaultAccess; retry: () => void }) {
  const visible = useDocumentVisible();
  const extra = useStore(surfaceStore);
  const live = visible && (SURFACES.has(active) || extra.size > 0);
  // The path the root was found at: no folder is made anywhere else (a drive may be gone).
  const [rootAt, setRootAt] = useState<string | null>(null);
  const s = useVaultSession({ live, canonicalLocks: true, treeAt: rootAt, skipDeleted: true, disk: diskGuard });
  const { vaultId, vault, locks, folders, allFiles, vaultFolderPath } = s;
  const me = s.user?.id ?? "";

  // A list that failed to come again keeps its last whole answer on screen, with
  // its time. `locksError` and the rest stay set meanwhile, so nothing acts on it.
  const shownLocks = useKept(locks, vaultId);
  const lockByFile = useMemo(() => {
    if (shownLocks === null) return null;
    const m = new Map<string, Lock>();
    for (const l of shownLocks) if (l.released_at === null) m.set(l.file_id, l);
    return m;
  }, [shownLocks]);

  const ledger = useLedger(vaultId);
  // A folder nothing was ever put in is made; until it is, the disk is being read.
  // Auto sync and the reaper keep the scan's own answer.
  const rootIs = useVaultRoot({ path: vaultFolderPath, root: s.heliosRoot, missing: s.rootMissing, files: s.localFiles?.length ?? null, ledger, lastScan: s.lastScan, rescan: s.rescan });
  // Found by a scan of this path, not only "not known to be missing".
  const rootOk = rootIs === "fine" && s.localFiles !== null && !s.rootMissing;
  useEffect(() => setRootAt(rootOk ? s.vaultFolderPath : null), [rootOk, s.vaultFolderPath]);
  const localFiles = rootIs === "wait" ? null : s.localFiles;
  const rootMissing = s.rootMissing && rootIs === "gone";
  const cadRunning = useCadRunning(live);
  // Not only once the slower check has seen SolidWorks: its first report would be missed.
  const swDocs = useSwDocs(live && IS_WINDOWS);
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => setKept(new Set()), [vaultId]);

  // Rows of another vault (one commit after a switch) are not this vault's.
  const freshFiles = useMemo(() => (allFiles && vaultId && allFiles.every((f) => f.vault_id === vaultId) ? allFiles : null), [allFiles, vaultId]);
  const freshFolders = useMemo(() => (folders && vaultId && folders.every((f) => f.vault_id === vaultId) ? folders : null), [folders, vaultId]);
  const files = useKept(freshFiles, vaultId);
  const folderList = useKept(freshFolders, vaultId);
  const versionsByFileId = useKept(freshFiles ? s.versionsByFileId : null, vaultId) ?? s.versionsByFileId;

  const pairs = useMemo(() => (files && folderList ? versionPairs(files, folderList, localFiles, ledger) : []), [files, folderList, localFiles, ledger]);
  const answers = useLocalVersionAnswers(pairs);

  const stateInput = useMemo<StateInput | null>(
    () => (files && folderList
      ? { files, folders: folderList, localFiles, vaultPath: vaultFolderPath, rootMissing, openInSw: s.openInSw, lockByFile, me, ledger, versionNums: answers.map, versionsAnswered: answers.answered, cadRunning, kept }
      : null),
    [files, folderList, localFiles, vaultFolderPath, rootMissing, s.openInSw, lockByFile, me, ledger, answers, cadRunning, kept],
  );
  const states = useMemo(() => (stateInput ? computeStates(stateInput) : new Map()), [stateInput]);

  // A stale ledger entry makes a correct check-in look stale. Correct it.
  useEffect(() => {
    if (!freshFiles || !freshFolders || !files || !folderList || !vaultId) return;
    for (const { rel, sha } of ledgerHeals(states, files, folderList, ledger)) void ledgerRecord(vaultId, rel, sha);
  }, [states, files, folderList, freshFiles, freshFolders, ledger, vaultId]);

  const fileById = useMemo(() => new Map((files ?? []).map((f) => [f.id, f])), [files]);
  const folderById = useMemo(() => new Map((folderList ?? []).map((f) => [f.id, f])), [folderList]);

  const names = s.holderEmailById;
  const nameOf = useCallback((id: string | null | undefined) => (id ? (names.get(id) ?? "Unknown member") : "Unknown member"), [names]);

  const askedMap = useStore(askedStore);
  const askedIds = useMemo<ReadonlySet<string>>(() => (askedMap.size ? new Set(askedMap.keys()) : NO_IDS), [askedMap]);
  const known = useCallback((id: string, sha: string) => answers.map.get(localVersionKey(id, sha)) ?? null, [answers.map]);
  const ctx = useMemo<BatchCtx>(() => ({
    files: freshFiles ?? [], localFiles, versionsByFileId: s.versionsByFileId, vaultRoot: vaultFolderPath, folders: freshFolders ?? [], vaultId, locks: locks ?? [], locksKnown: locks !== null, currentUserId: me || null, holderLabelById: names, openInSw: s.openInSw as Set<string>,
    disk: diskGuard, asked: askedIds, known,
  }), [known, askedIds, freshFiles, localFiles, s.versionsByFileId, vaultFolderPath, freshFolders, vaultId, locks, me, names, s.openInSw]);

  const onKept = useCallback((id: string) => setKept((k) => new Set([...k, id])), []);
  const verbs = useVerbs({ ctx, refetchLocks: s.refetchLocks, refreshIds: s.refreshIds, refetchFolders: s.refetchFolders, refetchAfterAdd: s.refetchAfterAdd, refetchDeleted: s.refetchDeleted, onKept });

  const rescanId = s.rescan;
  const rescan = useCallback(() => void rescanId(), [rescanId]);
  const freshScan = useFreshScan(s.lastScan, rescanId, vaultFolderPath);
  useReadSwYears(localFiles);

  /* ---------- offline, and coming back ---------- */
  // Between a failure and the next answer the error is cleared while it asks again.
  const again = (now: unknown, kept: unknown, e: Error | null): string | null => e?.message ?? (now === null && kept !== null ? ASKING_AGAIN : null);
  const filesError = again(freshFiles, files, s.allFilesError);
  const foldersError = again(freshFolders, folderList, s.foldersError);
  const locksError = again(locks, shownLocks, s.locksError);
  const online = useOnline();
  const failing = !!(s.allFilesError || s.locksError || s.foldersError);
  // A server that answers with an error is not offline, and is not called that.
  const unreachable = [s.allFilesError, s.locksError, s.foldersError].some((e) => e && isNetworkError(e.message));
  const down = !online || unreachable;
  const [offlineSince, setOfflineSince] = useState<Date | null>(null);
  const asking = [filesError, foldersError, locksError].includes(ASKING_AGAIN);
  useEffect(() => setOfflineSince((d) => (down ? (d ?? new Date()) : asking ? d : null)), [down, asking]);
  // The probe only fires when something changed, so a list that failed while the
  // network was down would stay failed. Ask again until it answers.
  const reconcileAll = s.reconcileAll;
  useEffect(() => {
    // The Deleted lists too: without them nothing is added by itself.
    if (!(failing || s.deletedFilesError || s.deletedFoldersError) || !visible) return;
    if (online) {
      const t = setInterval(reconcileAll, 15_000);
      window.addEventListener("online", reconcileAll);
      return () => {
        clearInterval(t);
        window.removeEventListener("online", reconcileAll);
      };
    }
  }, [failing, s.deletedFilesError, s.deletedFoldersError, visible, online, reconcileAll]);
  const refetchVaults = s.refetchVaults;
  const lookAgain = answers.again;
  const refresh = useCallback(() => {
    reconcileAll();
    refetchVaults();
    lookAgain();
    rescan();
  }, [reconcileAll, refetchVaults, rescan, lookAgain]);

  const [loadedAt, setLoadedAt] = useState<Date | null>(null);
  useEffect(() => {
    if (freshFiles && !failing) setLoadedAt(new Date());
  }, [freshFiles, locks, failing]);

  const watched = useWatchedFiles(vaultId ?? undefined);

  const busy = useBusyNow();
  useBusy("vault", busy ? "The vault is sending or getting files" : null);
  const setActiveVaultId = s.setActiveVaultId;
  const setVault = useCallback((id: string) => {
    if (id === vaultId) return null;
    if (verbs.busy()) return "Something is still being sent. Wait for it, or stop it.";
    setActiveVaultId(id);
    return null;
  }, [vaultId, verbs, setActiveVaultId]);

  /* ---------- background sync ---------- */
  // A check-out that was asked for but is not in the list yet is already hands off.
  const syncLocks = useMemo(() => {
    if (locks === null || askedIds.size === 0) return locks;
    const now = new Date().toISOString();
    return [...locks, ...[...askedIds].filter((id) => !lockByFile?.has(id)).map((id): Lock => ({ id: `asked:${id}`, file_id: id, user_id: me, acquired_at: now, released_at: null, force_released_by: null }))];
  }, [locks, lockByFile, askedIds, me]);

  const services = useMemo<VaultServices>(() => ({
    me, access, retryAccess: retry,
    vault, vaultId, vaults: s.vaults, vaultsState: s.vaults.length ? "ready" : s.vaultsError ? "error" : s.vaultsLoading ? "loading" : "none", vaultsError: s.vaultsError?.message ?? null, refetchVaults, setVault,
    perms: s.perms,
    root: s.heliosRoot, vaultPath: vaultFolderPath, setRoot: s.setHeliosRoot, mode: s.downloadMode, chosenMode: s.chosenDownloadMode, setMode: s.setDownloadMode, archived: s.vaultArchived,
    leaveOut: { test: s.leaveOut, mine: s.leaveOutMine, team: s.leaveOutTeam, setMine: s.setLeaveOutMine },
    files, filesError, fileById, versionsByFileId, folders: folderList, foldersError, folderById, loadedAt,
    locks: shownLocks, lockByFile, locksError, locksAsOf: s.locksAsOf, asked: askedIds,
    deletedFiles: s.deletedFiles, deletedFolders: s.deletedFolders, deletedError: (s.deletedFilesError ?? s.deletedFoldersError)?.message ?? null,
    localFiles, rootMissing, openInSw: s.openInSw, scanError: s.scanError?.message ?? null, cadRunning, swDocs,
    states, nameOf, names,
    unmatched: s.unmatched, blockedSolverOutput: s.blockedSolverOutput, autoAdd: s.autoAdd, lookups: { failed: answers.failed, waiting: answers.waiting },
    watched, offlineSince,
    refresh, rescan, freshScan,
    verbs,
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [
    me, access, retry, vault, vaultId, s.vaults, s.vaultsError, s.vaultsLoading, refetchVaults, setVault, s.perms.canEdit, s.perms.isAdmin, s.perms.isVaultAdmin, s.perms.ready,
    s.heliosRoot, vaultFolderPath, s.setHeliosRoot, s.downloadMode, s.chosenDownloadMode, s.setDownloadMode, s.vaultArchived, s.leaveOut, s.leaveOutMine, s.leaveOutTeam, s.setLeaveOutMine,
    files, filesError, fileById, versionsByFileId, folderList, foldersError, folderById, loadedAt, shownLocks, lockByFile, locksError, s.locksAsOf, askedIds,
    s.deletedFiles, s.deletedFolders, s.deletedFilesError, s.deletedFoldersError, localFiles, rootMissing, s.openInSw, s.scanError, cadRunning, swDocs,
    states, nameOf, names, s.unmatched, s.blockedSolverOutput, s.autoAdd, answers.failed, answers.waiting, watched, offlineSince, refresh, rescan, freshScan, verbs,
  ]);
  useLayoutEffect(() => {
    vaultStore.set(services);
    settleAsked(services);
  }, [services, askedMap]);

  useVaultNotices(services, vaultId);

  const canSync = s.autoSyncEnabled && !!vaultFolderPath;
  return (
    <>
      {canSync && (
        <Sync
          key={vaultId}
          session={s}
          locks={syncLocks}
          known={known}
          // A lock list that has not answered is unknown, not empty: syncing then
          // sets my checked out copies read only.
          enabled={locks !== null && !s.locksError && rootOk}
        />
      )}
      <SyncPublisher />
    </>
  );
}

/** On its own so one status change per file does not recompute the states. */
function Sync({ session: s, locks, known, enabled }: { session: ReturnType<typeof useVaultSession>; locks: Lock[] | null; known: (id: string, sha: string) => number | null; enabled: boolean }) {
  const { setSyncBusy, rescan } = s;
  const sync = useAutoSync({
    enabled,
    files: s.allFiles,
    localFiles: s.localFiles,
    versionsByFileId: s.versionsByFileId,
    locks,
    currentUserId: s.user?.id ?? null,
    vaultRoot: s.vaultFolderPath,
    folders: s.folders ?? [],
    vaultId: s.vaultId,
    rootMissing: s.rootMissing,
    // A checked out copy that is gone from this disk asks first (A1).
    propagateDeletes: false,
    leaveOut: s.leaveOut,
    disk: diskGuard,
    known,
    openInSw: s.openInSw,
    onComplete: rescan,
  });
  const { busy } = sync;
  useEffect(() => {
    setSyncBusy(busy);
    return () => setSyncBusy(false);
  }, [busy, setSyncBusy]);
  useEffect(() => {
    const { resume, ...status } = sync;
    syncStore.set({ enabled, status, resume });
  }, [sync, enabled]);
  useEffect(() => () => syncStore.set(null), []);
  return null;
}
