// Per-file eligibility for batch check-out / check-in.
//
// One pure classifier is shared by the pre-flight plan the folder dialog shows
// ("38 will be checked out, 2 are checked out by Alice") and by the run itself
// (useVaultBatchOps), so what the dialog promises is exactly what the run does.
// The run classifies each row against the lock list and local scan as they
// were when the run started; a lock a teammate takes after that is still
// refused by the server (one active lock per file) and reported per row.

import { matchLocal, normalizePathForCompare, vaultRelativePath } from "./local-match";
import { isAnsysSolverOutput } from "./ansys-solver-output";
import type { FileId, Folder, Lock, UserId, VaultFile, Version } from "./types";
import type { LocalFile } from "./useLocalFolderScan";

export interface ClassifyCtx {
  localFiles: LocalFile[] | null;
  versionsByFileId: Map<FileId, Version[]>;
  folders: Folder[];
  /** Active (released_at === null) lock per file. */
  lockByFile: Map<FileId, Lock>;
  currentUserId: UserId | null;
  /** This machine's sync ledger (normalized vault-relative path -> sha it
   *  last downloaded or checked in there). Lets a writable copy that is
   *  byte-identical to what this machine last materialized be recognised as
   *  an older, untouched copy rather than an edit. Omitted = every writable
   *  differing copy counts as an edit (the conservative reading). */
  ledger?: Record<string, { sha256: string; deletedAt?: string }> | null;
  /** Which version of the file these bytes are, as far as the server has said.
   *  Null: none, or not asked yet. Passed by the new look only: with it bytes of
   *  an older version that the ledger does not name are an older copy, and bytes
   *  nobody knows are never replaced. */
  known?: ((fileId: FileId, sha: string) => number | null) | null;
  /** False: the server has not said who has what, and `lockByFile` is empty for that reason only. */
  locksKnown?: boolean;
}

/** True iff the local copy is exactly what this machine last materialized for
 *  the file (per the sync ledger): an untouched older copy, not an edit. Same
 *  rule auto-sync uses to decide a writable copy is safe to refresh. */
export function isUntouchedCopy(file: VaultFile, localSha: string | undefined, ctx: ClassifyCtx): boolean {
  if (!localSha) return false;
  const latest = ctx.versionsByFileId.get(file.id)?.[0];
  if (ctx.known && latest) {
    const n = ctx.known(file.id, localSha);
    // An entry alone proves nothing: older builds recorded what a person added
    // over a deleted name. Bytes that are no version are nobody's to replace.
    if (n === null) return false;
    // Also where the entry names another version, unless it is checked out to me:
    // then older bytes may have been put back on purpose, as work.
    if (n < latest.version_num && (!liveEntry(file, ctx) || (ctx.locksKnown !== false && lockKind(ctx, file.id) !== "me"))) return true;
  }
  if (!ctx.ledger) return false;
  const entry = ctx.ledger[normalizePathForCompare(vaultRelativePath(file, ctx.folders))];
  // A tombstone says a delete went out from here, not that this is our copy.
  return !!entry?.sha256 && !entry.deletedAt && entry.sha256.toLowerCase() === localSha.toLowerCase();
}

function liveEntry(file: VaultFile, ctx: ClassifyCtx): string | null {
  const e = ctx.ledger?.[normalizePathForCompare(vaultRelativePath(file, ctx.folders))];
  return e && !e.deletedAt && e.sha256 ? e.sha256 : null;
}

/** Which version this computer's copy was made from, or null when nobody knows. */
export const baseOf = (file: VaultFile, ctx: ClassifyCtx): string | null => liveEntry(file, ctx);

/** Read-only bytes that are no version the server knows (or not yet): nothing
 *  else proves what they are. Without `known` never (as before). */
export function isUnproven(file: VaultFile, localSha: string | undefined, ctx: ClassifyCtx): boolean {
  if (!ctx.known || !localSha) return false;
  return ctx.known(file.id, localSha) === null;
}

export function activeLockMap(locks: readonly Lock[]): Map<FileId, Lock> {
  const m = new Map<FileId, Lock>();
  for (const l of locks) if (l.released_at === null) m.set(l.file_id, l);
  return m;
}

export function lockKind(ctx: ClassifyCtx, fileId: FileId): "none" | "me" | "other" {
  const l = ctx.lockByFile.get(fileId);
  if (!l) return "none";
  return l.user_id === ctx.currentUserId ? "me" : "other";
}

export type CheckOutClass =
  | { kind: "eligible" }
  | { kind: "mine" }
  | { kind: "other"; lock: Lock }
  /** Writable local copy that differs from the vault and isn't checked out:
   *  possibly unsaved work. Checking out would download the latest over it, so
   *  a batch leaves it alone (same rule bulk Get Latest uses). */
  | { kind: "local-edits" };

export function classifyCheckOut(file: VaultFile, ctx: ClassifyCtx): CheckOutClass {
  const k = lockKind(ctx, file.id);
  if (k === "me") return { kind: "mine" };
  if (k === "other") return { kind: "other", lock: ctx.lockByFile.get(file.id)! };
  const m = matchLocal(file, ctx.localFiles, ctx.versionsByFileId, ctx.folders);
  const hasVersion = !!ctx.versionsByFileId.get(file.id)?.[0];
  if (
    hasVersion && m.status === "modified" && m.local && m.local.readonly !== true &&
    !isUntouchedCopy(file, m.local.sha256, ctx)
  ) {
    return { kind: "local-edits" };
  }
  return { kind: "eligible" };
}

export type CheckInClass =
  /** Will be checked in. `changed` = local bytes differ from the vault (a new
   *  version); otherwise the server just releases the checkout. `needsLock` =
   *  not checked out yet, the run takes the lock first. */
  | { kind: "eligible"; changed: boolean; needsLock: boolean }
  /** Checked out to someone else. `hasLocalEdits` = you also changed it
   *  locally, which can't be checked in until they release it. */
  | { kind: "other"; lock: Lock; hasLocalEdits: boolean }
  /** Checked out to you but there's no local copy to check in. */
  | { kind: "mine-no-local" }
  /** Checked out to you, unchanged, and the caller didn't ask to release
   *  unchanged checkouts. */
  | { kind: "mine-unchanged" }
  /** Checked out to you, but the local copy is an older version this machine
   *  downloaded and nobody edited (e.g. you checked it out on another
   *  computer). Checking it in would replace the latest with old bytes. */
  | { kind: "mine-stale" }
  /** Nothing to do: not checked out and no local edits (synced, missing, or a
   *  read-only copy that's merely an older version). */
  | { kind: "nothing" }
  /** ANSYS solver output with local changes. New bytes never go up (see
   *  ansys-solver-output.ts); an unchanged checkout can still be released. */
  | { kind: "solver-output" };

export function classifyCheckIn(
  file: VaultFile,
  ctx: ClassifyCtx,
  includeUnchangedMine: boolean,
): CheckInClass {
  const c = classifyCheckInIgnoringSolverOutput(file, ctx, includeUnchangedMine);
  if (c.kind === "eligible" && c.changed && isAnsysSolverOutput(vaultRelativePath(file, ctx.folders))) {
    return { kind: "solver-output" };
  }
  return c;
}

function classifyCheckInIgnoringSolverOutput(
  file: VaultFile,
  ctx: ClassifyCtx,
  includeUnchangedMine: boolean,
): CheckInClass {
  const m = matchLocal(file, ctx.localFiles, ctx.versionsByFileId, ctx.folders);
  const modified = m.status === "modified" && !!m.local;
  // A differing copy this machine materialized and nobody touched is an
  // older version, not an edit (only possible when the file has a version).
  const hasVersion = !!ctx.versionsByFileId.get(file.id)?.[0];
  const untouched = modified && hasVersion && isUntouchedCopy(file, m.local!.sha256, ctx);
  const k = lockKind(ctx, file.id);
  if (k === "other") {
    return {
      kind: "other",
      lock: ctx.lockByFile.get(file.id)!,
      hasLocalEdits: modified && m.local!.readonly !== true && !untouched,
    };
  }
  if (k === "me") {
    if (!m.local) return { kind: "mine-no-local" };
    // Read-only while checked out to me means this machine never made the
    // copy editable (the checkout happened elsewhere) and nobody edited it
    // here: a differing read-only copy is an older version, not an edit.
    if (untouched || (modified && hasVersion && m.local.readonly === true)) return { kind: "mine-stale" };
    if (modified) return { kind: "eligible", changed: true, needsLock: false };
    return includeUnchangedMine
      ? { kind: "eligible", changed: false, needsLock: false }
      : { kind: "mine-unchanged" };
  }
  // Not checked out. Only a WRITABLE differing copy is an edit. A read-only one
  // is a clean copy of an older version (a teammate checked in since we last
  // synced); checking it in would push stale bytes over their work.
  if (modified && m.local!.readonly !== true && !untouched) {
    return { kind: "eligible", changed: true, needsLock: true };
  }
  return { kind: "nothing" };
}

export interface HeldRow {
  file: VaultFile;
  lock: Lock;
}

export interface CheckOutPlan {
  eligible: VaultFile[];
  mine: VaultFile[];
  others: HeldRow[];
  localEdits: VaultFile[];
}

export function planCheckOut(files: readonly VaultFile[], ctx: ClassifyCtx): CheckOutPlan {
  const plan: CheckOutPlan = { eligible: [], mine: [], others: [], localEdits: [] };
  for (const f of files) {
    const c = classifyCheckOut(f, ctx);
    if (c.kind === "eligible") plan.eligible.push(f);
    else if (c.kind === "mine") plan.mine.push(f);
    else if (c.kind === "other") plan.others.push({ file: f, lock: c.lock });
    else plan.localEdits.push(f);
  }
  return plan;
}

export interface CheckInPlan {
  eligible: VaultFile[];
  changed: number;
  unchanged: number;
  /** The unchanged ones (checked out to you, identical to the vault). Checking
   *  them in only releases the checkout, which may be one you hold from
   *  another computer, so the dialog lists them and makes it optional. */
  unchangedFiles: VaultFile[];
  /** Checked out by someone else, and you have local edits to it. */
  blocked: HeldRow[];
  /** Checked out by someone else, no local edits. Untouched, listed so the
   *  user knows the folder isn't fully theirs. */
  others: HeldRow[];
  mineNoLocal: VaultFile[];
  /** Checked out to you, but the local copy is an older untouched version. */
  mineStale: VaultFile[];
  /** ANSYS solver output with local changes; never uploaded. */
  solverOutput: VaultFile[];
}

export function planCheckIn(files: readonly VaultFile[], ctx: ClassifyCtx): CheckInPlan {
  const plan: CheckInPlan = {
    eligible: [], changed: 0, unchanged: 0, unchangedFiles: [], blocked: [], others: [], mineNoLocal: [], mineStale: [], solverOutput: [],
  };
  for (const f of files) {
    const c = classifyCheckIn(f, ctx, true);
    if (c.kind === "eligible") {
      plan.eligible.push(f);
      if (c.changed) plan.changed++;
      else { plan.unchanged++; plan.unchangedFiles.push(f); }
    } else if (c.kind === "other") {
      (c.hasLocalEdits ? plan.blocked : plan.others).push({ file: f, lock: c.lock });
    } else if (c.kind === "mine-no-local") {
      plan.mineNoLocal.push(f);
    } else if (c.kind === "mine-stale") {
      plan.mineStale.push(f);
    } else if (c.kind === "solver-output") {
      plan.solverOutput.push(f);
    }
  }
  return plan;
}
