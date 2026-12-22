/**
 * Every verb of the Vault, in one place, above the views. Each one is the
 * existing hook or batch run; this file adds order (lanes), the words for the
 * answer, and what can undo it. Nothing here is optimistic about a lock.
 */
import { useEffect, useMemo, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { readFile, writeFile } from "@tauri-apps/plugin-fs";
import { useSupabaseClient } from "@helios/auth";
import { useCheckOutFile, type CheckOutCopyMode, type CheckOutTarget } from "../../../modules/vault/data/useCheckOutFile";
import { checkInCandidate, readForCheckIn, useCheckInFile, type CheckInOutcome, type CheckInSource } from "../../../modules/vault/data/useCheckInFile";
import { useUndoCheckOut } from "../../../modules/vault/data/useUndoCheckOut";
import { useGetFile } from "../../../modules/vault/data/useGetFile";
import { useAcquireLock } from "../../../modules/vault/data/useAcquireLock";
import { useReleaseLock } from "../../../modules/vault/data/useReleaseLock";
import { useRestoreVersion } from "../../../modules/vault/data/useRestoreVersion";
import { useSetRevision } from "../../../modules/vault/data/useSetRevision";
import { useForceUnlock } from "../../../modules/vault/data/useForceUnlock";
import { useDeleteFile } from "../../../modules/vault/data/useDeleteFile";
import { useDeleteFolder } from "../../../modules/vault/data/useDeleteFolder";
import { useRestoreFile } from "../../../modules/vault/data/useRestoreFile";
import { useRestoreFolder } from "../../../modules/vault/data/useRestoreFolder";
import { useMoveFile } from "../../../modules/vault/data/useMoveFile";
import { useCreateFolder } from "../../../modules/vault/data/useCreateFolder";
import { useCreateVault } from "../../../modules/vault/data/useCreateVault";
import { useSetSpotlight } from "../../../modules/vault/data/useSetSpotlight";
import { useAddLocalFile, type FolderLookupCache } from "../../../modules/vault/data/useAddLocalFile";
import { OPEN_HERE, SAVED_A_MOMENT_AGO, TRANSFER_CONCURRENCY, useVaultBatchOps, type BatchCtx, type BatchOp, type BatchResult, type BatchRunOptions } from "../../../modules/vault/data/useVaultBatchOps";
import { duplicateProblem, nameProblem } from "../../../modules/vault/data/name-rules";
import { revealInExplorer } from "../../../modules/vault/data/reveal";
import { openInSolidWorks } from "../../../modules/vault/data/sw-open";
import { runPool } from "../../../modules/vault/lib/pool";
import { bytesAre, holdStill, onDisk, sha256Of } from "../../../modules/vault/data/disk-guard";
import { loadLedger } from "../../../modules/vault/data/sync-ledger";
import { deletedByPath } from "../../../modules/vault/data/deleted-paths";
import { normalizePathForCompare } from "../../../modules/vault/data/local-match";
import { localTarget, mtimeOf, recordLedger } from "../../../modules/vault/data/local-target";
import { filesUnder } from "../../../modules/vault/data/folder-scope";
import type { FolderNow } from "../../../modules/vault/data/folder-now";
import { lockReadsBegun } from "../../../modules/vault/data/useLocks";
import { isAnsysSolverOutput } from "../../../modules/vault/data/ansys-solver-output";
import { NOT_PROTECTED, setReadonly, flipSwReadonly } from "../../../modules/vault/data/fs-readonly";
import { toast } from "../../../modules/vault/data/toast";
import { recordBreadcrumb } from "../../../lib/breadcrumbs";
import type { FileId, FolderId, Lock, VaultFile, Version, VersionId } from "../../../modules/vault/data/types";
import type { LocalFile } from "../../../modules/vault/data/useLocalFolderScan";
import { plural, sizeText, splitName } from "../../kit";
import { hasEdits, isDraft, relKey, type FileState } from "../state";
import { heldOpen, openElsewhere, named, refusal, unclear } from "../words";
import { anyBusy, jobWhy, markOwn, jobs, jobsStore, type FileJob, type Run } from "./jobs";
import { makeStore, vaultStore, waitForVault, type VaultServices } from "./store";

export interface Outcome {
  ok: boolean;
  /** Prints on the object. */
  text: string;
  /** `stale`: a newer version landed, nothing was written. `unsaved`: the save state is not known to be saved. `changed`: bytes differ from the vault. `unknown`: the server has not said which version they are. */
  needs?: "stale" | "unsaved" | "changed" | "unknown";
  /** Somebody else took it. Who comes from the refetched list, never from here. */
  race?: boolean;
  version?: Version;
  /** The lock is gone and the edit is still on disk: only the restore is left. */
  restoreOnly?: boolean;
  /** What the server or the system said, for Copy details. */
  raw?: string;
  /** The folder that was made. */
  made?: string;
  /** A private draft is everyone's now. */
  published?: boolean;
  /** Say this in full, in place of the usual sentence. */
  say?: string;
  /** More was in the folder than was agreed to. Nothing was deleted: ask again with this. */
  now?: FolderNow;
  /** The person closed a save dialog. */
  cancelled?: boolean;
}

export interface AddedBack { name: string; num: number | null; same: boolean | null; was: boolean; mine: boolean }

export interface Verbs {
  checkOut: (id: FileId, mode?: CheckOutCopyMode) => Promise<Outcome>;
  checkOutMany: (ids: readonly FileId[]) => Promise<BatchResult | null>;
  /** `expectUnchanged`: the line promised there is no new version; bytes that differ stop it. */
  checkIn: (id: FileId, note: string | null, o?: { force?: boolean; /** With `force`: the sha of the version it may replace. */ over?: string | null; asSaved?: boolean; expectUnchanged?: boolean }) => Promise<Outcome>;
  /** Looks at the disk first: what was saved when the list was read may be open by now. `asSaved` were ticked one by one. */
  checkInMany: (ids: readonly FileId[], note: string | null, o?: { asSaved?: ReadonlySet<FileId>; /** Promised to make no version: given back, or left as they are. */ unchanged?: ReadonlySet<FileId> }) => Promise<BatchResult | null>;
  /** Only when the bytes equal the vault's and everything is known to be saved, or was said to be. */
  giveBack: (id: FileId, o?: { /** Ticked: what SolidWorks may hold is let go. Never for what is open. */ asSaved?: boolean }) => Promise<Outcome>;
  /** The same for several, looked at once and given back side by side. */
  giveBackMany: (ids: readonly FileId[]) => Promise<{ ok: number; text: string | null }>;
  /** Destroys the edits here. */
  throwAway: (id: FileId, o?: { restoreOnly?: boolean; /** Bytes that were on screen when it was agreed to. */ seen?: string | null }) => Promise<Outcome>;
  discardDraft: (id: FileId) => Promise<Outcome>;
  get: (ids: readonly FileId[]) => Promise<BatchResult | null>;
  /** Bytes of one version, to a place the person picks. */
  openCopy: (file: VaultFile, v: Pick<Version, "sha256" | "version_num">) => Promise<Outcome>;
  /**
   * Bytes of one version as the copy here; `null` is the newest, whatever that is by then. An edited copy needs `mine`:
   * kept first where the person says, or let go (`seen`: the bytes that were on screen). A check out stays.
   * `asSaved`: ticked, what SolidWorks may hold is let go. Never for what is open.
   */
  getVersion: (id: FileId, v: Pick<Version, "id" | "sha256" | "version_num"> | null, o?: { mine?: "keep" | "discard"; seen?: string | null; asSaved?: boolean }) => Promise<Outcome>;
  takeBack: (id: FileId, made: Version) => Promise<Outcome>;
  putVersionBack: (id: FileId, versionId: VersionId, num: number) => Promise<Outcome>;
  /** `seen`: the version the number was asked for. */
  setRevision: (id: FileId, n: number | null, seen?: string | null) => Promise<Outcome>;
  release: (lock: Lock, reason: string) => Promise<Outcome>;
  deleteFiles: (ids: readonly FileId[]) => Promise<{ done: FileId[]; result: BatchResult | null }>;
  /** `seen`: the files, and those checked out by others, that the question named. */
  deleteFolder: (id: FolderId, seen: { files: readonly FileId[]; held: readonly FileId[] }) => Promise<Outcome>;
  restoreFiles: (ids: readonly FileId[]) => Promise<{ done: FileId[]; failed: { id: FileId; why: string }[]; stopped: boolean }>;
  /** With everything that went in the same delete. */
  restoreFolder: (id: FolderId) => Promise<Outcome>;
  /** Only this one, with what is in it. */
  restoreFolderOnly: (id: FolderId) => Promise<Outcome>;
  /** `onlyFrom`, `vaultId`: for an undo. Only what is still where it was put, in that vault. */
  move: (ids: readonly FileId[], to: FolderId | null, o?: { onlyFrom?: FolderId | null; vaultId?: string | null }) => Promise<{ moved: { id: FileId; from: FolderId | null }[]; failed: { id: FileId; why: string }[]; /** Moved, but the copy on this computer stayed where it was. */ left?: FileId[] }>;
  newFolder: (name: string, parent: FolderId | null) => Promise<Outcome>;
  newVault: (name: string) => Promise<Outcome>;
  setSpotlight: (id: FileId | null) => Promise<Outcome>;
  /** `declined`: the person said no to a huge file. Their own answer, not a failure. */
  addLocal: (files: readonly LocalFile[]) => Promise<{ added: number; failed: { name: string; why: string }[]; declined: number; /** They were there, or came back out of Deleted. */ back?: AddedBack[] }>;
  show: (path: string) => Promise<boolean>;
  /** Opens the copy here in SolidWorks itself, and says why when it does not. */
  openPart: (path: string, name: string) => Promise<Outcome>;
  stop: (run: number) => void;
  busy: () => boolean;
}

/** FIFO per lane, so a slow check-in never blocks a check-out of something else. */
function makeLane() {
  let tail: Promise<unknown> = Promise.resolve();
  return <T,>(work: () => Promise<T>): Promise<T> => {
    const next = tail.then(work, work);
    tail = next.catch(() => {});
    return next;
  };
}

/** One lock this window asked for. */
export interface Asked {
  /** Null while nothing answered. Then the number of the newest read of the lock list that had begun by that time. */
  mark: number | null;
  /** The lock the list showed before: not the one that was asked for. */
  was: string | null;
}
/**
 * Locks this window has asked for and the list has not shown yet. Auto sync keeps
 * its hands off these files, and nothing else is done to them. An entry leaves
 * when the list settles it, never by time: a list that does not answer leaves the
 * server holding a lock nobody here can see.
 */
export const askedStore = makeStore<ReadonlyMap<FileId, Asked>>(new Map());
export const asked = {
  begin(id: FileId) {
    askedStore.set(new Map(askedStore.get()).set(id, { mark: null, was: vaultStore.get()?.lockByFile?.get(id)?.id ?? null }));
  },
  /** The server answered, or nobody will ever know: the next list that is read decides. */
  answered(id: FileId) {
    const a = askedStore.get().get(id);
    if (a && a.mark === null) askedStore.set(new Map(askedStore.get()).set(id, { ...a, mark: lockReadsBegun() }));
  },
  /** It was certainly not taken. */
  delete(id: FileId) {
    const n = new Map(askedStore.get());
    if (n.delete(id)) askedStore.set(n);
  },
  clear() {
    if (askedStore.get().size) askedStore.set(new Map());
  },
};
/** Drops what the lock list has settled: it shows the lock, or it was read after the answer and does not. */
export function settleAsked(v: Pick<VaultServices, "lockByFile" | "locksAsOf" | "me">): void {
  const cur = askedStore.get();
  if (!cur.size) return;
  const next = new Map(cur);
  for (const [id, a] of cur) {
    if (a.mark === null) continue;
    const l = v.lockByFile?.get(id);
    if ((l && l.user_id === v.me && l.id !== a.was) || v.locksAsOf > a.mark) next.delete(id);
  }
  if (next.size !== cur.size) askedStore.set(next);
}

export interface VerbInput {
  ctx: BatchCtx;
  refetchLocks: () => void;
  refreshIds: (ids: FileId[]) => void;
  refetchFolders: () => void;
  refetchAfterAdd: () => void;
  refetchDeleted: () => void;
  /** Checked out and kept, this session. */
  onKept: (id: FileId) => void;
}

const gone: Outcome = { ok: false, text: "It is not in the list anymore." };
const moved: Outcome = { ok: false, text: "The vault was changed, so nothing was done." };
/** Larger than this is not read into memory to compare it (disk-guard). */
const NO_COMPARE = 512 * 1024 * 1024;
const UNREADABLE = "Its copy here could not be read. Is it open in another program?";
const SCAN_MISSED = "The folder on this computer could not be read just now, so nothing was replaced. Try again.";
/** Said where a check in would name no base to the server. */
export const NO_BASE = "Helios does not know which version yours was made from.";
const UNKNOWN_BYTES = "Helios has not been told yet which version the copy here is, so nothing was put over it. Wait a moment, or try again.";
const CHANGED_HERE = "It was saved here a moment ago, so nothing was replaced and it was not checked out.";

export function useVerbs(input: VerbInput): Verbs {
  const client = useSupabaseClient();
  const h = {
    checkOut: useCheckOutFile(),
    checkIn: useCheckInFile(),
    undo: useUndoCheckOut(),
    get: useGetFile(),
    acquire: useAcquireLock(),
    releaseLock: useReleaseLock(),
    restoreVersion: useRestoreVersion(),
    setRevision: useSetRevision(),
    forceUnlock: useForceUnlock(),
    deleteFile: useDeleteFile(),
    deleteFolder: useDeleteFolder(),
    restoreFile: useRestoreFile(),
    restoreFolder: useRestoreFolder(),
    moveFile: useMoveFile(),
    createFolder: useCreateFolder(),
    createVault: useCreateVault(),
    setSpotlight: useSetSpotlight(),
    addLocal: useAddLocalFile(),
    writeBatch: useVaultBatchOps(input.ctx),
    getBatch: useVaultBatchOps(input.ctx),
  };
  const ref = useRef({ h, input, client });
  ref.current = { h, input, client };

  const lanes = useMemo(() => ({ lock: makeLane(), send: makeLane(), get: makeLane(), misc: makeLane(), batch: makeLane() }), []);

  // A run's progress belongs to whoever is first in its lane.
  const current = useRef<{ write: number | null; get: number | null }>({ write: null, get: null });
  const { progress: wp, stopping: ws } = h.writeBatch;
  useEffect(() => {
    if (current.current.write !== null && wp) jobs.update(current.current.write, { progress: wp, stopping: ws });
  }, [wp, ws]);
  const { progress: gp, stopping: gs } = h.getBatch;
  useEffect(() => {
    if (current.current.get !== null && gp) jobs.update(current.current.get, { progress: gp, stopping: gs });
  }, [gp, gs]);

  return useMemo<Verbs>(() => {
    const svc = (): VaultServices => {
      const v = vaultStore.get();
      if (!v) throw new Error("the vault is not open");
      return v;
    };
    const fileOf = (id: FileId): VaultFile | undefined => svc().fileById.get(id);
    const stateOf = (id: FileId): FileState | undefined => svc().states.get(id);
    const set = (id: FileId, j: FileJob | null) => jobs.file(id, j);
    const taken = (id: FileId): Outcome | null => {
      const why = jobWhy(id);
      return why ? { ok: false, text: `${why}. Wait for that first.` } : null;
    };
    /** Runs in the caller's place in the lane. */
    const putFilesBack = async (ids: readonly FileId[]) => {
      markOwn(ids);
      let stopped = false;
      const runId = jobs.begin("restore", ids, () => { stopped = true; });
      jobs.update(runId, { phase: "running", progress: { verb: "Putting back", done: 0, total: ids.length, current: null } });
      const done: FileId[] = [];
      const failed: { id: FileId; why: string }[] = [];
      for (const id of ids) {
        if (stopped) break;
        if (await ref.current.h.restoreFile.run(id)) done.push(id);
        else failed.push({ id, why: refusal(ref.current.h.restoreFile.errorRef.current?.message) });
        jobs.update(runId, { progress: { verb: "Putting back", done: done.length + failed.length, total: ids.length, current: null } });
      }
      jobs.update(runId, { phase: "done", progress: null, stopping: false });
      ref.current.input.refetchDeleted();
      svc().refresh();
      return { done, failed, stopped };
    };
    /** Is it still the vault this was asked of? Every answer may come after a switch. */
    const here = () => {
      const at = vaultStore.get()?.vaultId;
      return () => vaultStore.get()?.vaultId === at;
    };
    /** Busy from the first moment, so nothing (another vault, an update) slips under it. A failure stays written on the file. */
    const doing = async (id: FileId, job: FileJob, work: () => Promise<Outcome>): Promise<Outcome> => {
      // One thing at a time per file: the lanes are per verb, and two verbs of
      // one file would answer each other's question.
      const no = taken(id);
      if (no) return no;
      set(id, job);
      markOwn([id]);
      try {
        return await work();
      } finally {
        markOwn([id]);
        const j = jobsStore.get().files.get(id);
        if (j && j.phase !== "failed") set(id, null);
      }
    };
    const after = (ids: FileId[]) => {
      const i = ref.current.input;
      i.refreshIds(ids);
      i.refetchLocks();
      svc().rescan();
    };
    /** Every vault has its folder under the Helios folder, and a copy in any of them is added there. */
    const inHelios = (path: string): boolean => insideVault(path, svc().vaultPath) || insideVault(path, svc().root);
    const target = (f: VaultFile): CheckOutTarget => {
      const v = svc();
      return {
        fileId: f.id, fileName: f.name, folderId: f.folder_id, folders: v.folders ?? [], vaultId: v.vaultId,
        vaultRoot: v.vaultPath, latestSha: f.latest?.sha256 ?? null, localFile: v.states.get(f.id)?.local ?? undefined, scanReady: v.localFiles !== null,
        onDisk, holdStill,
      };
    };
    /** On disk, and the scan could not read it (another program holds it): that is not "gone". */
    const hiddenHere = async (id: FileId): Promise<boolean> => {
      const f = fileOf(id);
      const path = f ? localTarget(target(f)) : null;
      return !!path && (await onDisk(path));
    };
    /** No verb on bytes while the disk or the locks are not known. */
    const notReady = (): string | null => {
      const v = svc();
      if (v.lockByFile === null || v.locksError) return "The vault has not said who has it. Try again in a moment.";
      if (v.vaultPath && v.rootMissing) return "The Helios folder cannot be reached.";
      if (v.vaultPath && v.localFiles === null) return "Still reading the folder on this computer.";
      return null;
    };
    /**
     * Before anything writes over the copy here on somebody's behalf: the disk is
     * looked at again, nothing may be open, and nothing may be edited. `hold` then
     * says, right before the write, whether it is still those bytes.
     */
    const untouched = async (id: FileId, asSaved = false): Promise<{ no: Outcome } | { no: null; hold: (() => Promise<boolean>) | undefined }> => {
      const v = svc();
      const same = here();
      const f = fileOf(id);
      if (!f) return { no: gone };
      if (!v.vaultPath) return { no: null, hold: undefined };
      if (v.rootMissing) return { no: { ok: false, needs: "unsaved", text: "The Helios folder cannot be reached." } };
      if (!(await v.freshScan())) return { no: { ok: false, needs: "unsaved", text: "The folder on this computer could not be read just now. Try again." } };
      if (!same()) return { no: moved };
      const s = stateOf(id);
      if (!s) return { no: gone };
      if (s.saved === "unsaved" || (s.saved !== "saved" && !asSaved)) return { no: { ok: false, needs: "unsaved", text: s.saved === "unsaved" ? OPEN_HERE : "SolidWorks may hold newer changes. Check it in first, or close SolidWorks." } };
      if (hasEdits(s)) return { no: { ok: false, needs: "changed", text: s.who === "me" ? "It was edited here. Check that in, or throw it away first." : `It was edited here. Get v${f.latest?.version_num ?? ""} first.` } };
      if (s.unproven) return { no: { ok: false, needs: "unknown", text: UNKNOWN_BYTES } };
      const dest = localTarget(target(f));
      if (!dest) return { no: { ok: false, text: "Its folder is still being read. Try again in a moment." } };
      const hold = await holdStill(dest);
      if (!hold || (!s.local && !(await hold()))) return { no: { ok: false, needs: "unsaved", text: "It is on this computer but could not be read. Is it open in another program?" } };
      if (s.local && !(await bytesAre(s.local.absolutePath, s.local.sha256))) return { no: { ok: false, needs: "changed", text: "It was saved here a moment ago, so nothing was put back." } };
      return { no: null, hold };
    };
    /**
     * A check out that will put bytes here. The disk is looked at again and the
     * hold is taken BEFORE the lock is asked for: a save after this shows in it,
     * a save before this shows in the scan.
     */
    const replaceable = async (id: FileId): Promise<{ no: Outcome } | { no: null; hold?: () => Promise<boolean> }> => {
      const s0 = stateOf(id);
      if (!svc().vaultPath || !s0) return { no: null };
      const same = here();
      if (s0.local && s0.here !== "current") {
        if (!(await svc().freshScan())) return { no: { ok: false, needs: "unsaved", text: SCAN_MISSED } };
        if (!same()) return { no: moved };
        const wait = notReady();
        if (wait) return { no: { ok: false, text: wait } };
      }
      const f = fileOf(id);
      const s = stateOf(id);
      if (!f || !s) return { no: gone };
      // The bytes here are the newest: nothing is written over them.
      if (s.local && s.here === "current") return { no: null };
      if (s.local && hasEdits(s)) return { no: { ok: false, needs: "changed", text: CHANGED_HERE } };
      if (s.unproven) return { no: { ok: false, needs: "unknown", text: UNKNOWN_BYTES } };
      // Other bytes than a moment ago, and not the newest: somebody or something wrote them here just now.
      if (s.local && s0.local && s.local.sha256 !== s0.local.sha256) return { no: { ok: false, needs: "changed", text: CHANGED_HERE } };
      if (s.local && s.saved !== "saved") return { no: { ok: false, needs: "unsaved", text: OPEN_HERE } };
      const dest = localTarget(target(f));
      if (!dest) return { no: null };
      const hold = await holdStill(dest);
      if (!hold) return { no: { ok: false, needs: "unsaved", text: "It is on this computer but could not be read. Is it open in another program?" } };
      if (s.local) {
        const still = s.local.readonly === true && s.local.sizeBytes > NO_COMPARE ? await hold() : await bytesAre(s.local.absolutePath, s.local.sha256);
        if (!still) return { no: { ok: false, needs: "changed", text: CHANGED_HERE } };
      }
      return { no: null, hold };
    };
    const settleLock = async (id: FileId, held: boolean) => {
      await waitForVault((v) => v.lockByFile !== null && !v.locksError && (v.lockByFile.get(id)?.user_id === v.me) === held, 5000);
      const v = vaultStore.get();
      if (v) settleAsked(v);
    };

    /** Which rows go, looked at when their turn comes. The rest say why not. */
    type Look = (ids: readonly FileId[]) => Promise<{ go: FileId[]; held: BatchResult["outcomes"] }>;
    const split = (ids: readonly FileId[], why: (id: FileId) => string | null, kind: "failed" | "skipped"): { go: FileId[]; held: BatchResult["outcomes"] } => {
      const go: FileId[] = [];
      const held: BatchResult["outcomes"] = [];
      for (const id of ids) {
        const reason = why(id);
        if (reason === null) go.push(id);
        else held.push({ id, name: fileOf(id)?.name ?? "", kind, reason });
      }
      return { go, held };
    };
    const openOver = (id: FileId): boolean => {
      const s = stateOf(id);
      return !!s?.local && s.here !== "current" && s.saved === "unsaved";
    };

    async function run(op: BatchOp, all: readonly FileId[], opts: BatchRunOptions = {}, look?: Look): Promise<BatchResult | null> {
      if (!all.length) return null;
      const isGet = op === "getLatest";
      const lane = isGet ? lanes.get : op === "checkin" ? lanes.send : lanes.lock;
      const slot = isGet ? "get" : "write";
      const batch = () => (isGet ? ref.current.h.getBatch : ref.current.h.writeBatch);
      const answer = (r: Partial<BatchResult>): BatchResult => ({ op, total: all.length, ok: 0, aborted: false, stopped: false, status: "", outcomes: [], failedCount: 0, done: [], ...r });
      // Stopped while it waited its turn: it never starts. Only the run that is
      // really running is stopped by the batch hook.
      let cancelled = false;
      const runId = jobs.begin(op, all, () => {
        if (current.current[slot] === runId) return batch().stop();
        cancelled = true;
        jobs.update(runId, { phase: "done", progress: null, stopping: false, result: answer({ aborted: true, stopped: true }) });
      });
      const verb = op === "checkout" ? "checkout" : op === "checkin" ? "checkin" : op === "cancel" ? "giveback" : op === "delete" ? "delete" : "get";
      const work = () => lane(async () => {
        if (cancelled) return answer({ aborted: true, stopped: true });
        jobs.update(runId, { phase: "running" });
        markOwn(all);
        // A file that something else is being done to is left to that.
        const free = split(all, jobWhy, "failed");
        const ids = free.go;
        const mine = new Set(ids);
        jobs.many(ids, { verb, phase: isGet || op === "checkin" ? "running" : "asking" });
        if (op === "checkout") for (const id of ids) asked.begin(id);
        let r: BatchResult | null = null;
        let held: BatchResult["outcomes"] = [];
        let go = [...ids];
        const shas = new Map(ids.map((id) => [id, stateOf(id)?.local?.sha256]));
        const savedNow = (id: FileId): boolean => {
          const s = stateOf(id);
          return !!s?.local && s.here !== "current" && shas.get(id) !== undefined && shas.get(id) !== s.local.sha256;
        };
        try {
          if (look) ({ go, held } = await look(ids));
          else if (isGet) {
            // It may have waited behind other downloads: what was known then is old.
            const fresh = await svc().freshScan();
            const no = notReady();
            ({ go, held } = split(ids, (id) => no ?? (!fresh && stateOf(id)?.who === "me" ? "The folder on this computer could not be read just now. Try again." : openOver(id) ? OPEN_HERE : savedNow(id) ? SAVED_A_MOMENT_AGO : stateOf(id)?.unproven ? UNKNOWN_BYTES : null), "failed"));
          } else if (op === "checkout" && ids.some((id) => { const s = stateOf(id); return !!s?.local && s.here !== "current"; })) {
            // Bytes will be put over a copy here: what is open or saved by now is left alone.
            const fresh = await svc().freshScan();
            const no = notReady();
            ({ go, held } = split(ids, (id) => {
              const s = stateOf(id);
              if (!s?.local || s.here === "current") return no;
              return no ?? (!fresh ? SCAN_MISSED : openOver(id) ? OPEN_HERE : savedNow(id) ? SAVED_A_MOMENT_AGO : null);
            }, "failed"));
            for (const o of held) asked.delete(o.id);
          }
          held = [...free.held, ...held];
          if (cancelled) r = answer({ aborted: true, stopped: true });
          else if (!go.length) r = answer({});
          else {
            current.current[slot] = runId;
            r = await batch().run(op, go, opts);
          }
          if (r && held.length) r = { ...r, total: r.total + (go.length ? held.length : 0), outcomes: [...r.outcomes, ...held], failedCount: r.failedCount + held.filter((o) => o.kind === "failed").length };
        } finally {
          current.current[slot] = null;
          markOwn(all);
          // What went, what nobody answered, and what a stop cut off is settled by
          // the list. Only a plain no is dropped here.
          if (op === "checkout") {
            const no = new Set(r && !r.aborted ? r.outcomes.filter((o) => o.kind === "skipped" || isPlainNo(o.reason)).map((o) => o.id) : []);
            for (const id of ids) if (no.has(id)) asked.delete(id); else asked.answered(id);
          }
          after([...ids]);
          if (op === "checkout") {
            const took = r?.done ?? ids.filter((id) => !r?.outcomes.some((o) => o.id === id));
            await waitForVault((v) => v.lockByFile !== null && !v.locksError && took.every((id) => v.lockByFile!.get(id)?.user_id === v.me), 5000);
            const v = vaultStore.get();
            if (v) settleAsked(v);
          }
          jobs.many(ids, null);
          for (const o of r?.outcomes ?? []) if (o.kind === "failed" && mine.has(o.id)) set(o.id, { verb, phase: "failed", text: refusal(o.reason, o.name), raw: o.reason });
          jobs.update(runId, { phase: "done", progress: null, stopping: false, result: r });
        }
        return r;
      });
      // checkin and the lock lane share one batch hook: one at a time.
      return isGet ? work() : lanes.batch(work);
    }

    return {
      busy: () => anyBusy(),
      stop: (id) => jobs.stop(id),
      show: (path) => revealInExplorer(path),
      openPart: (path, name) => openInSolidWorks(path, name),

      checkOut: (id, mode = "replace") => {
        const same = here();
        return doing(id, { verb: "checkout", phase: "asking" }, () => lanes.lock(async () => {
          if (!same()) return moved;
          if (!fileOf(id)) return gone;
          const wait = notReady();
          if (wait) return { ok: false, text: wait };
          asked.begin(id);
          let sent = false;
          try {
            const look = mode === "replace" ? await replaceable(id) : { no: null };
            if (look.no) {
              // An edit is a question the view asks; the rest is said on the object.
              if (look.no.needs !== "changed") set(id, { verb: "checkout", phase: "failed", text: look.no.text });
              return look.no;
            }
            if (!same()) return moved;
            const f = fileOf(id);
            if (!f) return gone;
            const hold = look.hold;
            sent = true;
            const r = await ref.current.h.checkOut.run({ ...target(f), stillOk: hold }, mode);
            if (!r.ok && (r.stage === "download" ? r.rolledBack === true : r.stage === "disk" || !unclear(r.error))) asked.delete(id);
            else asked.answered(id);
            after([id]);
            if (!r.ok) {
              const race = r.stage === "lock" && /already checked out/i.test(r.error);
              const savedHere = r.stage === "download" && !!r.rolledBack && !!hold && !(await hold());
              const text = savedHere ? CHANGED_HERE
                : r.stage === "download"
                ? r.rolledBack && heldOpen(r.error) ? `It was not checked out: the older copy here could not be replaced. ${openElsewhere(f.name, "check it out again")}`
                : r.rolledBack ? "The newest version did not arrive, so it was not checked out." : "The newest version did not arrive and the check out could not be undone. It is still yours: give it back under More."
                : race || r.stage === "disk" ? refusal(r.error, f.name)
                : unclear(r.error) ? "No answer from the server. If it went through it shows as yours; nothing was changed here."
                : `Not checked out. ${refusal(r.error, f.name)}`;
              set(id, { verb: "checkout", phase: "failed", text, raw: r.error });
              return { ok: false, text, race, ...(savedHere ? { needs: "changed" as const } : {}) };
            }
            if (mode === "keep") ref.current.input.onKept(id);
            await settleLock(id, true);
            return { ok: true, text: mode === "keep" ? "Checked out. Your copy was kept." : "Checked out." };
          } finally {
            if (sent) asked.answered(id);
            else asked.delete(id);
          }
        }));
      },
      checkOutMany: (ids) => run("checkout", ids),

      checkIn: (id, note, o = {}) => {
        const same = here();
        return doing(id, { verb: "checkin", phase: "running", text: "Looking at the file" }, () => lanes.send(async () => {
        if (!same()) return moved;
        if (!fileOf(id)) return gone;
        const v = svc();
        let f = fileOf(id)!;
        const rel = relKey(f, v.folders ?? []);
        const same0 = stateOf(id);
        // Solver output is refused before the read: a result file can be a GB.
        if (isAnsysSolverOutput(rel) && same0 && hasEdits(same0)) return { ok: false, text: "Solver output. The vault does not store it. Zip it first." };
        if (v.vaultPath) {
          const fresh = await v.freshScan();
          if (!same()) return moved;
          const s = stateOf(id);
          if (!fileOf(id)) return gone;
          f = fileOf(id)!;
          const saved = fresh ? (s?.saved ?? "unknown") : "unknown";
          if (o.expectUnchanged && (!s || hasEdits(s))) return { ok: false, needs: "changed", text: "It was saved here a moment ago. Say what changed, then check it in." };
          if (saved !== "saved" && !o.asSaved) return { ok: false, needs: "unsaved", text: saved === "unsaved" ? "It is open and may not be saved." : "SolidWorks may hold newer changes." };
        }
        const wasDraft = isDraft(f);
        const t = { ...target(f), latestVersionId: f.latest_version_id, draft: wasDraft };
        const path = checkInCandidate(t);
        if (!path) return { ok: false, text: v.vaultPath ? "Its folder is still being read. Try again in a moment." : "There is no copy on this computer to check in." };
        // The bytes here are the newest version: nothing has to travel.
        let sent: CheckInOutcome | null = null;
        if (!o.force && f.latest && stateOf(id)?.local?.sha256.toLowerCase() === f.latest.sha256.toLowerCase()) {
          const latest = f.latest;
          set(id, { verb: "checkin", phase: "running", text: "Checking" });
          const mtime = await mtimeOf(path);
          const now = await sha256Of(path).catch(() => null);
          if (!same()) return moved;
          if (now === latest.sha256.toLowerCase()) sent = await ref.current.h.checkIn.sendSame(t, { path, mtime }, latest, note);
        }
        if (!sent) {
          let src: CheckInSource;
          set(id, { verb: "checkin", phase: "running", text: "Reading" });
          try {
            src = await readForCheckIn(path, true);
            if (!same()) return moved;
          } catch {
            const text = "Could not read it. Is it open in another program?";
            set(id, { verb: "checkin", phase: "failed", text });
            return { ok: false, text };
          }
          if (o.expectUnchanged && f.latest && (await hexOf(src.bytes)) !== f.latest.sha256.toLowerCase()) {
            set(id, null);
            return { ok: false, needs: "changed", text: "It was saved here a moment ago. Say what changed, then check it in." };
          }
          // Without a base the server cannot refuse it. The person is asked, with the newest version named.
          const sha = !o.force && f.latest && !wasDraft && v.vaultId ? await hexOf(src.bytes) : null; if (sha !== null && v.vaultId && sha !== f.latest?.sha256.toLowerCase()) {
            const base = (await loadLedger(v.vaultId)).entries[rel];
            if (!same()) return moved;
            if (!base?.sha256 || base.deletedAt || base.sha256.toLowerCase() === sha) {
              set(id, null);
              return { ok: false, needs: "stale", text: NO_BASE };
            }
          }
          set(id, { verb: "checkin", phase: "running", text: `Sending ${sizeText(src.bytes.byteLength)}` });
          sent = await ref.current.h.checkIn.send(t, src, note, o.force, o.over ?? null);
        }
        const r = sent;
        after([id]);
        if (r.kind === "stale") {
          set(id, null);
          return { ok: false, needs: "stale", text: refusal(r.message, f.name) };
        }
        if (r.kind === "failed") {
          const text = unclear(r.message)
            ? "No answer from the server, so it may or may not have gone. Your note is kept. Look again before you send it twice."
            : `Not checked in. ${refusal(r.message, f.name)}${stateOf(id)?.who === "me" ? " The lock is still yours and your note is kept." : " Your note is kept."}`;
          set(id, { verb: "checkin", phase: "failed", text, raw: r.message ?? undefined });
          return { ok: false, text, raw: r.message ?? undefined };
        }
        await settleLock(id, false);
        set(id, null);
        const again = r.savedAgain ? " It was saved again meanwhile: the newer edit is still here, not checked out." : "";
        // The same bytes as the draft: no new version is made, and the file is everyone's from now on.
        if (r.unchanged && wasDraft) return { ok: true, published: true, text: `Checked in as v${r.version.version_num}. Everyone sees it now.${note ? " The vault kept no note with it." : ""}${again}` };
        if (r.unchanged) return { ok: true, text: `Nothing changed. Given back.${again}` };
        return { ok: true, text: `Checked in v${r.version.version_num}.${again}`, version: r.savedAgain ? undefined : r.version };
        }));
      },
      // Unchanged ones are in the list on purpose: they are given back, and an unchanged draft becomes v1.
      checkInMany: (ids, note, o = {}) => run("checkin", ids, { comment: note || null, includeUnchangedMine: true, expectUnchanged: o.unchanged, needBase: true }, async (all) => {
        // Looked at when its turn comes: behind a long run the file may have been opened meanwhile.
        const fresh = await svc().freshScan();
        return split(all, (id) => {
          const s = stateOf(id);
          const back = o.unchanged?.has(id) === true;
          if (back && fresh && s && hasEdits(s)) return SAVED_A_MOMENT_AGO;
          // One that is only given back goes on a tick while nobody knows, never while it is open.
          if ((back ? fresh && s?.saved === "unknown" : true) && o.asSaved?.has(id)) return null;
          if (fresh && s?.saved === "saved") return null;
          return fresh ? "It is open now and may not be saved." : "The folder could not be read just now.";
        }, "skipped");
      }),

      giveBack: (id, o = {}) => {
        const same = here();
        return doing(id, { verb: "giveback", phase: "asking" }, () => lanes.lock(async () => {
        if (!same()) return moved;
        if (!fileOf(id)) return gone;
        const v = svc();
        // The drive may have gone between the button and here: unknown counts as unsaved.
        if (v.vaultPath && v.rootMissing) return { ok: false, needs: "unsaved", text: "The Helios folder cannot be reached." };
        let hold: (() => Promise<boolean>) | null = null;
        if (v.vaultPath) {
          const fresh = await v.freshScan();
          if (!same()) return moved;
          const s = stateOf(id);
          if (!fresh || !s || s.saved === "unsaved" || (s.saved !== "saved" && !o.asSaved)) return { ok: false, needs: "unsaved", text: s?.saved === "unsaved" ? "It is open and may not be saved." : "SolidWorks may hold newer changes." };
          if (hasEdits(s)) return { ok: false, needs: "changed", text: "It was edited here. Check it in, or throw the changes away." };
          if (s.local) {
            hold = await holdStill(s.local.absolutePath);
            if (!hold || !(await bytesAre(s.local.absolutePath, s.local.sha256))) return { ok: false, needs: "changed", text: "It was saved here a moment ago. Check it in, or throw the changes away." };
          } else if (await hiddenHere(id)) return { ok: false, needs: "unsaved", text: UNREADABLE };
        }
        if (!same()) return moved;
        const s = stateOf(id);
        const f = fileOf(id);
        if (!f) return gone;
        // Only the lock goes. The bytes are already the vault's, or an older copy
        // that a Get brings up to date, not giving something back.
        const r = await ref.current.h.undo.run({ ...target(f), vaultRoot: null });
        if (r.kind !== "not-released" && s?.local && hold) {
          // Saved again in that moment: it stays writable, so it shows as an edit.
          if (await hold()) {
            if ((await setReadonly(s.local.absolutePath, true)) === false) toast(NOT_PROTECTED(f.name), "error");
            flipSwReadonly(s.local.absolutePath, true, { reason: "cancel" });
            if (s.here === "current") recordLedger(target(f), f.latest?.sha256);
          }
        }
        after([id]);
        if (r.kind === "not-released") {
          const text = unclear(r.error) ? "No answer from the server. If it was given back, it shows so in a moment." : `Not given back. ${refusal(r.error, f.name)}`;
          set(id, { verb: "giveback", phase: "failed", text, raw: r.error ?? undefined });
          return { ok: false, text };
        }
        await settleLock(id, false);
        set(id, null);
        return { ok: true, text: "Given back." };
        }));
      },

      giveBackMany: async (ids) => {
        const same = here();
        let ok = 0;
        let text: string | null = null;
        const no = (id: FileId, why: string) => { text ??= named(fileOf(id)?.name ?? "One", why); };
        const go = ids.filter((id) => { const t = taken(id); if (t) no(id, t.text); return !t; });
        jobs.many(go, { verb: "giveback", phase: "asking" });
        markOwn(go);
        const failed = new Set<FileId>();
        const back = new Set<FileId>();
        await lanes.lock(async () => {
          if (!same()) return;
          const v = svc();
          // The drive may have gone between the button and here: unknown counts as unsaved.
          if (v.vaultPath && v.rootMissing) { text = "The Helios folder cannot be reached."; return; }
          // One look at the folder for all of them. What each holds is asked of the disk again below.
          const fresh = v.vaultPath ? await v.freshScan() : true;
          if (!same()) return;
          await runPool(go, TRANSFER_CONCURRENCY, async (id) => {
            if (!same()) return;
            const f = fileOf(id);
            if (!f) return no(id, gone.text);
            const s = stateOf(id);
            let hold: (() => Promise<boolean>) | null = null;
            if (v.vaultPath) {
              if (!fresh || !s || s.saved !== "saved") return no(id, "SolidWorks may hold newer changes.");
              if (hasEdits(s)) return no(id, "It was edited here. Check it in, or throw the changes away.");
              if (s.local) {
                hold = await holdStill(s.local.absolutePath);
                if (!hold || !(await bytesAre(s.local.absolutePath, s.local.sha256))) return no(id, "It was saved here a moment ago. Check it in, or throw the changes away.");
              } else if (await hiddenHere(id)) return no(id, UNREADABLE);
            }
            if (!same()) return;
            let error: string | undefined;
            const r = await ref.current.h.releaseLock.run(id, (e) => { error = e.message; });
            if (!r) {
              const why = unclear(error) ? "No answer from the server. If it was given back, it shows so in a moment." : `Not given back. ${refusal(error, f.name)}`;
              failed.add(id);
              set(id, { verb: "giveback", phase: "failed", text: why, raw: error });
              return no(id, why);
            }
            ok++;
            back.add(id);
            // Saved again in that moment: it stays writable, so it shows as an edit.
            if (s?.local && hold && (await hold())) {
              if ((await setReadonly(s.local.absolutePath, true)) === false) no(id, NOT_PROTECTED(f.name));
              flipSwReadonly(s.local.absolutePath, true, { reason: "cancel" });
              if (s.here === "current") recordLedger(target(f), f.latest?.sha256);
            }
          });
          after([...go]);
          if (back.size) await waitForVault((x) => x.lockByFile !== null && !x.locksError && [...back].every((id) => x.lockByFile!.get(id)?.user_id !== x.me), 5000);
          const now = vaultStore.get();
          if (now) settleAsked(now);
        }).finally(() => {
          markOwn(go);
          jobs.many(go.filter((id) => !failed.has(id)), null);
        });
        return { ok, text };
      },

      throwAway: (id, o = {}) => {
        const same = here();
        return doing(id, { verb: "throwaway", phase: "asking" }, () => lanes.lock(async () => {
          if (!same()) return moved;
          if (!fileOf(id)) return gone;
          const wait = notReady();
          if (wait) return { ok: false, text: wait };
          const v = svc();
          if (v.vaultPath && !(await v.freshScan())) return { ok: false, text: "The folder on this computer could not be read just now, so nothing was thrown away. Try again." };
          if (!same()) return moved;
          const f = fileOf(id);
          const s = stateOf(id);
          if (!f || !s) return gone;
          if (!o.restoreOnly && s.who !== "me") return { ok: false, text: "You no longer have it checked out." };
          // What was agreed to is the copy that was on screen.
          if (o.seen !== undefined && (s.local?.sha256 ?? null) !== o.seen) return { ok: false, needs: "changed", text: "It was saved here again a moment ago, so nothing was thrown away. Look again first." };
          // The last look: what was agreed to is what is replaced, also if it is saved while the bytes come.
          const dest = localTarget(target(f));
          const hold = dest ? await holdStill(dest) : undefined;
          if (hold === null) return { ok: false, text: "The copy here could not be looked at, so nothing was thrown away. Is it open in another program?" };
          if (s.local && s.local.sizeBytes <= NO_COMPARE && !(await bytesAre(s.local.absolutePath, s.local.sha256))) return { ok: false, needs: "changed", text: "It was saved here again a moment ago, so nothing was thrown away. Look again first." };
          if (dest && !s.local && (await onDisk(dest))) return { ok: false, text: "It is on this computer but could not be read, so nothing was thrown away. Is it open in another program?" };
          if (!same()) return moved;
          // A fresh target without the local sha: the bytes are replaced even if
          // the last scan believed they were equal.
          const r = await ref.current.h.undo.run({ ...target(f), localFile: undefined }, { released: o.restoreOnly, stillOk: hold });
          after([id]);
          if (r.kind === "not-released") {
            const text = refusal(r.error, f.name);
            set(id, { verb: "throwaway", phase: "failed", text });
            return { ok: false, text };
          }
          if (r.kind === "not-restored") {
            const text = hold && !(await hold()) ? "It is no longer checked out. It was saved here while the vault's copy came, so your newer edit was left as it is." : `It is no longer checked out, but the vault's copy did not arrive (${refusal(r.error)}). Your edit is still on this computer.`;
            set(id, { verb: "throwaway", phase: "failed", text });
            return { ok: false, text, restoreOnly: true };
          }
          await settleLock(id, false);
          set(id, null);
          return { ok: true, text: r.kind === "released-only" ? "Given back. The copy here was left as it is." : `Put back v${f.latest?.version_num ?? ""}.` };
        }));
      },
      discardDraft: (id) => {
        const same = here();
        return doing(id, { verb: "throwaway", phase: "asking" }, () => lanes.lock(async () => {
          if (!same()) return moved;
          const f = fileOf(id);
          if (!f) return gone;
          // Published in the meantime: it is everyone's now.
          if (stateOf(id)?.draft === false) return { ok: false, text: "It was checked in meanwhile, so it stays." };
          const ok = await ref.current.h.deleteFile.run(id);
          after([id]);
          ref.current.input.refetchDeleted();
          if (!ok) return { ok: false, text: refusal(ref.current.h.deleteFile.errorRef.current?.message, f.name) };
          recordBreadcrumb("action", `vault: discard draft ${f.name}`);
          return { ok: true, text: "Removed from the vault. The copy on this computer stays." };
        }));
      },

      get: (ids) => run("getLatest", ids),

      // The dialog is asked outside the lane: every other Get would wait on it.
      openCopy: async (file, v) => {
        const [stem, ext] = splitName(file.name);
        const picked = await saveDialog({ defaultPath: `${stem} v${v.version_num}${ext}` });
        if (!picked) return { ok: false, cancelled: true, text: "" };
        if (inHelios(picked)) return { ok: false, text: "Choose a place outside the Helios folder, or it would be added to the vault." };
        return lanes.get(async () => {
          const r = await ref.current.h.get.toPath(v.sha256, picked);
          if (r.kind !== "done") return { ok: false, text: r.kind === "failed" ? `v${v.version_num} of ${file.name} was not saved. ${refusal(r.error)}` : "It did not arrive." };
          void revealInExplorer(picked);
          return { ok: true, text: `v${v.version_num} of ${file.name} saved as ${picked.split(/[\\/]/).pop()}.` };
        });
      },

      getVersion: async (id, version, o = {}) => {
        const asked0 = fileOf(id);
        if (!asked0) return gone;
        const same = here();
        let picked: string | null = null;
        if (o.mine === "keep") {
          const [stem, ext] = splitName(asked0.name);
          picked = await saveDialog({ defaultPath: `${stem} mine${ext}`, title: "Keep your edited copy as" });
          if (!picked) return { ok: false, cancelled: true, text: "" };
          if (!same()) return moved;
          if (inHelios(picked)) return { ok: false, text: "Choose a place outside the Helios folder, or it would be added to the vault." };
        }
        return lanes.get(() => doing(id, { verb: "get", phase: "running" }, async () => {
          if (!same()) return moved;
          // Read again: a newer version or a save may have landed while the dialog was open.
          const wait = notReady();
          if (wait) return { ok: false, text: wait };
          if (!svc().vaultPath) return { ok: false, text: "No Helios folder is chosen on this computer." };
          let hold: (() => Promise<boolean>) | undefined;
          if (o.mine) {
            const fresh = await svc().freshScan();
            if (!same()) return moved;
            const s = stateOf(id);
            if (!fileOf(id) || !s?.local) return gone;
            if (!fresh) return { ok: false, needs: "unsaved", text: "The copy here could not be looked at just now, so nothing was replaced. Try again." };
            if (s.draft) return { ok: false, text: "It was never checked in, so there is no version to get." };
            if (s.saved === "unsaved" || (s.saved !== "saved" && !o.asSaved)) return { ok: false, needs: "unsaved", text: s.saved === "unsaved" ? "It is open here and may hold changes that are not saved. Save and close it first, or they would be in neither copy." : "SolidWorks may hold newer changes. Save and close it there first." };
            // What was agreed to is the copy that was on screen.
            if (o.seen !== undefined && s.local.sha256 !== o.seen) return { ok: false, needs: "changed", text: "It was saved here again a moment ago, so nothing was replaced. Look again first." };
            const held = await holdStill(s.local.absolutePath);
            if (!held) return { ok: false, text: "The copy here could not be read, so nothing was replaced. Is it open in another program?" };
            if (s.local.sizeBytes <= NO_COMPARE && !(await bytesAre(s.local.absolutePath, s.local.sha256))) return { ok: false, needs: "changed", text: "It was saved here a moment ago, so nothing was replaced. Look again first." };
            hold = held;
            if (picked) {
              try {
                await writeFile(picked, await readFile(s.local.absolutePath));
              } catch (e) {
                return { ok: false, text: "Your copy could not be written there, so nothing was replaced.", raw: e instanceof Error ? e.message : String(e) };
              }
            }
          } else {
            const look = await untouched(id, o.asSaved);
            if (look.no) return look.no;
            hold = look.hold;
          }
          const f = fileOf(id);
          const want = version ?? f?.latest;
          if (!f || !want || !same()) return gone;
          const mine = stateOf(id)?.who === "me";
          // A base that is not the newest would have its check in refused, or read as two versions.
          if (mine && want.id !== f.latest_version_id) return { ok: false, text: `You have it checked out. Put v${want.version_num} back, or save a copy of it.` };
          const r = await ref.current.h.get.toVault(target(f), want.sha256, hold);
          const at = picked ? ` Your copy is ${picked}.` : "";
          if (r.kind !== "done") {
            after([id]);
            const error = r.kind === "failed" ? r.error : null;
            const n = `v${want.version_num}`;
            const because = error ? ` ${refusal(error, f.name).replace(/\.?$/, ".")}` : "";
            const why = hold && !(await hold()) ? "The file was saved here meanwhile, so it was left as it is."
              : heldOpen(error) ? `${n} was not put here. ${openElsewhere(f.name, `get ${n}`)} The copy here is as it was.`
              : `${n} did not arrive.${because} The copy here is as it was.`;
            return { ok: false, text: `${why}${at}`, ...(error ? { raw: error } : {}) };
          }
          if (mine) await setReadonly(r.dest, false);
          else flipSwReadonly(r.dest, true, { reason: "cancel" });
          after([id]);
          recordBreadcrumb("action", `vault: get v${want.version_num} ${f.name}`);
          return { ok: true, text: `v${want.version_num} of ${f.name} is here.${mine ? " It is still checked out to you." : ""}${at}` };
        }));
      },

      takeBack: (id, made) => {
        const same = here();
        return doing(id, { verb: "takeback", phase: "asking" }, () => lanes.lock(async () => {
          if (!same()) return moved;
          const f = fileOf(id);
          const s = stateOf(id);
          if (!f || !s) return gone;
          const wait = notReady();
          if (wait) return { ok: false, text: wait };
          if (s.who !== "nobody" || f.latest_version_id !== made.id) return { ok: false, text: "Somebody has moved on from it. Put a version back instead." };
          if (s.local && s.local.sha256.toLowerCase() !== made.sha256.toLowerCase()) return { ok: false, text: "The copy here is not the one that was checked in." };
          asked.begin(id);
          try {
            const r = await ref.current.h.checkOut.run(target(f), "keep");
            if (!r.ok && !unclear(r.error)) asked.delete(id);
            else asked.answered(id);
            after([id]);
            if (!r.ok) return { ok: false, text: refusal(r.error, f.name) };
            await settleLock(id, true);
            return { ok: true, text: `Yours again. v${made.version_num} stays in the history.` };
          } finally {
            asked.answered(id);
          }
        }));
      },

      putVersionBack: (id, versionId, num) => {
        const same = here();
        return doing(id, { verb: "putback", phase: "asking" }, () => lanes.lock(async () => {
        if (!same()) return moved;
        const s = stateOf(id);
        if (!fileOf(id) || !s) return gone;
        if (s.who === "other") return { ok: false, text: "Somebody else has it checked out." };
        const look = await untouched(id);
        if (look.no) return look.no;
        const f = fileOf(id);
        if (!f || !same()) return moved;
        const held = stateOf(id)?.who;
        if (held === "other") return { ok: false, text: "Somebody else has it checked out." };
        const hereNow = stateOf(id)?.here;
        const before = f.latest_version_id;
        let took = false;
        set(id, { verb: "putback", phase: "asking" });
        asked.begin(id);
        // Its own lock is gone again at the end, unless nothing answered or the give back failed.
        let left0 = held !== "me";
        try {
          if (held !== "me") {
            const l = await ref.current.h.acquire.run(id);
            if (!l) {
              const why = ref.current.h.acquire.errorRef.current?.message;
              left0 = unclear(why);
              const text = refusal(why, f.name);
              set(id, { verb: "putback", phase: "failed", text });
              return { ok: false, text };
            }
            took = true;
          }
          const r = await ref.current.h.restoreVersion.run(id, versionId);
          if (!r) {
            if (took) left0 = !(await ref.current.h.releaseLock.run(id));
            const text = refusal(ref.current.h.restoreVersion.errorRef.current?.message, f.name);
            after([id]);
            set(id, { verb: "putback", phase: "failed", text });
            return { ok: false, text };
          }
          left0 = false;
          let left = "";
          if (r.sha256 && hereNow !== "notHere" && svc().vaultPath) {
            const g = await ref.current.h.get.toVault(target(f), r.sha256, look.hold);
            const dest = g.kind === "done" ? g.dest : null;
            if (dest) flipSwReadonly(dest, true, { reason: "cancel" });
            else left = look.hold && !(await look.hold()) ? " The copy here was saved meanwhile, so it was left as it is." : " Its bytes did not arrive here: get it.";
          }
          after([id]);
          await settleLock(id, false);
          set(id, null);
          recordBreadcrumb("action", `vault: put v${num} back ${f.name}`);
          if (r.id === before) return { ok: true, text: `v${num} is what the vault already has. Nothing was written.${left}` };
          return { ok: true, text: `v${num} put back as v${r.version_num}.${left}`, version: r };
        } finally {
          if (left0) asked.answered(id);
          else asked.delete(id);
        }
        }));
      },

      setRevision: (id, n, seen) => lanes.misc(async () => {
        const f = fileOf(id);
        if (!f) return gone;
        if (seen !== undefined && f.latest_version_id !== seen) return { ok: false, needs: "changed", text: `v${f.latest?.version_num ?? ""} was checked in meanwhile, so no number was set. Look at it first.` };
        const r = await ref.current.h.setRevision.run(id, n);
        ref.current.input.refreshIds([id]);
        if (!r) return { ok: false, text: refusal(ref.current.h.setRevision.errorRef.current?.message, f.name) };
        recordBreadcrumb("action", `vault: set revision ${f.name}`);
        return { ok: true, text: `Revision ${r.revision} set on v${r.version_num}.`, version: r };
      }),

      release: (lock, reason) => lanes.misc(async () => {
        const ok = await ref.current.h.forceUnlock.run(lock.id, lock.file_id, reason);
        ref.current.input.refetchLocks();
        if (!ok) return { ok: false, text: refusal(ref.current.h.forceUnlock.errorRef.current?.message) };
        recordBreadcrumb("action", "vault: release lock");
        await settleOther(lock.file_id);
        return { ok: true, text: "The lock was released. They are not told by Helios." };
      }),

      deleteFiles: async (ids) => {
        // It may wait behind other runs: what was agreed to is what is deleted.
        const then = new Map(ids.map((id) => [id, { f: fileOf(id), s: stateOf(id) }]));
        const result = await run("delete", ids, {}, async (all) => {
          const fresh = svc().vaultPath && !svc().rootMissing ? await svc().freshScan() : true;
          const wait = svc().lockByFile === null || svc().locksError ? "The vault has not said who has it. Try again in a moment." : null;
          return split(all, (id) => {
            const was = then.get(id);
            const f = fileOf(id), s = stateOf(id);
            if (!f || !s) return "It is not in the vault anymore.";
            if (wait) return wait;
            if (was?.f && f.latest_version_id !== was.f.latest_version_id) return `v${f.latest?.version_num ?? ""} was checked in meanwhile.`;
            if (s.who === "other" && s.lock?.user_id !== was?.s?.lock?.user_id) return `${svc().nameOf(s.lock!.user_id)} took it meanwhile.`;
            if (!fresh) return SCAN_MISSED.replace("replaced", "deleted");
            if (hasEdits(s) && !(was?.s && hasEdits(was.s) && was.s.local?.sha256 === s.local?.sha256)) return "It was saved here meanwhile.";
            return null;
          }, "failed");
        });
        ref.current.input.refetchDeleted();
        return { done: result?.done ?? [], result };
      },
      deleteFolder: (id, seen) => lanes.misc(async () => {
        markOwn([`folder:${id}`, ...filesUnder(id, svc().files ?? [], svc().folders ?? []).map((f) => f.id)]);
        const busy = filesUnder(id, svc().files ?? [], svc().folders ?? []).find((f) => jobWhy(f.id));
        if (busy) return { ok: false, text: `${busy.name}: ${jobWhy(busy.id)!.toLowerCase()}. Wait for that first.` };
        const r = await ref.current.h.deleteFolder.runReviewed(id, { ...seen, me: svc().me });
        ref.current.input.refetchFolders();
        ref.current.input.refetchDeleted();
        svc().refresh();
        if (typeof r === "object") return { ok: false, text: "More is in the folder now. Nothing was deleted.", now: r };
        return r === "done" ? { ok: true, text: "Moved to Deleted." } : { ok: false, text: refusal(ref.current.h.deleteFolder.errorRef.current?.message) };
      }),
      restoreFiles: (ids) => lanes.misc(() => putFilesBack(ids)),
      restoreFolder: (id) => lanes.misc(async () => {
        markOwn([`folder:${id}`, ...(svc().deletedFiles ?? []).filter((f) => f.folder_id === id).map((f) => f.id)]);
        const ok = await ref.current.h.restoreFolder.run(id);
        ref.current.input.refetchFolders();
        ref.current.input.refetchDeleted();
        svc().refresh();
        return ok ? { ok: true, text: "Put back." } : { ok: false, text: refusal(ref.current.h.restoreFolder.errorRef.current?.message) };
      }),
      restoreFolderOnly: (id) => lanes.misc(async () => {
        const dirs = svc().deletedFolders ?? [];
        const top = dirs.find((f) => f.id === id);
        // What went with it in the same delete. A file deleted on its own before is not part of it.
        const under = new Set([id]);
        for (let n = 0; n !== under.size; ) {
          n = under.size;
          for (const f of dirs) if (f.parent_id && under.has(f.parent_id) && f.delete_batch === top?.delete_batch) under.add(f.id);
        }
        const files = (svc().deletedFiles ?? []).filter((f) => f.folder_id && under.has(f.folder_id) && f.delete_batch === top?.delete_batch).map((f) => f.id);
        markOwn([...[...under].map((x) => `folder:${x}`), ...files]);
        const r = await ref.current.h.restoreFolder.runOnly(id);
        if (r === "missing") {
          // An older server: a file brings the folders it was in back itself.
          const name = top?.name ?? "The folder";
          if (!files.length) return { ok: false, text: "This server can only put the whole delete back.", say: `${name} holds no files, so it cannot come back alone. Put the whole delete back.` };
          const got = await putFilesBack(files);
          ref.current.input.refetchFolders();
          const all = got.done.length === files.length;
          const n = files.length === 1 ? "the file" : `the ${files.length.toLocaleString("en-US")} files`;
          return all
            ? { ok: true, text: "Put back.", say: `Put ${n} of ${name} back, not checked out.` }
            : { ok: false, text: got.failed[0]?.why ?? "Stopped.", say: `Put ${got.done.length} of ${n} of ${name} back. ${got.failed[0]?.why ?? "It was stopped."}` };
        }
        ref.current.input.refetchFolders();
        ref.current.input.refetchDeleted();
        svc().refresh();
        return r === "done" ? { ok: true, text: "Put back." } : { ok: false, text: refusal(ref.current.h.restoreFolder.errorRef.current?.message) };
      }),

      move: (ids, to, o = {}) => lanes.misc(async () => {
        const v = svc();
        markOwn(ids);
        const moved: { id: FileId; from: FolderId | null }[] = [];
        const failed: { id: FileId; why: string }[] = [];
        const left: FileId[] = [];
        for (const id of ids) {
          if (o.vaultId !== undefined && vaultStore.get()?.vaultId !== o.vaultId) {
            failed.push({ id, why: "another vault is open" });
            continue;
          }
          const f = fileOf(id);
          if (!f) {
            failed.push({ id, why: "it is not in the vault anymore" });
            continue;
          }
          if (o.onlyFrom !== undefined && f.folder_id !== o.onlyFrom) {
            failed.push({ id, why: "it was moved since" });
            continue;
          }
          const busy = jobWhy(id);
          if (busy) {
            failed.push({ id, why: busy });
            continue;
          }
          if (f.folder_id === to) continue;
          // Under somebody's hands the path of what they have open would change.
          const st = stateOf(id);
          if (!st || st.who === "asking" || svc().locksError) {
            failed.push({ id, why: "the vault has not said who has it" });
            continue;
          }
          if (st.who === "other" && st.lock) {
            failed.push({ id, why: `${svc().nameOf(st.lock.user_id)} has it checked out` });
            continue;
          }
          const from = f.folder_id;
          const ok = await ref.current.h.moveFile.run(f, to, { vaultRoot: v.vaultPath, folders: v.folders ?? [], vaultId: v.vaultId });
          if (!ok) {
            failed.push({ id, why: refusal(ref.current.h.moveFile.errorRef.current?.message) });
            continue;
          }
          moved.push({ id, from });
          if (ref.current.h.moveFile.leftRef.current) left.push(id);
        }
        ref.current.input.refreshIds([...ids]);
        svc().rescan();
        return { moved, failed, left };
      }),

      newFolder: (name, parent) => { const same = here(); return lanes.misc(async () => {
        if (!same()) return moved;
        const v = svc();
        const n = name.trim();
        if (!n) return { ok: false, text: "A folder needs a name." };
        const bad = nameProblem(n) ? "A name cannot hold / or \\." : duplicateProblem("folder", n, parent, v.folders ?? [], v.files ?? []);
        if (bad) return { ok: false, text: bad };
        if (!v.vaultId) return gone;
        const r = await ref.current.h.createFolder.run(v.vaultId, n, parent);
        if (r) markOwn([`folder:${r.id}`]);
        ref.current.input.refetchFolders();
        return r ? { ok: true, text: `${n} was made.`, made: r.id } : { ok: false, text: refusal(ref.current.h.createFolder.errorRef.current?.message) };
      }); },

      newVault: (name) => lanes.misc(async () => {
        const r = await ref.current.h.createVault.run(name.trim());
        if (!r) return { ok: false, text: refusal(ref.current.h.createVault.errorRef.current?.message) };
        svc().refetchVaults();
        svc().setVault(r.id);
        return { ok: true, text: `${r.name} was made.` };
      }),
      setSpotlight: (id) => lanes.misc(async () => {
        const v = svc();
        if (!v.vaultId) return gone;
        const ok = await ref.current.h.setSpotlight.run(v.vaultId, id);
        v.refetchVaults();
        return ok ? { ok: true, text: "Set." } : { ok: false, text: refusal(ref.current.h.setSpotlight.errorRef.current?.message) };
      }),

      addLocal: (files) => { const same = here(); return lanes.misc(async () => {
        const v = svc();
        const failed: { name: string; why: string }[] = [];
        let added = 0;
        let declined = 0;
        const back: AddedBack[] = [];
        if (!v.vaultId) return { added, failed, declined, back };
        // It waited, and another vault is open now: these files are not its.
        if (!same()) { for (const f of files) failed.push({ name: f.basename, why: "Another vault was opened meanwhile. It was not added." }); return { added, failed, declined, back }; }
        const runId = jobs.begin("add", files.map((f) => `local:${f.relativePath}`));
        const cache: FolderLookupCache = new Map();
        for (let i = 0; i < files.length; i++) {
          const f = files[i]!;
          jobs.update(runId, { phase: "running", progress: { verb: "Adding", done: i, total: files.length, current: f.basename } });
          // Adding the copy of a deleted file brings the old row back for everyone.
          const now = svc();
          if (now.deletedFiles === null || now.deletedFolders === null) { failed.push({ name: f.basename, why: "What is in Deleted has not been read yet. Try again in a moment." }); continue; }
          const was = deletedByPath(now.deletedFiles, [...(now.folders ?? []), ...now.deletedFolders]).has(normalizePathForCompare(f.relativePath));
          if (was) { failed.push({ name: f.basename, why: "It stands in Deleted, with its history. Put it back there, and your copy is an edit of it." }); continue; }
          const r = await ref.current.h.addLocal.run(v.vaultId, f, undefined, "user", cache);
          if (!r.ok && /you chose not to/i.test(r.error ?? "")) declined++;
          else if (!r.ok) failed.push({ name: f.basename, why: refusal(r.error) });
          else if (r.alreadyExisted) back.push({ name: f.basename, num: r.existing?.versionNum ?? null, same: r.existing?.same ?? null, was, mine: r.lockAcquired });
          else if (r.lockAcquired) added++;
          else failed.push({ name: f.basename, why: "It is in the vault already and somebody else has it." });
        }
        jobs.update(runId, { phase: "done", progress: null });
        ref.current.input.refetchAfterAdd();
        return { added, failed, declined, back };
      }); },
    };

    async function settleOther(id: FileId) {
      await waitForVault((v) => v.lockByFile !== null && !v.locksError && !v.lockByFile.has(id), 5000);
    }
  }, [lanes]);
}

const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "").normalize("NFC").toLowerCase();
export function insideVault(path: string, vaultPath: string | null): boolean {
  return !!vaultPath && (norm(path) + "/").startsWith(norm(vaultPath) + "/");
}

async function hexOf(bytes: ArrayBuffer): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The server said no. Everything else (nothing answered, the lock could not be given back) may have left one. */
const isPlainNo = (reason: string): boolean => !unclear(reason) && !/still checked out to you|couldn't be released|couldn't take the checkout/i.test(reason);

/** `Checked in 2. 1 gave back nothing new.` in plain words. */
export function runText(r: Run): string {
  const res = r.result;
  const words: Record<string, [string, string]> = {
    checkout: ["Checked out", "check out"], checkin: ["Checked in", "check in"], cancel: ["Gave back", "give back"], getLatest: ["Got", "get"], delete: ["Deleted", "delete"], add: ["Added", "add"], restore: ["Put back", "put back"], move: ["Moved", "move"],
  };
  const [past] = words[r.op]!;
  if (!res) return `${past} ${r.ids.length}.`;
  const bad = res.outcomes.filter((o) => o.kind === "failed").length;
  const went = res.done?.length ?? res.ok;
  const head = res.stopped ? `Stopped. ${past} ${went} of ${res.total}.` : res.ok === res.total && !bad ? `${past} ${plural(res.ok, "file")}.` : `${past} ${res.ok} of ${res.total}.`;
  return bad ? `${head} ${bad} did not go.` : head;
}

/** Is a SolidWorks add-in talking to this Helios? Off Tauri: no. */
export async function addinConnected(): Promise<boolean> {
  try {
    return (await invoke("bridge_addin_active")) === true;
  } catch {
    return false;
  }
}
