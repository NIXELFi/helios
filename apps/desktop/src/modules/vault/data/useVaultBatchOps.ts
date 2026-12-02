// Batch check-out / check-in / undo check-out / get latest / delete over a set
// of vault files, with a live progress bar, a Stop button, and a per-file
// outcome list.
//
// Shared by the multi-select BulkActionBar and the folder-level check-out /
// check-in dialog (FolderBatchDialog), so both run the exact same per-file
// rules: lock rollback on every failure path, read-only flips, sync-ledger
// records, abort safety. Eligibility comes from batch-classify.ts, the same
// classifier the folder dialog's pre-flight plan uses.

import { useEffect, useMemo, useRef, useState } from "react";
import { readFile, stat } from "@tauri-apps/plugin-fs";
import { useAcquireLock } from "./useAcquireLock";
import { useReleaseLock } from "./useReleaseLock";
import { useDeleteFile } from "./useDeleteFile";
import { useCheckIn } from "./useCheckIn";
import { isStaleBaseError } from "./pg-errors";
import { useDownloadVersion } from "./useDownloadVersion";
import { useRecordRefs } from "./useRecordRefs";
import { useRecordProperties } from "./useRecordProperties";
import { matchLocal, normalizePathForCompare, vaultRelativePath } from "./local-match";
import { localDestPathStrict } from "./folder-paths";
import { ledgerRecord, ledgerRemove, loadLedger } from "./sync-ledger";
import { NOT_PROTECTED, setReadonly, flipSwReadonly, type SwFlipOptions } from "./fs-readonly";
import { activeLockMap, classifyCheckIn, classifyCheckOut, isUntouchedCopy, lockKind, type ClassifyCtx, baseOf, isUnproven } from "./batch-classify";
import { ANSYS_SOLVER_OUTPUT_NOTE } from "./ansys-solver-output";
import { UNREADABLE_HERE } from "./useCheckOutFile";
import { runPool, makeGate, recordLater } from "../lib/pool";
import { sha256Of } from "./disk-guard";
import { toast } from "./toast";
import { holdVault } from "../../../shell/busy";
import type { FileId, Folder, Lock, UserId, VaultFile, Version } from "./types";
import type { LocalFile } from "./useLocalFolderScan";

/** A changed file is read into memory, gzipped and uploaded, so keep it to a
 *  few in flight: large SOLIDWORKS uploads would otherwise saturate the link.
 *  An unchanged one is a hash and one call, so those run as wide as a check-out. */
const CHECKIN_CONCURRENCY = 3;
/** Check-out and get latest are a lock insert plus (sometimes) a native
 *  download that never crosses the webview, so they can run wider. Most of a
 *  folder check-out is per-file round-trip latency, which this hides. */
export const TRANSFER_CONCURRENCY = 6;

/** Modification time in ms, or null when it can't be read (the guard that
 *  uses it then stands down rather than blocking the check-in). */
async function mtimeOf(path: string): Promise<number | null> {
  try {
    const info = await stat(path);
    const t = info.mtime;
    return t instanceof Date ? t.getTime() : t == null ? null : new Date(t as unknown as string).getTime();
  } catch {
    return null;
  }
}

export type BatchOp = "checkout" | "checkin" | "cancel" | "getLatest" | "delete";

export interface BatchProgress {
  verb: string;
  done: number;
  total: number;
  /** Most recently started file, shown beside the bar. */
  current: string | null;
}

export interface BatchOutcome {
  id: FileId;
  name: string;
  kind: "failed" | "skipped";
  reason: string;
}

export interface BatchResult {
  op: BatchOp;
  total: number;
  ok: number;
  /** The run stopped early: user Stop, or superseded (selection change). */
  aborted: boolean;
  /** The abort was the user's Stop button. */
  stopped: boolean;
  /** One-line summary, e.g. "Checked out 3/5 (2 checked out by someone else)". */
  status: string;
  /** Every row that didn't succeed, with a human reason. */
  outcomes: BatchOutcome[];
  failedCount: number;
  /** Exactly the rows that went through, also when the run was stopped. */
  done?: FileId[];
  /** Check-in: the ones of `done` the server answered without a new version. */
  unchanged?: FileId[];
}

/** Asks the disk itself, right before bytes are written over it (disk-guard). */
export interface DiskGuard {
  onDisk: (path: string) => Promise<boolean>;
  bytesAre: (path: string, sha: string) => Promise<boolean>;
  holdStill: (path: string) => Promise<(() => Promise<boolean>) | null>;
}

export interface BatchRunOptions {
  /** Check-in comment applied to every file. Defaults to "bulk check-in". */
  comment?: string | null;
  /** Check-in: also check in files checked out to you whose content is
   *  unchanged (the server just releases the checkout, no new version). The
   *  folder check-in does this, SolidWorks PDM style. */
  includeUnchangedMine?: boolean;
  /** Check-in: rows that were promised to make no version. Bytes that differ
   *  from the latest by the time they are read are left alone. */
  expectUnchanged?: ReadonlySet<FileId>;
  /** A changed file goes only when it is known which version it was made from. */
  needBase?: boolean;
}

export const SAVED_A_MOMENT_AGO = "It was saved here a moment ago, so it was left as it is.";
export const OPEN_HERE = "It is open here and may hold changes that are not saved. Save and close it first.";

async function hexOf(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export interface BatchCtx {
  files: VaultFile[];
  localFiles: LocalFile[] | null | undefined;
  versionsByFileId: Map<FileId, Version[]>;
  vaultRoot: string | null | undefined;
  folders: Folder[];
  vaultId: string | null;
  locks: Lock[];
  /** False: the server has not said, and `locks` is empty for that reason only. */
  locksKnown?: boolean;
  currentUserId: UserId | null;
  /** Lock-holder display names, for "checked out by Alice" reasons. */
  holderLabelById?: Map<UserId, string>;
  /** Vault-relative paths the local scan saw open in SOLIDWORKS. When given,
   *  only those files get the in-session read-only flip (each flip is a
   *  helper process); omitted = flip every file. */
  openInSw?: Set<string>;
  /** With it a Get refuses what the scan could not read and looks again before
   *  it writes. With `known` too, a writable copy that is an older version is
   *  refreshed; without `known` a writable differing copy is always kept. */
  disk?: DiskGuard;
  /** Files this window has asked to check out and the lock list does not show yet. */
  asked?: ReadonlySet<FileId>;
  /** Which version these bytes are, see ClassifyCtx.known. */
  known?: ClassifyCtx["known"];
}

export const UNPROVEN = "Its bytes are no version Helios knows, so they were kept.";
export const NO_BASE = "Helios does not know which version yours was made from. Check it in on its own.";

const PAST: Record<BatchOp, string> = {
  checkout: "checked out",
  checkin: "checked in",
  cancel: "undid",
  getLatest: "downloaded",
  delete: "deleted",
};

const VERB: Record<BatchOp, string> = {
  checkout: "Checking out",
  checkin: "Checking in",
  cancel: "Undoing checkout",
  getLatest: "Downloading",
  delete: "Deleting",
};

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function useVaultBatchOps(ctx: BatchCtx) {
  const acquireLock = useAcquireLock();
  const releaseLock = useReleaseLock();
  const deleteFile = useDeleteFile();
  const checkIn = useCheckIn();
  const download = useDownloadVersion();
  const recordRefs = useRecordRefs();
  const recordProperties = useRecordProperties();

  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<BatchProgress | null>(null);
  // Set by stop() so a run can tell a user Stop from a superseded run.
  // Mirrored in state for the "Stopping..." label.
  const stoppingRef = useRef(false);
  const [stopping, setStopping] = useState(false);

  // AbortController for the in-flight run. Workers poll `signal.aborted`
  // between steps and after each await, so once it fires they stop reading
  // files, stop calling RPCs, and roll back any lock they took this pass.
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  const filesById = useMemo(() => new Map(ctx.files.map((f) => [f.id, f])), [ctx.files]);
  const lockByFile = useMemo(() => activeLockMap(ctx.locks), [ctx.locks]);
  // What is true NOW, for rows a long run reaches minutes after it started.
  const liveCtx = useRef(ctx);
  liveCtx.current = ctx;
  // A list that did not answer is not "nothing is mine": the last one stands.
  const knownLocks = useRef(ctx.locks);
  if (ctx.locksKnown !== false) knownLocks.current = ctx.locks;
  const mineNow = (id: FileId): boolean =>
    !!liveCtx.current.asked?.has(id) ||
    knownLocks.current.some((l) => l.file_id === id && l.released_at === null && l.user_id === liveCtx.current.currentUserId);

  const classifyCtx: ClassifyCtx = {
    localFiles: ctx.localFiles ?? null,
    versionsByFileId: ctx.versionsByFileId,
    folders: ctx.folders,
    lockByFile,
    currentUserId: ctx.currentUserId,
    known: ctx.known,
    locksKnown: ctx.locksKnown,
  };

  /** Tell an open SOLIDWORKS session about a read-only change. The flip
   *  queue batches these into one helper run, so every file is passed: the
   *  old filter (only files with a SOLIDWORKS `~$` lock file) skipped
   *  documents opened read-only, which may have no lock file, and those are
   *  exactly the ones a check-out needs to make editable. */
  function flipIfOpen(_file: VaultFile, path: string, readonly: boolean, opts?: SwFlipOptions) {
    flipSwReadonly(path, readonly, opts);
  }

  /** Open in SolidWorks: what it holds is not on the disk, so bytes put under it
   *  would be built over later. Only where the disk is asked anyway (`disk`). */
  const openNow = (file: VaultFile): boolean => {
    const set = liveCtx.current.openInSw;
    if (!ctx.disk || !set?.size) return false;
    const key = normalizePathForCompare(vaultRelativePath(file, ctx.folders));
    for (const p of set) if (normalizePathForCompare(p) === key) return true;
    return false;
  };

  function holderName(lock: Lock | undefined): string {
    if (!lock) return "someone else";
    return ctx.holderLabelById?.get(lock.user_id) ?? "someone else";
  }

  /** Abort whatever is running (superseded: no "Stopped" status). */
  function abort() {
    abortRef.current?.abort();
    abortRef.current = null;
  }

  /** User Stop. Stays busy ("Stopping...") until in-flight rows finish their
   *  own rollback/finalize, so a new run can't race them. */
  function stop() {
    if (!abortRef.current) return; // nothing running
    stoppingRef.current = true;
    setStopping(true);
    abortRef.current?.abort();
  }

  async function run(op: BatchOp, ids: FileId[], opts: BatchRunOptions = {}): Promise<BatchResult | null> {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const signal = ctrl.signal;
    const total = ids.length;
    const outcomes: BatchOutcome[] = [];
    const done: FileId[] = [];
    const unchanged: FileId[] = [];
    const nameOf = (id: FileId) => filesById.get(id)?.name ?? String(id);
    const fail = (id: FileId, reason: string) => outcomes.push({ id, name: nameOf(id), kind: "failed", reason });
    const skip = (id: FileId, reason: string) => outcomes.push({ id, name: nameOf(id), kind: "skipped", reason });

    const release = holdVault();
    setBusy(true);
    setProgress({ verb: VERB[op], done: 0, total, current: null });
    // This machine's sync ledger tells an untouched older copy from an edit
    // (see batch-classify). Best-effort: without it the classifier is just
    // more conservative.
    let runCtx: ClassifyCtx = classifyCtx;
    if (ctx.vaultId && (op === "checkout" || op === "checkin" || op === "getLatest")) {
      try {
        runCtx = { ...classifyCtx, ledger: (await loadLedger(ctx.vaultId)).entries };
      } catch {
        // keep the conservative classification
      }
    }
    const heavy = makeGate(CHECKIN_CONCURRENCY);
    let ok = 0;
    // Op-specific counters for the one-line summary.
    const c = { fail: 0, skipped: 0, lockedByOther: 0, alreadyMine: 0, kept: 0, discarded: 0, restoreFailed: 0, notMine: 0 };

    const tracked = (fn: (id: FileId) => Promise<void>) => async (id: FileId) => {
      setProgress((p) => p && { ...p, current: filesById.get(id)?.name ?? null });
      try {
        await fn(id);
      } finally {
        setProgress((p) => p && { ...p, done: p.done + 1 });
      }
    };

    // The workers are hoisted function declarations further down this scope.
    const worker: (id: FileId) => Promise<void> = {
      checkout: checkOutOne,
      checkin: checkInOne,
      cancel: cancelOne,
      getLatest: getLatestOne,
      delete: deleteOne,
    }[op];
    const limit = op === "delete" ? 1 : TRANSFER_CONCURRENCY;
    try {
      await runPool(ids, limit, tracked((id) => worker(id)), signal);
    } catch (e) {
      // A worker throw is a bug; never leave every batch button disabled.
      console.error("[vault] batch worker threw", e);
      if (mountedRef.current) toast("A bulk action hit an unexpected error. Some files may not have been processed.", "error");
    } finally {
      release();
    }

    const aborted = signal.aborted;
    const stopped = aborted && stoppingRef.current;
    if (abortRef.current === ctrl) abortRef.current = null;
    if (!mountedRef.current) return null;
    // A superseded run (a newer run already started) must not clobber the
    // newer run's busy/progress state.
    const superseded = aborted && !stopped && abortRef.current !== null;
    if (!superseded) {
      stoppingRef.current = false;
      setStopping(false);
      setBusy(false);
      setProgress(null);
    }

    const failedCount = outcomes.filter((o) => o.kind === "failed").length;
    return { op, total, ok, aborted, stopped, status: summary(), outcomes, failedCount, done, ...(op === "checkin" ? { unchanged } : {}) };

    function summary(): string {
      if (op === "delete") {
        const failed = outcomes.filter((o) => o.kind === "failed").map((o) => o.name);
        const tail = failed.length ? `. Failed: ${failed.join(", ")}` : "";
        if (aborted) {
          return `${stopped ? "Stopped: deleted" : "Deleted"} ${ok}/${total}${stopped ? "" : " (interrupted)"}${tail}`;
        }
        return `Deleted ${ok}/${total}${tail}`;
      }
      if (aborted) return stopped ? `Stopped: ${PAST[op]} ${ok} of ${total}` : "";
      const detail: string[] = [];
      let head = "";
      if (op === "checkin") {
        head = `Checked in ${ok}/${total}`;
        if (c.fail) detail.push(`${c.fail} failed`);
        if (c.skipped) detail.push(`${c.skipped} skipped`);
        if (c.lockedByOther) detail.push(`${c.lockedByOther} checked out by someone else`);
      } else if (op === "checkout") {
        head = `Checked out ${ok}/${total}`;
        if (c.fail) detail.push(`${c.fail} failed`);
        if (c.lockedByOther) detail.push(`${c.lockedByOther} checked out by someone else`);
        if (c.alreadyMine) detail.push(`${c.alreadyMine} already yours`);
        if (c.kept) detail.push(`${c.kept} kept, local changes`);
      } else if (op === "getLatest") {
        head = `Downloaded ${ok}/${total}`;
        if (c.fail) detail.push(`${c.fail} failed`);
        if (c.skipped) detail.push(`${c.skipped} skipped`);
        if (c.kept) detail.push(`${c.kept} kept, local changes`);
      } else {
        head = `Cancelled ${ok}/${total}`;
        if (c.discarded) detail.push(`${plural(c.discarded, "draft")} discarded`);
        if (c.fail) detail.push(`${c.fail} failed`);
        if (c.restoreFailed) detail.push(`${c.restoreFailed} released but local restore failed`);
        if (c.notMine) detail.push(`${c.notMine} not yours`);
      }
      return head + (detail.length ? ` (${detail.join(", ")})` : "");
    }

    // ---------------------------------------------------------------------
    // Per-file workers. Each one is self-contained: whatever lock it takes it
    // gives back on every failure / abort path before the row counts as done.
    // ---------------------------------------------------------------------

    async function checkOutOne(id: FileId) {
      if (signal.aborted) return;
      const file = filesById.get(id);
      // An id missing from the catalog can't get its local copy made writable,
      // so taking the lock would report a checkout that isn't usable.
      if (!file) { c.fail++; fail(id, "This file isn't loaded yet. Try again in a moment."); return; }
      // Before the first local scan lands we can't tell an edit from a stale
      // copy, and the download below would overwrite whatever is on disk.
      if (ctx.vaultRoot && ctx.localFiles == null) {
        c.fail++;
        fail(id, "Still scanning your local vault folder. Try again in a moment.");
        return;
      }
      const cls = classifyCheckOut(file, runCtx);
      // Skip rows that would fail / no-op at the RPC layer, so the summary
      // reads "1/3 (2 checked out by someone else)" instead of "0/3 (3 failed)".
      if (cls.kind === "mine") { c.alreadyMine++; skip(id, "Already checked out to you"); return; }
      if (cls.kind === "other") { c.lockedByOther++; skip(id, `Checked out by ${holderName(cls.lock)}`); return; }
      if (cls.kind === "local-edits") {
        c.kept++;
        skip(id, "Your local copy has changes that aren't in the vault. Check it out on its own to decide what to keep.");
        return;
      }
      const scan = matchLocal(file, ctx.localFiles ?? null, ctx.versionsByFileId, ctx.folders);
      const target = ctx.vaultRoot ? localDestPathStrict(ctx.vaultRoot, file.folder_id, file.name, ctx.folders) : null;
      let held: Awaited<ReturnType<DiskGuard["holdStill"]>> | undefined;
      if (ctx.disk && target) {
        const newest = ctx.versionsByFileId.get(id)?.[0];
        if (scan.local && newest && scan.local.sha256?.toLowerCase() !== newest.sha256.toLowerCase() && openNow(file)) { c.kept++; skip(id, OPEN_HERE); return; }
        if (scan.local && scan.status === "modified" && scan.local.readonly === true && isUnproven(file, scan.local.sha256, runCtx)) { c.kept++; skip(id, UNPROVEN); return; }
        // Not in the scan is not the same as not on disk.
        // (Just downloaded and not scanned yet is neither: it holds the newest bytes.)
        if (!scan.local && (await ctx.disk.onDisk(target)) && !(newest && (await ctx.disk.bytesAre(target, newest.sha256)))) { c.fail++; fail(id, UNREADABLE_HERE); return; }
        // Held before its bytes are looked at: a save while the lock is asked for is seen.
        held = await ctx.disk.holdStill(target);
        // A writable copy counts as untouched only while its bytes still are.
        if (scan.local && scan.status === "modified" && scan.local.readonly !== true && ctx.versionsByFileId.get(id)?.[0] && !(await ctx.disk.bytesAre(scan.local.absolutePath, scan.local.sha256))) {
          c.kept++;
          skip(id, "It was saved here a moment ago. Check it out on its own to decide what to keep.");
          return;
        }
        if (signal.aborted) return;
      }
      // A copy this computer once had and no longer has: forget it BEFORE the
      // lock is ours, or auto-sync reads "mine, in the ledger, not on disk" as
      // a delete (see useCheckOutFile).
      if (ctx.vaultId && ctx.vaultRoot && ctx.localFiles != null && !matchLocal(file, ctx.localFiles ?? null, ctx.versionsByFileId, ctx.folders).local) {
        try {
          await ledgerRemove(ctx.vaultId, vaultRelativePath(file, ctx.folders));
        } catch {
          // best-effort
        }
        if (signal.aborted) return;
      }
      const r = await acquireLock.run(id);
      // Aborting between acquire and use strands the lock (the abort scope
      // fires on any selection change), so release before bailing. Only a lock
      // THIS call took: a failed acquire may mean the user already holds it
      // (stale lock list), and releasing that would drop their real checkout.
      if (signal.aborted) { if (r) await releaseLock.run(id); return; }
      if (!r) {
        c.fail++;
        fail(id, "Couldn't take the checkout (someone may have just checked it out)");
        return;
      }
      // Make the local copy editable: get the latest first if ours is missing
      // or stale (so nobody edits an outdated base and checks it in over a
      // teammate's newer work), then clear the read-only bit. Mirrors the
      // single-file CheckOut, including rolling the lock back if the required
      // download fails.
      if (ctx.vaultRoot) {
        const m = matchLocal(file, ctx.localFiles ?? null, ctx.versionsByFileId, ctx.folders);
        const ver = ctx.versionsByFileId.get(id)?.[0];
        // Strict: never download/chmod through a collapsed root path.
        const dest = localDestPathStrict(ctx.vaultRoot, file.folder_id, file.name, ctx.folders);
        if (!dest) {
          await releaseLock.run(id);
          c.fail++;
          fail(id, "Couldn't resolve its local folder. Try again in a moment.");
          return;
        }
        const stale = !m.local || (!!ver && m.local.sha256?.toLowerCase() !== ver.sha256.toLowerCase());
        let downloaded = false;
        if (ver && stale) {
          const hold = ctx.disk ? (dest === target && held !== undefined ? held : await ctx.disk.holdStill(dest)) : undefined;
          const got = hold === undefined ? await download.run(ver.sha256, dest, signal)
            : hold !== null && (await download.run(ver.sha256, dest, signal, hold));
          if (signal.aborted) { await releaseLock.run(id); return; }
          if (!got) {
            const released = await releaseLock.run(id);
            c.fail++;
            fail(id, released
              ? "Couldn't download the latest version, so the checkout was rolled back"
              : "Couldn't download the latest version, and the checkout couldn't be released. It's still checked out to you; use Undo check-out.");
            return;
          }
          if (ctx.vaultId) void ledgerRecord(ctx.vaultId, vaultRelativePath(file, ctx.folders), ver.sha256);
          downloaded = true;
        }
        await setReadonly(dest, false);
        // Tell an open SOLIDWORKS doc too, so a kept checkout is editable
        // there as well. The bytes are right and the copy is writable: the
        // checkout is done, so an abort after this point KEEPS the lock
        // (releasing would leave a writable unlocked copy, which sync treats
        // as unsaved edits forever) and the row counts as checked out.
        // Newer bytes were just downloaded? Then SOLIDWORKS may hold the old
        // version in memory: reload it rather than unlock the old copy.
        flipIfOpen(file, dest, false, { reload: downloaded });
      }
      ok++;
      done.push(id);
    }

    async function checkInOne(id: FileId) {
      if (signal.aborted) return;
      const file = filesById.get(id);
      if (!file) { c.skipped++; skip(id, "Not in the file list anymore"); return; }
      const cls = classifyCheckIn(file, runCtx, !!opts.includeUnchangedMine);
      if (cls.kind === "other") {
        c.lockedByOther++;
        skip(id, cls.hasLocalEdits
          ? `You changed it locally, but ${holderName(cls.lock)} has it checked out`
          : `Checked out by ${holderName(cls.lock)}`);
        return;
      }
      if (cls.kind === "mine-no-local") {
        c.skipped++;
        skip(id, "Helios couldn't read a local copy. It may be missing, or open or locked by another program. Close it and try again.");
        return;
      }
      if (cls.kind === "mine-unchanged") { c.skipped++; skip(id, "No changes"); return; }
      if (cls.kind === "mine-stale") {
        c.skipped++;
        skip(id, "Your local copy is an older version you haven't edited. Get the latest before checking it in.");
        return;
      }
      if (cls.kind === "nothing") { c.skipped++; skip(id, "Nothing to check in"); return; }
      if (cls.kind === "solver-output") { c.skipped++; skip(id, ANSYS_SOLVER_OUTPUT_NOTE); return; }
      // It was promised to be given back with no new version.
      const promised = opts.expectUnchanged?.has(id) === true;
      if (promised && cls.changed) { c.skipped++; skip(id, SAVED_A_MOMENT_AGO); return; }
      const m = matchLocal(file, ctx.localFiles ?? null, ctx.versionsByFileId, ctx.folders);
      // Without a base the server cannot refuse it: somebody's newer version would be replaced unseen.
      if (opts.needBase && cls.changed && file.published_at !== null && ctx.versionsByFileId.get(id)?.[0] && baseOf(file, runCtx) === null) { c.skipped++; skip(id, NO_BASE); return; }
      const local = m.local!;
      const needsLock = cls.needsLock;
      const prevVersionId = ctx.versionsByFileId.get(id)?.[0]?.id ?? null;
      const newest = ctx.versionsByFileId.get(id)?.[0];
      // Nothing to send: the file is hashed where it is, and the server only
      // gives the checkout back. Hashed now, because the scan is a memory.
      if (!cls.changed && newest) {
        try {
          const before = await mtimeOf(local.absolutePath);
          const now = await sha256Of(local.absolutePath);
          if (signal.aborted) return;
          if (now === newest.sha256.toLowerCase()) {
            let why: string | null = null;
            const r = await checkIn.runSame(id, newest, opts.comment === undefined ? "bulk check-in" : opts.comment, { onError: (e) => { why = e.message; } });
            if (r) { if (await settle(r, before)) record(r, before); }
            else if (!signal.aborted) refuse(why);
            return;
          }
        } catch (e) {
          if (!signal.aborted) unreadable(e);
          return;
        }
        if (promised) { c.skipped++; skip(id, SAVED_A_MOMENT_AGO); return; }
      }
      await heavy(send);

      /** The server took it: the copy here is read-only again and in the ledger. */
      async function settle(r: Version, before: number | null): Promise<boolean> {
        ok++;
        done.push(id);
        if (r.id === prevVersionId) unchanged.push(id);
        // Saved again while we were uploading? Then the disk no longer holds
        // what was checked in. Freezing it would turn that newer edit into a
        // read-only "stale" copy the next sync overwrites, so leave it
        // writable (sync holds back writable edits) and say so.
        const after = await mtimeOf(local.absolutePath);
        if (before !== null && after !== null && after !== before) {
          skip(id, "Checked in, but the file was saved again during the upload. Your newer edit was left writable; check it out and in again to keep it.");
          return false;
        }
        if ((await setReadonly(local.absolutePath, true)) === false) skip(id, NOT_PROTECTED(file!.name));
        flipIfOpen(file!, local.absolutePath, true);
        if (ctx.vaultId) void ledgerRecord(ctx.vaultId, vaultRelativePath(file!, ctx.folders), r.sha256);
        return true;
      }
      /** New content: its references and data card, like the single-file check-in.
       *  Best-effort, never fails the row. Adding a file makes its first version, so
       *  the first check-in of a draft is new content although the version is not. */
      function record(r: Version, before: number | null) {
        if (r.id === prevVersionId && file!.published_at !== null) return;
        recordLater(async () => {
          // Its turn may come after somebody edited it again.
          if ((await mtimeOf(local.absolutePath)) !== before) return;
          await Promise.allSettled([
            recordRefs.run(r.id, local.absolutePath, local.basename ?? file!.name, ctx.vaultId),
            recordProperties.run(r.id, local.absolutePath, local.basename ?? file!.name, true),
          ]);
        });
      }
      function refuse(why: string | null) {
        c.fail++;
        fail(id, isStaleBaseError(why)
          ? `${why} To keep your copy anyway, check this file in on its own.`
          : why ?? "Check-in failed");
      }
      function unreadable(e: unknown) {
        c.fail++;
        fail(id, `Couldn't read the local file${e instanceof Error && e.message ? ` (${e.message})` : ""}. Is it open in another program?`);
      }

      async function send() {
        if (signal.aborted) return;
        // `acquiredHere` records that THIS pass took the lock, so every exit
        // path can give it back. A readFile throw (the part is open in
        // SOLIDWORKS with an exclusive handle) must not strand a lock only an
        // admin force-unlock could clear.
        let acquiredHere = false;
        if (needsLock) {
          const acquired = await acquireLock.run(id);
          if (signal.aborted) { if (acquired) await releaseLock.run(id); return; }
          if (!acquired) { c.fail++; fail(id, "Couldn't take the checkout (someone may have just checked it out)"); return; }
          acquiredHere = true;
        }
        try {
          const mtimeBefore = await mtimeOf(local.absolutePath);
          const fileBytes = await readFile(local.absolutePath);
          if (signal.aborted) { if (acquiredHere) await releaseLock.run(id); return; }
          if (promised && (!newest || (await hexOf(fileBytes)) !== newest.sha256.toLowerCase())) {
            if (acquiredHere) await releaseLock.run(id);
            c.skipped++;
            skip(id, SAVED_A_MOMENT_AGO);
            return;
          }
          if (signal.aborted) { if (acquiredHere) await releaseLock.run(id); return; }
          const ab = fileBytes.buffer.slice(
            fileBytes.byteOffset,
            fileBytes.byteOffset + fileBytes.byteLength,
          ) as ArrayBuffer;
          const comment = opts.comment === undefined ? "bulk check-in" : opts.comment;
          let why: string | null = null;
          // Base version = what this machine last put at this path. Only for
          // files with a version (a draft has nothing to be stale against).
          const baseSha = prevVersionId
            ? runCtx.ledger?.[normalizePathForCompare(vaultRelativePath(file!, ctx.folders))]?.sha256 ?? null
            : null;
          const r = await checkIn.run(id, ab, comment, { onError: (e) => { why = e.message; }, baseSha, fileName: file!.name, latestSha: newest?.sha256 ?? null });
          // Aborted before the RPC landed: give the lock back and stop. If it DID
          // land, fall through: the read-only + ledger finalize must run even on
          // abort, or the checked-in copy stays writable and reads as an unsaved
          // edit that sync holds back forever.
          if (signal.aborted && !r) { if (acquiredHere) await releaseLock.run(id); return; }
          if (r) {
            // pdm_check_in released the lock server-side; a later throw in this
            // block must NOT try to release it again.
            acquiredHere = false;
            // Not when it was saved again: the disk no longer holds these bytes.
            if (await settle(r, mtimeBefore)) record(r, mtimeBefore);
          } else {
            // Upload / RPC failed and the lock is still ours. Only give it back
            // if we took it for this attempt (a lock the user already held stays
            // theirs; they were mid-edit).
            if (acquiredHere) await releaseLock.run(id);
            refuse(why);
          }
        } catch (e) {
          if (acquiredHere) await releaseLock.run(id);
          if (signal.aborted) return;
          unreadable(e);
        }
      }
    }

    async function getLatestOne(id: FileId) {
      if (signal.aborted) return;
      const file = filesById.get(id);
      if (!file) { c.skipped++; skip(id, "Not in the file list anymore"); return; }
      const ver = ctx.versionsByFileId.get(id)?.[0];
      if (!ver) { c.skipped++; skip(id, "No checked-in version yet"); return; }
      if (ctx.vaultRoot && ctx.disk && ctx.localFiles == null) {
        c.skipped++;
        skip(id, "Still reading the folder on this computer. Try again in a moment.");
        return;
      }
      // Checked out while this run was on its way: the copy is being worked on.
      const wasMine = lockKind(classifyCtx, id) === "me";
      const taken = () => !wasMine && mineNow(id);
      const TAKEN = "Checked out meanwhile, so it was left as it is";
      if (taken()) { c.kept++; skip(id, TAKEN); return; }
      const dest = localDestPathStrict(ctx.vaultRoot!, file.folder_id, file.name, ctx.folders);
      if (!dest) { c.skipped++; skip(id, "Couldn't resolve its local folder"); return; }
      const m = matchLocal(file, ctx.localFiles ?? null, ctx.versionsByFileId, ctx.folders);
      if (m.local && m.local.sha256?.toLowerCase() !== ver.sha256.toLowerCase() && openNow(file)) { c.kept++; skip(id, OPEN_HERE); return; }
      // Not in the scan is not the same as not on disk.
      // Auto sync may have landed it since the scan: that is what was asked for.
      const landed = async () => {
        if (!ctx.disk || !(await ctx.disk.bytesAre(dest, ver.sha256))) return false;
        ok++;
        done.push(id);
        if (!mineNow(id)) await setReadonly(dest, true);
        if (ctx.vaultId) void ledgerRecord(ctx.vaultId, vaultRelativePath(file, ctx.folders), ver.sha256);
        return true;
      };
      if (!m.local && ctx.disk && (await ctx.disk.onDisk(dest))) {
        if (await landed()) return;
        c.kept++;
        skip(id, UNREADABLE_HERE);
        return;
      }
      const hold = ctx.disk ? await ctx.disk.holdStill(dest) : undefined;
      if (hold === null) { c.kept++; skip(id, UNREADABLE_HERE); return; }
      if (ctx.disk && m.status === "modified" && m.local?.readonly === true && isUnproven(file, m.local.sha256, runCtx)) { c.kept++; skip(id, UNPROVEN); return; }
      // Never overwrite a WRITABLE copy that differs from the vault: it may be
      // unsaved work. A read-only differing copy is just stale and is refreshed,
      // and so is a writable one that is byte for byte what this computer last
      // got (the check-out and auto-sync rule), looked at again right now.
      if (m.status === "modified" && m.local && m.local.readonly !== true) {
        // Only where the server says which bytes are a version: the ledger alone
        // may hold an entry an older build wrote for something else.
        const old = !!ctx.disk && !!ctx.known && isUntouchedCopy(file, m.local.sha256, runCtx) && (await ctx.disk.bytesAre(m.local.absolutePath, m.local.sha256));
        if (!old) {
          c.kept++;
          skip(id, "Kept your local changes");
          return;
        }
      }
      // Drawn as current and writable: saved since the scan is an edit nobody saw yet.
      if (ctx.disk && m.local && m.status !== "modified" && m.local.readonly !== true && !(await ctx.disk.bytesAre(m.local.absolutePath, m.local.sha256))) {
        c.kept++;
        skip(id, "It was saved here meanwhile, so it was left as it is");
        return;
      }
      if (signal.aborted) return;
      let left: string | null = null;
      const stillOk = hold && (async () => {
        if (taken()) left = TAKEN;
        else if (!(await hold())) left = "It was saved here meanwhile, so it was left as it is";
        return left === null;
      });
      const r = stillOk ? await download.run(ver.sha256, dest, signal, stillOk) : await download.run(ver.sha256, dest, signal);
      if (r) {
        ok++;
        done.push(id);
        // A copy that isn't checked out is read-only, like the single Get
        // Latest. Auto mode healed this on its next pass; manual mode never did.
        if (!mineNow(id)) await setReadonly(dest, true);
        if (ctx.vaultId) void ledgerRecord(ctx.vaultId, vaultRelativePath(file, ctx.folders), ver.sha256);
      } else if (left !== null) {
        // Checked out meanwhile stays what it is; saved meanwhile may be auto sync landing it.
        if (left !== TAKEN && (await landed())) return;
        c.kept++;
        skip(id, left);
      } else if (!signal.aborted) {
        c.fail++;
        fail(id, "Download failed");
      }
    }

    async function cancelOne(id: FileId) {
      if (signal.aborted) return;
      // Only rows the user owns can be released; someone else's lock needs an
      // admin force-unlock, which is out of the batch path.
      if (lockKind(classifyCtx, id) !== "me") { c.notMine++; skip(id, "Not checked out to you"); return; }
      const file = filesById.get(id);
      const ver = file ? ctx.versionsByFileId.get(id)?.[0] : undefined;
      // Never-checked-in draft: nothing to restore, so undo = discard the
      // draft (soft-delete releases the lock; the reaper removes the copy).
      // Keyed on latest_version_id, not the embedded `latest` row: the embed
      // can be briefly null on a published file (realtime patch), and treating
      // that as a draft would delete a real file.
      if (file && file.latest_version_id == null) {
        const del = await deleteFile.run(id);
        if (del) { c.discarded++; done.push(id); }
        else { c.fail++; fail(id, "Couldn't discard the draft"); }
        return;
      }
      const rel = await releaseLock.run(id);
      if (!rel) { c.fail++; fail(id, "Couldn't release the checkout"); return; }
      // Released: the checkout IS undone. Finish the local restore even if the
      // run was aborted meanwhile (stopping here would leave discarded edits
      // writable with no lock). A failed restore is tracked separately; the
      // vault row is already correct and the next sync self-heals the copy.
      ok++;
      done.push(id);
      if (file && ver && ctx.vaultRoot) {
        const dest = localDestPathStrict(ctx.vaultRoot, file.folder_id, file.name, ctx.folders);
        if (!dest) { c.restoreFailed++; skip(id, "Released, but the local copy couldn't be restored"); return; }
        // Untouched checkout: the copy already IS the latest, so skip the
        // re-download and just make it read-only again.
        const m = matchLocal(file, ctx.localFiles ?? null, ctx.versionsByFileId, ctx.folders);
        const unchanged = m.status === "synced";
        const restored = unchanged || await download.run(ver.sha256, dest);
        if (!restored) { c.restoreFailed++; skip(id, "Released, but the local copy couldn't be restored"); return; }
        // Only freeze on a successful restore: a failed one leaves the edit
        // writable (held back), never a read-only-but-dirty copy.
        await setReadonly(dest, true);
        flipIfOpen(file, dest, true, { reason: "cancel" });
        if (ctx.vaultId) void ledgerRecord(ctx.vaultId, vaultRelativePath(file, ctx.folders), ver.sha256);
      }
    }

    async function deleteOne(id: FileId) {
      if (signal.aborted) return;
      // A throw counts as a named failure, so the status never reads as a
      // clean "Deleted N/N".
      let r = false;
      try {
        r = !!(await deleteFile.run(id));
      } catch (e) {
        console.error("[vault] bulk delete threw", e);
      }
      // What went is named even after a Stop: it left everyone's vault.
      if (r) done.push(id);
      if (signal.aborted) return;
      if (r) { ok++; return; }
      // deleteFile.error is React state, stale inside this closure.
      fail(id, "Delete failed. You need the checkout or vault admin rights.");
    }
  }

  return { run, stop, abort, busy, stopping, progress };
}
