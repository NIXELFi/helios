import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Folder, VaultFile, Version, Lock } from "./types";
import type { LocalFile } from "./useLocalFolderScan";
import { matchLocal, shouldHoldBack, vaultRelativePath, normalizePathForCompare } from "./local-match";
import { localDestPath, resolvableFolderIds } from "./folder-paths";
import { useDownloadVersion } from "./useDownloadVersion";
import { flipSwReadonly, setReadonly } from "./fs-readonly";
import { ensureLocalFolderTree } from "./ensureLocalFolderTree";
import {
  classifyMissing,
  emptyLedger,
  flushLedger,
  ledgerMarkAway,
  ledgerRecord,
  ledgerTombstone,
  loadLedger,
} from "./sync-ledger";
import {
  notifyLocalDeleteBlocked,
  notifyLocalDeletesPropagated,
} from "./local-delete-events";
import { useSupabaseClient } from "@helios/auth";
import { exists } from "@tauri-apps/plugin-fs";
import { isAnsysSolverOutput } from "./ansys-solver-output";
import type { LeaveOutTest } from "./leave-out";
import { continueSyncingToday, isOverBudget, isRepeatBlocked, loadGuard, recordSuccessfulFetch, REPEAT_LIMIT } from "./auto-sync-guard";
import { toast } from "./toast";

export interface SyncFile { id: string; name: string }

export interface AutoSyncStatus {
  /** True while the sync pass is running. */
  busy: boolean;
  /** Number of files downloaded in the last completed pass. */
  lastDownloaded: number;
  /** Number of files skipped in the last pass (synced, locked-by-me, no version). */
  lastSkipped: number;
  /** Number of failed downloads in the last pass. */
  lastFailed: number;
  /** Files held back on the first (migration) pass because they had local
   *  changes and weren't checked out — left untouched so unsaved work isn't
   *  clobbered. Surfaced so the user can check them in or discard. */
  lastHeldBack: number;
  /** Which ones those were. */
  heldBack: readonly SyncFile[];
  /** The ones that did not arrive, the ones still backing off included. */
  failedFiles: readonly SyncFile[];
  /** ISO timestamp of the last completed pass. */
  lastRunAt: string | null;
  /** Circuit breaker (auto-sync-guard.ts): today's downloads passed the
   *  budget, so this pass downloaded nothing until the user continues. */
  pausedOverBudget: boolean;
  /** Circuit breaker: files not fetched again because they were already
   *  fetched REPEAT_LIMIT times today on this computer. */
  repeatBlocked: string[];
  /** Total number of files queued for download in the current pass. */
  totalTasks: number;
  /** Number of those files finished (success or fail) so far. */
  completedTasks: number;
  /** Total bytes (uncompressed source size) we plan to fetch this pass. */
  totalBytes: number;
  /** Bytes (uncompressed source size) completed so far. */
  completedBytes: number;
  /** Basenames of files currently in flight. */
  activeFiles: string[];
  /** Epoch ms when the current pass started; null when idle. */
  startedAt: number | null;
}

/** Back-off for a file whose download failed: 30 s after the first failure,
 *  doubling per consecutive failure up to 30 min. Every pass (and passes start
 *  on any vault change) used to retry a failing file at once, re-transferring
 *  the whole thing; one that can never succeed (a full disk, a file held open,
 *  a bad object) was fetched over and over all day. */
const FAILED_RETRY_MS = 30_000;
const FAILED_RETRY_MAX_MS = 30 * 60_000;

export function failedRetryDelayMs(consecutiveFailures: number): number {
  const n = Math.max(1, consecutiveFailures);
  return Math.min(FAILED_RETRY_MAX_MS, FAILED_RETRY_MS * 2 ** Math.min(n - 1, 16));
}

/** Per-file failure memory, keyed by `sha|dest` so a NEW version (or a moved
 *  file) is tried straight away. */
export type FailedDownloads = Map<string, { failures: number; nextAttemptAt: number }>;

export function failedDownloadKey(sha: string, dest: string): string {
  return `${sha.toLowerCase()}|${dest}`;
}

export function recordDownloadOutcome(map: FailedDownloads, key: string, ok: boolean, now: number): void {
  if (ok) { map.delete(key); return; }
  const failures = (map.get(key)?.failures ?? 0) + 1;
  map.set(key, { failures, nextAttemptAt: now + failedRetryDelayMs(failures) });
}

/** ms until the earliest backed-off file may be retried, or null if none. */
export function nextRetryInMs(map: FailedDownloads, now: number): number | null {
  let earliest: number | null = null;
  for (const { nextAttemptAt } of map.values()) {
    if (earliest === null || nextAttemptAt < earliest) earliest = nextAttemptAt;
  }
  return earliest === null ? null : Math.max(0, earliest - now);
}

/** The vault folder the last pass on this computer ran against, per vault. */
const SYNC_ROOT_PREFIX = "helios.vault.autoSyncRoot.";
function lastSyncRoot(vaultId: string): string | null {
  try { return localStorage.getItem(SYNC_ROOT_PREFIX + vaultId); } catch { return null; }
}
function rememberSyncRoot(vaultId: string, root: string): void {
  try { localStorage.setItem(SYNC_ROOT_PREFIX + vaultId, root); } catch { /* best-effort */ }
}

/** Trailing quiet window before an auto-sync pass starts (see the trigger
 *  effect): one add / check-in's burst of realtime events runs ONE pass. */
export const AUTO_SYNC_QUIET_MS = 750;

/**
 * Background syncer for the Vault. Whenever vault rows or local-scan results
 * change, a pass runs that downloads every file the user hasn't locked and
 * doesn't already have at the latest version. Locked-by-me files are skipped
 * — overwriting them would clobber the user's in-progress edits. Each pass also
 * materializes the full vault folder scaffolding locally (empty folders
 * included) via ensureLocalFolderTree so the local tree mirrors the vault.
 *
 * Local-deletion detection (spec 2c) is the THIRD bucket each pass partitions
 * into, alongside "download" and "skip". For a file that's live in the vault
 * but missing from the local scan, the per-vault sync ledger tells us whether
 * THIS machine ever materialized it:
 *   - locked-by-me + in-ledger + gone from disk → the user deleted their
 *     checked-out copy ⇒ propagate as a soft-delete (pdm_delete_file) and drop
 *     the ledger entry. Surfaced via notifyLocalDeletesPropagated. A direct
 *     on-disk existence probe runs right before the delete RPC so a file that
 *     is merely unreadable this pass (e.g. open/locked by SolidWorks) is never
 *     mistaken for a deletion.
 *   - NOT locked + in-ledger + gone from disk → the user deleted a copy they
 *     weren't checked out for ⇒ re-download it (restoring it) AND warn once via
 *     notifyLocalDeleteBlocked. The re-download's own ledgerRecord (below)
 *     refreshes the stamp, so the NEXT pass classifies it "present" — one
 *     warning per deletion, not one per sync pass.
 *   - in-vault + NOT in ledger + gone → never downloaded here ⇒ a normal
 *     download (vault-only), untouched by deletion logic.
 * The ledger is also RECORDED into on every successful download below so these
 * classifications stay accurate. All of this is gated on a non-null vaultId; an
 * empty/missing ledger degrades to "we've downloaded nothing", which can only
 * cause redundant re-downloads, never a false vault delete.
 *
 * Re-entrancy: each pass captures a "generation" id when it starts. New passes
 * can't begin while a generation is active, and any state writes from an in-
 * flight pass are gated behind a check that its captured generation still
 * matches `activeGenRef.current` — so if the trigger effect re-fires due to a
 * dep change while a run is mid-flight, the in-flight run can be effectively
 * cancelled (its remaining writes become no-ops) without aborting the actual
 * download fetch, and a fresh run is free to start. This prevents the stale-
 * closure race where an old run, holding a snapshot of versionsByFileId from
 * before the change, would otherwise commit results computed from stale data.
 */
export function useAutoSync(input: {
  enabled: boolean;
  files: VaultFile[] | null | undefined;
  localFiles: LocalFile[] | null;
  versionsByFileId: Map<string, Version[]>;
  locks: Lock[] | null | undefined;
  currentUserId: string | null | undefined;
  vaultRoot: string | null;
  folders: Folder[];
  /** Active vault id. Required for ledger recording + local-deletion detection;
   *  null disables both (the pass still downloads + reconciles as before). */
  vaultId: string | null;
  /** True when the scan found the vault root itself missing/unreachable (see
   *  useLocalFolderScan). Deletion inference is suppressed for the pass: a
   *  scan of a root that isn't there proves nothing about what the user
   *  deleted — without this, restarting with the drive unplugged classified
   *  EVERY ledgered file "locally deleted" and soft-deleted the checked-out
   *  ones vault-wide. Downloads still run (that's how bootstrap works). */
  rootMissing?: boolean;
  /** False: a checked-out copy that is gone from this disk is left for the
   *  person to decide (get it back, or delete it from the vault). The default
   *  deletes it for everyone, which also fires when the copy was removed
   *  before the checkout, or the checkout was made on another computer. */
  propagateDeletes?: boolean;
  /** Left out of downloads (leave-out.ts): never fetched here, and a copy that
   *  is gone from disk is never read as a deletion. Null: nothing is. */
  leaveOut?: LeaveOutTest | null;
  onComplete?: () => void;
  /** With it the disk is asked again right before bytes land: what is there must
   *  still be what the scan saw. Without it the scan alone decides (as before). */
  disk?: { onDisk: (path: string) => Promise<boolean>; bytesAre: (path: string, sha: string) => Promise<boolean>; holdStill: (path: string) => Promise<(() => Promise<boolean>) | null> };
  /** Which version these bytes are, or null. With it read-only bytes that are
   *  neither what this computer got nor a known version are left alone. */
  known?: ((fileId: string, sha: string) => number | null) | null;
  /** Vault-relative paths that are open here: a writable older copy that is open is left alone. */
  openInSw?: ReadonlySet<string>;
}): AutoSyncStatus & { resume: () => void } {
  const {
    enabled, files, localFiles, versionsByFileId, locks,
    currentUserId, vaultRoot, folders, vaultId, rootMissing, propagateDeletes = true, leaveOut = null, onComplete, disk, known: knownNow, openInSw: openNow,
  } = input;
  // Through a ref: an answer about versions must not restart a running pass.
  const knownRef = useRef(knownNow);
  knownRef.current = knownNow;
  const openRef = useRef(openNow);
  openRef.current = openNow;
  /** What the last pass asked when it left something alone for want of an answer. */
  const unproven = useRef<{ known: typeof knownNow; open: typeof openNow } | null>(null);
  const download = useDownloadVersion();
  // Used to propagate local deletions of checked-out files (pdm_delete_file).
  const client = useSupabaseClient();

  // Monotonic generation counter. Bumped at the start of every run; the value
  // captured by a given run is checked before every state write to detect when
  // a newer generation has superseded it.
  const generationSeq = useRef(0);
  // The generation currently considered authoritative. While a run is active,
  // this equals that run's captured generation. When set to 0 there is no
  // active run. When the trigger effect supersedes an in-flight run, this is
  // either bumped (by the next run starting) or stays equal (cooldown timer
  // pending) — the in-flight run only needs `captured === activeGenRef.current`
  // to be allowed to write.
  const activeGenRef = useRef(0);
  // AbortController for the currently-running generation. Supersession (the
  // trigger effect re-firing while a run is in flight, or unmount) calls
  // abort() so any in-flight downloadVersionOnce stops short of writing its
  // bytes to disk. Without this the post-fetch writeFile of a superseded run
  // could clobber the new run's freshly-written file (torn-write race).
  const activeAbortRef = useRef<AbortController | null>(null);

  // Monotonic counter for task ids. We use ids — not filenames — to dedupe
  // `activeFiles`: two files with the same basename in different folders are
  // two distinct tasks, and finishing one mustn't drop the other's row.
  const taskIdSeq = useRef(0);

  const [status, setStatus] = useState<AutoSyncStatus>({
    busy: false, lastDownloaded: 0, lastSkipped: 0, lastFailed: 0, lastHeldBack: 0, heldBack: [], failedFiles: [], lastRunAt: null,
    pausedOverBudget: false, repeatBlocked: [],
    totalTasks: 0, completedTasks: 0, totalBytes: 0, completedBytes: 0,
    activeFiles: [], startedAt: null,
  });

  // Retry trigger for failed downloads. A pass used to be re-triggered by every
  // periodic rescan (each one published a new localFiles array); the scan now
  // keeps its old reference when nothing changed, so a pass that ended with
  // failures schedules its own retry instead of stalling until something moves.
  const [retryTick, setRetryTick] = useState(0);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryAtRef = useRef(0);
  // Survives passes (and supersession); reset when the vault folder changes.
  const failedDownloadsRef = useRef<FailedDownloads>(new Map());
  // dest → sha this session's passes have put on disk since the last local
  // scan. The scan is paused while a pass runs, so a pass that supersedes
  // another partitions against a scan from BEFORE the first pass's downloads;
  // without this it fetched those files (a 1 GB file included) all over again.
  const landedRef = useRef<Map<string, string>>(new Map());
  useEffect(() => { landedRef.current = new Map(); }, [localFiles]);
  // Warn once per session per file / per budget pause, not on every pass.
  const warnedRepeatRef = useRef<Set<string>>(new Set());
  const warnedBudgetRef = useRef(false);
  useEffect(() => { failedDownloadsRef.current = new Map(); }, [vaultId, vaultRoot]);

  // Keep the latest onComplete in a ref so the run effect doesn't re-fire just
  // because the callback identity changed across renders.
  const onCompleteRef = useRef(onComplete);
  useEffect(() => { onCompleteRef.current = onComplete; }, [onComplete]);

  // Same pattern for `download.run`: useDownloadVersion's hook return changes
  // identity every time it sets internal loading/error state — and it does so
  // on every individual download. If we put `download` in `run`'s deps, the
  // useCallback churns inside the worker pool, the trigger effect re-fires
  // continuously, and BrowseScreen ends up re-rendering on every fetch tick
  // (visible as full-window jitter during sync). Refs keep both stable.
  const downloadRunRef = useRef(download.run);
  useEffect(() => { downloadRunRef.current = download.run; }, [download.run]);

  // LIVE view of the files the current user has locked. The pass partitions
  // tasks against a myLocks snapshot taken at pass start; if the user checks a
  // file out while the pass is in flight, the snapshot is stale and an
  // already-queued download could land stale bytes (and a read-only freeze) on
  // a file they now hold. Workers re-check THIS ref right before downloading
  // and before freezing, closing that window (the supersede/abort path remains
  // as the second line of defense).
  const myLocksLiveRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    // A lock list that did not answer is not "nothing is mine": the last one stands.
    if (!locks && currentUserId) return;
    myLocksLiveRef.current = new Set(
      currentUserId
        ? (locks ?? []).filter((l) => l.user_id === currentUserId).map((l) => l.file_id)
        : [],
    );
  }, [locks, currentUserId]);

  const run = useCallback(async () => {
    // Without the lock list my own check-outs read as nobody's and would be frozen,
    // on the disk and in SOLIDWORKS.
    if (!enabled || !vaultRoot || !files || !localFiles || !locks) return;
    // Vault-switch race guard: on an active-vault change, vaultRoot updates
    // synchronously (derived from the vault name) while files/folders keep the
    // PREVIOUS vault's rows until their refetches land. A pass in that window
    // would materialize vault A's folder tree (and write file downloads) into
    // vault B's local dir. Skip until every row matches; the dep-change when
    // the fresh data lands re-triggers a clean pass.
    if (vaultId && (files.some((f) => f.vault_id !== vaultId) || folders.some((f) => f.vault_id !== vaultId))) {
      return;
    }
    // Re-entrancy guard: another run is already authoritative.
    if (activeGenRef.current !== 0) return;
    const myGen = ++generationSeq.current;
    activeGenRef.current = myGen;
    // Fresh AbortController for this generation. Aborting it interrupts the
    // download path before its terminal writeFile.
    const myAbort = new AbortController();
    activeAbortRef.current = myAbort;
    // Helper: a write is only applied if our generation is still authoritative.
    // If a superseding pass has bumped activeGenRef, our partial state would
    // overwrite the newer pass's writes (or commit results from stale closure
    // data) — drop them silently.
    const isCurrent = () => activeGenRef.current === myGen;
    const guardedSet = (updater: (s: AutoSyncStatus) => AutoSyncStatus) => {
      if (!isCurrent()) return;
      setStatus((s) => (activeGenRef.current === myGen ? updater(s) : s));
    };
    guardedSet((s) => ({ ...s, busy: true }));

    // Materialize the vault's folder scaffolding locally (empty folders too) so
    // the local tree mirrors the vault before any file download. Best-effort.
    await ensureLocalFolderTree(folders, vaultRoot);

    let downloaded = 0, skipped = 0, failed = 0, deferredFailed = 0;
    const failedFiles: SyncFile[] = [];
    // Download keys this pass still needs; failure memory for anything else
    // (synced some other way, deleted, superseded by a new version) is dropped.
    const stillWanted = new Set<string>();
    // Circuit breaker state for today (null without a vault id).
    const guard = vaultId ? loadGuard(vaultId) : null;
    const repeatBlocked: string[] = [];
    const myLocks = new Set(
      currentUserId
        ? (locks ?? []).filter((l) => l.user_id === currentUserId).map((l) => l.file_id)
        : [],
    );
    // Files we won't overwrite because the local copy could be unsaved work
    // (writable + unlocked + differs from latest). Surfaced via lastHeldBack.
    const heldBack: SyncFile[] = [];

    // Local-deletion ledger, loaded ONCE per pass (best-effort; empty when no
    // vaultId or on any IO error). Drives the third partition bucket below.
    const ledger = vaultId ? await loadLedger(vaultId) : emptyLedger();
    // Live (non-tombstone) ledger entries = files THIS machine has materialized
    // and not intentionally deleted. Used by the two absence-sanity guards below.
    // The ones marked away count too: this pass may mark some, and the next must
    // not be a weaker breaker (or probe the disk less) because of it.
    const liveLedgerCount = Object.values(ledger.entries).filter((e) => !e.deletedAt).length;
    // CIRCUIT BREAKER for deletion inference. Two triggers:
    //  - rootMissing: the scan couldn't even see the root — its emptiness is
    //    an observation failure, not a deletion (unplugged drive, renamed
    //    parent, share down). This survives app restarts, unlike the scan
    //    hook's in-memory "had files before" guard.
    //  - a COMPLETELY empty scan while the ledger says we materialized 2+
    //    files: a whole-vault local wipe is far more likely a mount/observation
    //    problem than the user intentionally deleting everything one by one.
    //    (A single-entry ledger stays eligible so the one-file-vault local
    //    delete flow keeps working.)
    //  - the vault folder is not where the last pass ran: the ledger is kept
    //    per vault, so what it says "was here" was at the other place.
    // Suppression only skips the deletion buckets — downloads still run, so
    // the worst case of a false trigger is a redundant re-materialization.
    const lastRoot = vaultId ? lastSyncRoot(vaultId) : null;
    const movedRoot = lastRoot !== null && lastRoot !== vaultRoot;
    const suppressDeletions =
      rootMissing === true || movedRoot || (localFiles.length === 0 && liveLedgerCount > 1);
    if (suppressDeletions && liveLedgerCount > 0) {
      console.warn(
        `[vault] local scan is empty/unreachable but the sync ledger has ${liveLedgerCount} live entr(ies) — ` +
          "skipping local-deletion detection this pass (not treating this as a mass local delete)",
      );
    }
    // Folder ids resolvable in THIS pass's folder snapshot. A file whose
    // folder_id is missing from it (realtime file event racing the folder
    // refetch, recycle-bin restore mid-flight) has NO computable path —
    // folderPath would silently collapse it to the vault root, downloading it
    // there and stranding an orphan copy. Skip such files for the pass; the
    // folder refetch re-triggers a pass that syncs them properly.
    //
    // Resolvable means the WHOLE ancestor chain is present, not just the leaf
    // row: a missing MID-chain folder used to leave the leaf id in this set
    // while folderPath returned a TRUNCATED path, so the file was synced to —
    // and chmod'd at — a real but wrong location.
    const knownFolderIds = resolvableFolderIds(folders);
    // Checked-out files the user deleted locally → propagate as a soft-delete
    // AFTER the worker pool settles (sequential pdm_delete_file calls). `dest`
    // is the file's expected on-disk path, re-probed for existence right before
    // the destructive RPC so a file that is merely unreadable (not deleted) is
    // never propagated as a vault-wide delete.
    const toPropagate: Array<{ fileId: string; name: string; rel: string; dest: string }> = [];
    // Non-checked-out files the user deleted locally → re-downloaded below AND
    // warned about once (the re-download's ledgerRecord refreshes the stamp).
    const deleteBlocked: string[] = [];

    // Partition into "needs download" vs "skip" upfront so the worker pool
    // only races on actual downloads. Each task gets a stable id used as the
    // dedup key in `activeFiles` — never the basename, since two files in
    // different folders can share a name. `relPath`/`vaultId` ride along so the
    // worker can record a successful download in the sync ledger (T6).
    type Task = {
      id: number; fileId: string; sha: string; dest: string; name: string; size: number;
      relPath: string; vaultId: string | null;
      was: { path: string; sha: string; readonly: boolean } | null;
      /** A writable copy no ledger entry names: the server says it is an older version. */
      older: boolean;
    };
    const tasks: Task[] = [];
    const isOpen = (rel: string): boolean => {
      const key = normalizePathForCompare(rel);
      for (const p of openRef.current ?? []) if (normalizePathForCompare(p) === key) return true;
      return false;
    };
    // False: a check-out of mine was not looked at here, so this folder is not remembered yet.
    let heldLookedAt = true;
    // This computer had it, it is gone, and that is no deletion: remembered, or the
    // next pass of a Helios with another rule reads it as one and deletes it for everyone.
    const markAway = async (file: VaultFile, held = false) => {
      if (!vaultId || !vaultRoot || (suppressDeletions && !held)) return;
      const rel = vaultRelativePath(file, folders);
      if (matchLocal(file, localFiles, versionsByFileId, folders).local || classifyMissing(ledger, rel, false) !== "locally-deleted") return;
      let there = true;
      try {
        there = await exists(localDestPath(vaultRoot, file.folder_id, file.name, folders));
      } catch {
        there = true;
        heldLookedAt = heldLookedAt && !held;
      }
      if (!there && isCurrent()) await ledgerMarkAway(vaultId, rel);
    };
    for (const file of files) {
      // No computable path this pass (folder row not fetched yet) → skip the
      // file entirely: matching, deletion classification, download, chmod all
      // need the path, and the collapsed-to-root fallback targets the WRONG
      // file. The pass that follows the folder refetch picks it up.
      if (file.folder_id !== null && !knownFolderIds.has(file.folder_id)) {
        if (myLocks.has(file.id)) heldLookedAt = false;
        skipped++;
        continue;
      }
      // Don't clobber in-progress edits. If the user holds the lock, they may
      // have unsaved local changes that don't match the latest sha yet — EXCEPT
      // when the ledger shows we materialized it and it's now gone from disk,
      // which means the user deleted their checked-out copy: propagate it as a
      // soft-delete (spec 2c). Either way the file is skipped from downloading.
      if (myLocks.has(file.id)) {
        // The breaker holds for this pass only, and this pass's downloads make
        // the next scan look whole: that pass (or the other look's) read my
        // check-out as deleted here and deleted it for everyone. Remembered as
        // away, the verdict lasts.
        if (suppressDeletions || !propagateDeletes || leaveOut?.(file)) await markAway(file, true);
        else if (vaultId) {
          const m0 = matchLocal(file, localFiles, versionsByFileId, folders);
          const rel = vaultRelativePath(file, folders);
          if (!m0.local && classifyMissing(ledger, rel, false) === "locally-deleted") {
            toPropagate.push({
              fileId: file.id,
              name: file.name,
              rel,
              dest: localDestPath(vaultRoot, file.folder_id, file.name, folders),
            });
          }
        }
        skipped++;
        continue;
      }
      // Left out, for everyone or on this computer. Before every look at what is
      // missing here: clearing these copies is the point, not a deletion.
      if (leaveOut?.(file)) { await markAway(file); skipped++; continue; }
      // ANSYS solver output that reached the vault before it was blocked is
      // left in the cloud: each result file is hundreds of MB, regenerated on
      // every solve, and pulling it to every teammate is what stalled sync.
      // Get Latest on the row still fetches one on purpose.
      if (isAnsysSolverOutput(vaultRelativePath(file, folders))) { skipped++; continue; }
      const ver = versionsByFileId.get(file.id)?.[0];
      if (!ver) { skipped++; continue; }
      const m = matchLocal(file, localFiles, versionsByFileId, folders);
      if (m.status === "synced") { skipped++; continue; }
      // ABSENT from the scan — but scan absence is NOT proof of absence from
      // DISK: walk() drops any file whose content read throws, and a CAD file
      // held by SolidWorks / AV / a backup agent commonly raises a sharing
      // violation exactly when the sha cache is cold (app start). Re-probe the
      // real path before drawing any conclusion (the locked/propagation path
      // has done this since spec 2c; this extends it to the not-locked side):
      // a file that IS on disk but unreadable this pass must be neither warned
      // about as "deleted" NOR overwritten by a restore download. Probe cost
      // is one exists() per genuinely-missing file; the fresh-bootstrap case
      // (empty scan, empty ledger — thousands of legitimately missing files)
      // skips it wholesale since there's nothing on disk to protect.
      if (m.status === "vault-only") {
        const freshBootstrap = localFiles.length === 0 && liveLedgerCount === 0;
        if (!freshBootstrap) {
          let onDisk = false;
          try {
            onDisk = await exists(localDestPath(vaultRoot, file.folder_id, file.name, folders));
          } catch {
            onDisk = true; // fail safe: can't probe → assume present, touch nothing
          }
          if (onDisk) { skipped++; continue; }
        }
        // Third bucket (spec 2c), NOT-locked side: the vault has it, the ledger
        // says we materialized it locally, and it's confirmed gone from disk ⇒
        // the user deleted a copy they weren't checked out for. We re-download
        // it (the task push below restores it) AND warn once — the worker's
        // ledgerRecord refreshes the stamp so the next pass sees a fresh
        // materialization, not a repeat deletion (warn-once).
        if (vaultId && !suppressDeletions) {
          const rel = vaultRelativePath(file, folders);
          if (classifyMissing(ledger, rel, false) === "locally-deleted") {
            deleteBlocked.push(file.name);
          }
        }
      }
      // Present locally but differs from the latest version. The read-only bit
      // is our "clean copy" marker (reconciliation only ever sets a SYNCED file
      // read-only), so:
      //   - read-only local copy  → a clean, un-edited copy that's now stale
      //     (a newer version landed) → safe to refresh (download overwrites it;
      //     the download clears the read-only bit first, then reconciliation
      //     re-applies it).
      //   - writable local copy   - normally a possible unsaved local edit
      //     (predates the read-only model, or the user cleared the bit) -
      //     DON'T clobber it. Hold it back and surface it; the user resolves
      //     by checking it in or discarding (undo check-out). EXCEPT: if the
      //     writable copy's sha matches what the sync ledger says THIS machine
      //     previously materialized for this path, it isn't an edit at all,
      //     it's a clean older revision (the read-only bit is just stale),
      //     so it's safe to refresh same as the read-only case. No ledger
      //     entry for the path keeps the old behaviour (hold back). A missing
      //     file (no m.local) always downloads.
      const known = knownRef.current;
      let older = false;
      if (m.local) {
        const rel = vaultRelativePath(file, folders);
        const entry = ledger.entries[normalizePathForCompare(rel)];
        if (shouldHoldBack(m.local, entry?.sha256)) {
          // Nothing here says what it was, the server does: bytes of an older
          // version (the rule of isUntouchedCopy). They are hashed again before
          // the write; without the disk to ask, or open here, it is left.
          if (disk && known && m.local.sha256 && !(entry && !entry.deletedAt && entry.sha256)) {
            const n = known(file.id, m.local.sha256);
            if (n !== null && n < ver.version_num) older = !isOpen(rel);
            if (!older) unproven.current = { known, open: openRef.current };
          }
          if (!older) {
            heldBack.push({ id: file.id, name: file.name });
            skipped++;
            continue;
          }
        }
      }
      // The ledger is no proof by itself (see isUntouchedCopy): these bytes must be a version.
      if (known && m.local?.sha256) {
        if (known(file.id, m.local.sha256) === null) { unproven.current = { known, open: openRef.current }; skipped++; continue; }
      }
      // Recently failed and still backing off: count it as failed (it is) but
      // don't fetch it again yet. The retry timer below comes back for it.
      const dest = localDestPath(vaultRoot, file.folder_id, file.name, folders);
      if (landedRef.current.get(dest) === ver.sha256) { skipped++; continue; }
      const failKey = failedDownloadKey(ver.sha256, dest);
      if (guard && isRepeatBlocked(guard, failKey)) {
        // Not retried today, so no backoff entry may keep the timer alive.
        failedDownloadsRef.current.delete(failKey);
        repeatBlocked.push(file.name);
        if (!warnedRepeatRef.current.has(failKey)) {
          warnedRepeatRef.current.add(failKey);
          console.warn(`[vault] auto-sync stopped re-downloading ${file.name}: fetched ${REPEAT_LIMIT} times today`);
          toast(
            `Auto-sync stopped downloading ${file.name}: it was already downloaded ${REPEAT_LIMIT} times today on this computer, which usually means something is wrong. Use Get Latest if you need it.`,
            "error",
          );
        }
        skipped++;
        continue;
      }
      stillWanted.add(failKey);
      const backoff = failedDownloadsRef.current.get(failKey);
      if (backoff && Date.now() < backoff.nextAttemptAt) { deferredFailed++; failedFiles.push({ id: file.id, name: file.name }); continue; }
      tasks.push({
        id: ++taskIdSeq.current,
        fileId: file.id,
        sha: ver.sha256,
        dest: localDestPath(vaultRoot, file.folder_id, file.name, folders),
        name: file.name,
        size: ver.size_bytes,
        relPath: vaultRelativePath(file, folders),
        vaultId,
        was: m.local ? { path: m.local.absolutePath, sha: m.local.sha256, readonly: m.local.readonly === true } : null,
        older,
      });
    }

    // Every check-out was looked at against this folder: later passes may trust the ledger here.
    // The marks first: a quit in between must not leave the folder known without them.
    if (vaultId && lastRoot !== vaultRoot && heldLookedAt && isCurrent()) {
      await flushLedger(vaultId);
      if (isCurrent()) rememberSyncRoot(vaultId, vaultRoot);
    }

    for (const key of failedDownloadsRef.current.keys()) {
      if (!stillWanted.has(key)) failedDownloadsRef.current.delete(key);
    }

    // Daily budget: the vault's full size x1.5 + 5 GB (a brand-new full sync
    // never reaches it). Over it, pause downloads until "Continue syncing".
    let pausedOverBudget = false;
    if (guard && tasks.length > 0) {
      let vaultBytes = 0;
      for (const file of files) vaultBytes += versionsByFileId.get(file.id)?.[0]?.size_bytes ?? 0;
      if (isOverBudget(guard, vaultBytes)) {
        pausedOverBudget = true;
        // Nothing downloads until "Continue syncing", so no retry timer.
        failedDownloadsRef.current.clear();
        if (!warnedBudgetRef.current) {
          warnedBudgetRef.current = true;
          console.warn(`[vault] auto-sync paused: ${Math.round(guard.bytes / 1e9)} GB downloaded today`);
        }
        skipped += tasks.length;
        tasks.length = 0;
      }
    }

    const totalBytes = tasks.reduce((sum, t) => sum + (t.size || 0), 0);
    const startedAt = Date.now();
    guardedSet((s) => ({
      ...s, busy: true, totalTasks: tasks.length, completedTasks: 0,
      totalBytes, completedBytes: 0, activeFiles: [], startedAt,
    }));

    // Track active task ids in a parallel ref so each completion can map back
    // to the right entry; we render `t.name` but key on `t.id`.
    const activeTaskIds = new Map<number, string>();

    // Worker pool: N workers pull from a shared queue. Each "download" is
    // fetch + ArrayBuffer through gunzip + Tauri writeFile IPC. The cap
    // used to be 2 — that was conservative for paint-frame headroom while
    // the user was actively browsing. With v3.5.10's inline sync status
    // (the user can see what's downloading without the popover open), the
    // throughput trade-off is worth it. 4 is steady on Apple-Silicon
    // laptops and finishes typical syncs noticeably faster; can be dialed
    // back if older hardware shows UI jank.
    const CONCURRENCY = 4;
    let cursor = 0;
    async function worker() {
      while (true) {
        if (!isCurrent()) return; // superseded — drop remaining work.
        const i = cursor++;
        if (i >= tasks.length) return;
        const t = tasks[i]!;
        // The user checked this file out AFTER the pass partitioned → the
        // queued download would clobber their fresh copy with this pass's
        // (possibly stale) idea of latest, then freeze it. Skip it; the lock
        // change has already re-triggered a pass that will reconcile.
        if (myLocksLiveRef.current.has(t.fileId) || (t.older && isOpen(t.relPath))) { skipped++; continue; }
        let still: (() => Promise<boolean>) | undefined;
        let refused = false;
        if (disk) {
          // The pass may be minutes old. Saved here since, or there after all: left for the next one.
          const hold = await disk.holdStill(t.dest);
          const same = hold !== null && (t.was === null ? !(await disk.onDisk(t.dest)) : t.was.readonly || (await disk.bytesAre(t.was.path, t.was.sha)));
          if (!same) { skipped++; continue; }
          still = async () => {
            const fine = !myLocksLiveRef.current.has(t.fileId) && !(t.older && isOpen(t.relPath)) && (await hold!());
            if (!fine) refused = true;
            return fine;
          };
        }
        activeTaskIds.set(t.id, t.name);
        guardedSet((s) => ({ ...s, activeFiles: [...s.activeFiles, t.name] }));
        const ok = await (still ? downloadRunRef.current(t.sha, t.dest, myAbort.signal, still) : downloadRunRef.current(t.sha, t.dest, myAbort.signal));
        // Freeze the just-downloaded file read-only immediately. Auto-sync only
        // ever downloads clean vault copies — files the user has locked/edited
        // are held back earlier in this same pass — so freezing here is always
        // safe and closes the window where a fresh download is briefly writable
        // before the post-pass reconciliation loop runs. Best-effort: a chmod
        // failure must never flip ok/failed or abort the pass.
        if (ok && !myLocksLiveRef.current.has(t.fileId)) {
          try {
            await setReadonly(t.dest, true);
          } catch {
            // chmod failed (permission / platform); reconciliation will retry.
          }
          // Record the materialization in the sync ledger so a later local
          // delete of this file is distinguishable from "never downloaded"
          // (T6). Fire-and-forget + serialized per vault inside ledgerRecord;
          // a ledger IO failure must never affect the download outcome. This
          // is ALSO what gives the third bucket warn-once semantics: a
          // re-download of a `deleteBlocked` file refreshes its stamp here.
          if (t.vaultId) void ledgerRecord(t.vaultId, t.relPath, t.sha);
        }
        // Count outcomes locally even if we're superseded, so the run's local
        // totals stay consistent — they just won't reach state.
        // Refused because the copy changed here meanwhile (a Get landed it, or it was
        // saved): not a failed download. The next pass looks at what is there.
        if (ok) downloaded++;
        else if (refused) skipped++;
        else { failed++; failedFiles.push({ id: t.fileId, name: t.name }); }
        // A superseded pass's "failure" is just the abort, not a bad file.
        if (ok || (!myAbort.signal.aborted && !refused)) {
          const key = failedDownloadKey(t.sha, t.dest);
          recordDownloadOutcome(failedDownloadsRef.current, key, ok, Date.now());
          // Only bytes that actually landed count toward the breaker (a 429
          // or a rename onto a file SOLIDWORKS holds is the backoff's job).
          // Read-modify-write of the stored guard: an overlapping pass's
          // counts aren't overwritten by this pass's stale copy.
          if (ok && t.vaultId) recordSuccessfulFetch(t.vaultId, key, t.size || 0);
          if (ok) landedRef.current.set(t.dest, t.sha);
        }
        activeTaskIds.delete(t.id);
        // Rebuild activeFiles from the still-active id set so a worker
        // finishing "x.sldprt" doesn't drop the other worker's identically-
        // named entry from a different folder.
        const stillActive = Array.from(activeTaskIds.values());
        guardedSet((s) => ({
          ...s,
          activeFiles: stillActive,
          completedTasks: s.completedTasks + 1,
          completedBytes: s.completedBytes + (ok ? t.size : 0),
        }));
      }
    }
    const workerCount = Math.min(CONCURRENCY, tasks.length);
    try {
      await Promise.all(Array.from({ length: workerCount }, () => worker()));

      // Reconcile OS read-only bits to lock state (real-vault invariant): a
      // local file is writable iff the current user holds its lock; otherwise
      // read-only. This is what makes check-out → writable and check-in / undo
      // → read-only work — those mutate `locks`, which re-triggers a pass. We
      // only toggle files whose current bit differs (from the scan), so steady
      // state does zero IPC. Files downloaded THIS pass aren't in `localFiles`
      // yet; the post-download rescan re-triggers a pass that reconciles them.
      if (isCurrent() && localFiles) {
        for (const file of files) {
          if (!isCurrent()) break;
          // Same guard as the partition loop: an unresolvable folder collapses
          // the match path to the vault root, and the chmod below would then
          // toggle the read-only bit on an unrelated same-named root file.
          if (file.folder_id !== null && !knownFolderIds.has(file.folder_id)) continue;
          const m = matchLocal(file, localFiles, versionsByFileId, folders);
          if (!m.local) continue; // not present locally → nothing to chmod
          // Use the LIVE lock set (not the start-of-pass snapshot): a checkout
          // during a long pass must keep the file writable here, matching the
          // worker pool's myLocksLiveRef checks. The stale snapshot left a
          // just-checked-out file read-only until the next pass.
          const lockedByMe = myLocksLiveRef.current.has(file.id);
          const currentlyReadonly = m.local.readonly === true;
          if (lockedByMe) {
            // Checked out by me → must be writable so I can edit.
            // An open document keeps its own state: told as well.
            if (currentlyReadonly && (await setReadonly(m.local.absolutePath, false)) !== false) flipSwReadonly(m.local.absolutePath, false);
          } else if (m.status === "synced" && !currentlyReadonly) {
            // Saved since the scan: freezing it would make that edit look like a clean copy.
            if (disk && !(await disk.bytesAre(m.local.absolutePath, m.local.sha256))) continue;
            // Unlocked AND clean (matches latest) → enforce read-only. We
            // deliberately do NOT touch an unlocked file that DIFFERS from
            // latest: a writable one is a possible unsaved edit (left writable
            // + held back, never frozen or clobbered); a read-only one is a
            // clean stale copy (the download path will refresh it). This keeps
            // the read-only bit a reliable "clean copy" marker.
            // A mark that did not take is not told to SOLIDWORKS, pass after pass.
            if ((await setReadonly(m.local.absolutePath, true)) !== false) flipSwReadonly(m.local.absolutePath, true, { reason: "released" });
          }
        }
      }

      // Propagate local deletions of CHECKED-OUT files (spec 2c). Done after
      // the worker pool so a download in-flight can't race the soft-delete, and
      // sequentially so each pdm_delete_file settles before the next. Each
      // success writes a tombstone ledger entry (so the now-deleted file can't
      // be re-added during the cool-off window if it reappears on disk) and
      // collects the name for the success event.
      // Guarded by isCurrent() per iteration like every other write in the pass.
      const propagated: string[] = [];
      if (vaultId && toPropagate.length > 0) {
        for (const p of toPropagate) {
          if (!isCurrent()) break;
          // CRITICAL GUARD: absence from the local scan is NOT proof of
          // deletion. `walk()` drops any file whose content read throws — and a
          // checked-out CAD file currently open in SolidWorks (or held by AV /
          // any Windows sharing lock) commonly raises a sharing violation on
          // read, so it vanishes from `localFiles` for that pass while still
          // sitting on disk. Re-probe the real path before the destructive RPC;
          // only a file that is genuinely gone may be soft-deleted vault-wide.
          // Fail safe: if the probe itself errors, assume the file is present
          // and skip the delete (leaving the vault row and ledger entry intact
          // so the next pass re-evaluates once the file is readable again).
          let stillOnDisk = true;
          try {
            stillOnDisk = await exists(p.dest);
          } catch {
            stillOnDisk = true;
          }
          if (stillOnDisk) continue;
          // LIVE-LOCK GUARD: `toPropagate` was built from `myLocks`, a snapshot
          // taken at pass START. The user may have released the lock (undo
          // check-out) while the worker pool was running. Re-check the LIVE lock
          // set here — ownership can change mid-pass, and we must never
          // soft-delete a vault file the user no longer controls.
          if (!myLocksLiveRef.current.has(p.fileId)) continue;
          const { error } = await client.rpc("pdm_delete_file", { p_file_id: p.fileId });
          if (!error) {
            // Write a tombstone instead of dropping the entry entirely: if the
            // deleted file reappears on disk (SolidWorks rewrite, AV restore,
            // user re-copy), the tombstone suppresses auto-add during the
            // TOMBSTONE_COOLOFF_MS window so the deletion is not silently undone.
            await ledgerTombstone(vaultId, p.rel);
            propagated.push(p.name);
          }
        }
      }

      // The ledger coalesces writes in memory; push this pass's records and
      // tombstones to disk now instead of waiting on the debounce.
      // Fire-and-forget (best-effort, never throws).
      if (vaultId) void flushLedger(vaultId);

      // Final commit — only if we're still the authoritative generation. If a
      // newer run took over (e.g. deps changed mid-pass), the new run owns the
      // status and will publish its own results.
      if (isCurrent()) {
        if (heldBack.length > 0) {
          console.warn(
            `[vault] ${heldBack.length} local file(s) had unsaved changes and weren't checked out; left untouched (check in or discard): ${heldBack.map((f) => f.name).join(", ")}`,
          );
        }
        setStatus((s) => ({
          ...s,
          busy: false,
          lastDownloaded: downloaded,
          lastSkipped: skipped,
          lastFailed: failed + deferredFailed,
          pausedOverBudget,
          repeatBlocked,
          lastHeldBack: heldBack.length,
          heldBack,
          failedFiles,
          lastRunAt: new Date().toISOString(),
          activeFiles: [],
        }));
        // Notify the UI of propagated soft-deletes (success toast/banner) and
        // of blocked deletions (restored-from-vault warning). The blocked
        // files' ledger stamps were already refreshed by their re-download's
        // ledgerRecord in the worker above, so no extra write is needed here.
        if (propagated.length > 0) notifyLocalDeletesPropagated(propagated);
        if (deleteBlocked.length > 0) notifyLocalDeleteBlocked(deleteBlocked);
        // Trigger the refetch machinery when EITHER bytes landed OR a deletion
        // propagated — a propagation with zero downloads still needs the file
        // list / recycle bin to refresh.
        if (downloaded > 0 || propagated.length > 0) onCompleteRef.current?.();
        const retryIn = nextRetryInMs(failedDownloadsRef.current, Date.now());
        const retryAt = retryIn === null ? null : Date.now() + Math.max(FAILED_RETRY_MS, retryIn);
        // A newly failed file (30 s) must not wait behind a pending 30 min timer.
        if (retryAt !== null && retryTimerRef.current && retryAt < retryAtRef.current) {
          clearTimeout(retryTimerRef.current);
          retryTimerRef.current = null;
        }
        if (retryAt !== null && !retryTimerRef.current) {
          retryAtRef.current = retryAt;
          retryTimerRef.current = setTimeout(() => {
            retryTimerRef.current = null;
            // A pass already in flight covers the retry (and re-schedules on
            // its own failures); bumping now would supersede and abort it.
            if (activeGenRef.current === 0) setRetryTick((t) => t + 1);
          }, Math.max(0, retryAt - Date.now()));
        }
      }
    } finally {
      // Reset run-owned bookkeeping regardless of whether we're still current.
      // A superseded run skips the commit block above, but it must still mark
      // the cooldown clock — otherwise `lastFinishedAt` stays stale and the
      // next trigger computes wait=0, defeating the cooldown. We only clear
      // state we still OWN: zero `activeGenRef` only if it still equals our
      // generation (a superseding run may have already claimed it), and clear
      // the AbortController only if it's still ours.
      if (activeGenRef.current === myGen) activeGenRef.current = 0;
      if (activeAbortRef.current === myAbort) activeAbortRef.current = null;
      lastFinishedAt.current = Date.now();
    }
  }, [enabled, files, localFiles, versionsByFileId, locks, currentUserId, vaultRoot, folders, vaultId, rootMissing, propagateDeletes, leaveOut, client, disk]);

  // Unmount cleanup: abort any in-flight pass so its writeFile doesn't fire
  // after the consumer is gone.
  useEffect(() => {
    return () => {
      activeAbortRef.current?.abort();
      activeAbortRef.current = null;
      activeGenRef.current = 0;
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    };
  }, []);

  // Cooldown: at least this many ms between the end of one pass and the start
  // of the next. Stops dependency churn / rescan-after-pass / realtime ticks
  // from spinning the worker at full speed when the vault is already in sync.
  const COOLDOWN_MS = 2000;
  const QUIET_MS = AUTO_SYNC_QUIET_MS;
  const QUIET_MAX_WAIT_MS = 5_000;
  // When the oldest trigger not yet served by a pass arrived.
  const firstTriggerAt = useRef<number | null>(null);
  const lastFinishedAt = useRef(0);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Trigger a pass whenever the inputs that affect "what's missing" change.
  // We coalesce rapid trigger storms by debouncing through a single timer
  // and deferring until the cooldown has elapsed since the last completion.
  //
  // Generation/race interaction: if a run is in flight when this effect re-
  // fires (because `run` got a new identity from changed deps), we supersede
  // it by zeroing `activeGenRef` — the in-flight run's `isCurrent()` will
  // start returning false, dropping its remaining writes — and schedule a
  // fresh pass that captures the new dep snapshot.
  useEffect(() => {
    // Supersede any in-flight generation: the closure inside that run holds
    // stale deps, so its writes from this point on must not land. Also abort
    // its AbortController so any pending downloadVersionOnce drops its bytes
    // before writeFile rather than potentially racing with the new run's
    // write to the same dest path.
    if (activeGenRef.current !== 0) {
      activeGenRef.current = 0;
      activeAbortRef.current?.abort();
      activeAbortRef.current = null;
      // Nothing follows it: it must not read as still busy (the folder scan waits for that).
      if (!enabled || !locks) setStatus((s) => (s.busy ? { ...s, busy: false, activeFiles: [] } : s));
    }
    // Off, or nobody knows who holds what: a pass that runs now is stopped as well.
    if (!enabled || !locks) return;
    if (pending.current) return; // already scheduled
    // QUIET_MS: one add or check-in lands as 3–4 realtime events (file
    // insert, version insert, file update, lock) a few ms apart; each used to
    // start its own full pass over every vault file. Trailing by QUIET_MS (the
    // cleanup below clears the timer on each new trigger) folds them into one.
    // Capped by QUIET_MAX_WAIT_MS: a bulk add whose files land faster than
    // QUIET_MS apart would otherwise keep restarting the window and run NO
    // pass (no downloads of teammates' check-ins) until the drop finished.
    const now = Date.now();
    if (firstTriggerAt.current === null) firstTriggerAt.current = now;
    const cooldownLeft = COOLDOWN_MS - (now - lastFinishedAt.current);
    const quietLeft = Math.min(QUIET_MS, firstTriggerAt.current + QUIET_MAX_WAIT_MS - now);
    const wait = Math.max(0, cooldownLeft, quietLeft);
    pending.current = setTimeout(() => {
      firstTriggerAt.current = null;
      pending.current = null;
      void run();
    }, wait);
    return () => {
      if (pending.current) {
        clearTimeout(pending.current);
        pending.current = null;
      }
    };
  }, [enabled, run, retryTick, !locks]); // eslint-disable-line react-hooks/exhaustive-deps

  // The server has said more about what is here: what a finished pass left
  // alone for want of that is looked at again. Never while a pass runs.
  useEffect(() => {
    if (status.busy || !unproven.current || (unproven.current.known === knownNow && unproven.current.open === openNow)) return;
    unproven.current = null;
    setRetryTick((t) => t + 1);
  }, [knownNow, openNow, status.busy]);

  /** "Continue syncing" after a budget pause: lift today's pause for this
   *  vault and run a pass now. */
  const resume = useCallback(() => {
    if (vaultId) continueSyncingToday(vaultId);
    warnedBudgetRef.current = false;
    setRetryTick((t) => t + 1);
  }, [vaultId]);

  return useMemo(() => ({ ...status, resume }), [status, resume]);
}
