// SW-PDM-style automatic vaulting of new local files. In SolidWorks PDM you
// don't click "add to vault" — saving a file inside the vault folder puts it
// in the vault as a private, checked-out draft (invisible to everyone else
// until first check-in). This hook watches the unmatched-local list and runs
// the existing add flow (useAddLocalFile → pdm_add_and_lock: atomic file row +
// version 1 + lock, published_at null = private draft) automatically.
//
// Guards (selectAutoAddCandidates, pure + unit-tested):
//  - scan must have hashed the file (sha256 present) — also implies the walk
//    saw a complete file, and the `~$` SolidWorks sidecars never reach us
//    (the scanner skips them);
//  - the file must be STABLE: mtime older than STABLE_AGE_MS, so a CAD save
//    still streaming to disk isn't vaulted half-written;
//  - the sync ledger guard: a live (non-tombstone) entry means the file was
//    materialized FROM the vault — re-adding it would resurrect deletions in a
//    loop. A tombstone entry (deletedAt set) means the file was propagated as an
//    intentional vault-wide deletion; auto-add is suppressed during the
//    TOMBSTONE_COOLOFF_MS window so a reappearing copy is not silently re-vaulted
//    (which would undo the deletion). Past the cool-off the file is treated as
//    genuinely new and is allowed through;
//  - one failed attempt per path per RETRY_MS (no hot-loop on a bad file);
//  - never installers, programs or what they unpack (auto-add-ignore.ts).
//
// Pass guards (2026-12-02, a MATLAB installer unpacked into a vault folder and
// 325 of its files were vaulted before anyone could stop it):
//  - the pass belongs to ONE vault folder: changing the folder stops it, and a
//    file that is not under the current folder is never added;
//  - more than AUTO_ADD_BURST new files in BURST_WINDOW_MS (counting what was
//    just added) are held, and the user is asked (`held`, addHeld / skipHeld).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { stat } from "@tauri-apps/plugin-fs";

import { useAddLocalFile, type FolderLookupCache } from "./useAddLocalFile";
import { loadLedger, TOMBSTONE_COOLOFF_MS, type SyncLedger } from "./sync-ledger";
import { normalizePathForCompare } from "./local-match";
import { autoAddSkipReason } from "./auto-add-ignore";
import type { LocalFile } from "./useLocalFolderScan";
import type { VaultId } from "./types";

export const STABLE_AGE_MS = 5_000;
const RETRY_MS = 5 * 60_000;
/** More new files than this at once (with what was just added) waits for a person. */
export const AUTO_ADD_BURST = 25;
export const BURST_WINDOW_MS = 10 * 60_000;

const keyOf = (f: LocalFile) => normalizePathForCompare(f.relativePath);
const slashed = (p: string) => normalizePathForCompare(p.replace(/[\\/]+/g, "/").replace(/\/$/, ""));
/** Is the file under this vault folder? Exported for tests. */
export function isUnder(root: string, f: LocalFile): boolean {
  return slashed(f.absolutePath).startsWith(`${slashed(root)}/`);
}

/**
 * Which candidates go now and which wait to be asked. Approved ones (keys from
 * `keyOf`) always go. Ones already held (`pending`) stay held until somebody
 * answers: a held prompt is a promise, not a timer. The rest go only when
 * they, plus `recentAdds`, stay within AUTO_ADD_BURST. Pure, exported for tests.
 */
export function splitBurst(
  candidates: LocalFile[],
  approved: ReadonlySet<string>,
  recentAdds: number,
  pending: ReadonlySet<string> = new Set(),
): { go: LocalFile[]; held: LocalFile[] } {
  const ok = candidates.filter((f) => approved.has(keyOf(f)));
  const waiting = candidates.filter((f) => !approved.has(keyOf(f)) && pending.has(keyOf(f)));
  const fresh = candidates.filter((f) => !approved.has(keyOf(f)) && !pending.has(keyOf(f)));
  if (fresh.length + recentAdds <= AUTO_ADD_BURST) return { go: [...ok, ...fresh], held: waiting };
  return { go: ok, held: [...waiting, ...fresh] };
}

/** The deepest folder every held file is in, or "" at the vault's top. */
function commonFolder(files: LocalFile[]): string {
  let common: string[] | null = null;
  for (const f of files) {
    const dir = f.relativePath.split(/[\\/]+/).slice(0, -1);
    if (common === null) { common = dir; continue; }
    let i = 0;
    while (i < common.length && i < dir.length && normalizePathForCompare(common[i]!) === normalizePathForCompare(dir[i]!)) i++;
    common = common.slice(0, i);
  }
  return (common ?? []).join("/");
}

/** Pure candidate filter — exported for tests. `mtimes` maps relativePath →
 *  mtime epoch-ms (null/missing = unknown → treated as too fresh). */
export function selectAutoAddCandidates(
  unmatched: LocalFile[],
  ledger: SyncLedger,
  mtimes: Map<string, number | null>,
  attempts: Map<string, number>,
  now: number,
): LocalFile[] {
  return unmatched.filter((f) => {
    if (!f.sha256) return false;
    if (autoAddSkipReason(f.relativePath)) return false;
    const mtime = mtimes.get(f.relativePath);
    if (mtime == null || now - mtime < STABLE_AGE_MS) return false;
    const e = ledger.entries[normalizePathForCompare(f.relativePath)];
    if (e) {
      if (!e.deletedAt) return false; // materialized & live in vault — don't re-add
      // tombstone: suppress auto-add during the cool-off so a reappearing copy of
      // a just-deleted file isn't silently re-vaulted (would undo the deletion).
      // Also treat an unparseable deletedAt (NaN) as still-suppressing: a corrupt
      // tombstone is safer to hold than to silently re-vault (matches the
      // classifyMissing truthiness check which treats any truthy deletedAt as a
      // tombstone).
      const dt = new Date(e.deletedAt).getTime();
      if (Number.isNaN(dt) || now - dt < TOMBSTONE_COOLOFF_MS) return false;
      // past cool-off → fall through and allow re-add as a genuinely new file
    }
    const lastTry = attempts.get(f.relativePath);
    if (lastTry != null && now - lastTry < RETRY_MS) return false;
    return true;
  });
}

export interface AutoAddStatus {
  /** File currently being added (basename), null when idle. */
  adding: string | null;
  /** Paths that failed their last attempt, with the error. */
  failures: { name: string; error: string }[];
  /** Names added as drafts in the most recent batch (for a passive toast). */
  lastAdded: string[];
  /** New files waiting for a yes before they are added, or null. */
  held: { count: number; where: string; names: string[] } | null;
  /** Add the files that are held (only those). */
  addHeld: () => void;
  /** Leave the held files alone until Helios restarts or the folder changes. */
  skipHeld: () => void;
}

const NOOP = () => {};
/** Nothing happening: for a surface that has no vault yet. */
export const IDLE_AUTO_ADD: AutoAddStatus = { adding: null, failures: [], lastAdded: [], held: null, addHeld: NOOP, skipHeld: NOOP };

/** The one sentence both looks say about held files. */
export function heldText(held: NonNullable<AutoAddStatus["held"]>): string {
  const where = held.where || "the vault folder";
  return held.count === 1
    ? `A new file turned up in ${where}. Helios did not add it by itself.`
    : `${held.count} new files turned up in ${where}. Helios did not add them by itself.`;
}

type PassState = Pick<AutoAddStatus, "adding" | "failures" | "lastAdded" | "held">;

export function useAutoAddDrafts(opts: {
  vaultId: VaultId | undefined;
  enabled: boolean;
  /** The vault folder the unmatched files were found in. Null: nothing is added. */
  root: string | null;
  unmatched: LocalFile[];
  onAdded: () => void;
  /** The vault's folder list. Any change to it (realtime refetch after a
   *  create / rename / move / delete) drops the pass's folder memo, so a
   *  folder deleted mid-pass is not reused for the remaining files. */
  folders?: unknown[] | null;
}): AutoAddStatus {
  const { vaultId, enabled, root, unmatched, onAdded, folders } = opts;
  const foldersRef = useRef(folders);
  foldersRef.current = folders;
  const addFile = useAddLocalFile();
  const [status, setStatus] = useState<PassState>({ adding: null, failures: [], lastAdded: [], held: null });
  const busyRef = useRef(false);
  const attemptsRef = useRef<Map<string, number>>(new Map());
  // Answers about held files, and when each auto add landed (for the window).
  const approvedRef = useRef<Set<string>>(new Set());
  const skippedRef = useRef<Set<string>>(new Set());
  const heldRef = useRef<LocalFile[]>([]);
  // Every file ever held and not yet answered: it stays held across passes.
  const pendingRef = useRef<Set<string>>(new Set());
  // When each unasked auto add landed, for the burst window.
  const recentRef = useRef<number[]>([]);
  const onAddedRef = useRef(onAdded);
  useEffect(() => { onAddedRef.current = onAdded; }, [onAdded]);
  const addRunRef = useRef(addFile.run);
  useEffect(() => { addRunRef.current = addFile.run; }, [addFile.run]);
  // Files skipped only because they were too FRESH need a re-check after the
  // stability window — nothing else re-triggers the effect for them.
  const [tick, setTick] = useState(0);

  // The newest unmatched list, read by an in-flight pass to skip files that
  // were matched (or changed / vanished) after the pass took its snapshot.
  const latestUnmatchedRef = useRef(unmatched);
  latestUnmatchedRef.current = unmatched;
  // Set when the effect fires while a pass is running: the pass re-checks once
  // it drains, so a file that appeared mid-pass is never stranded.
  const rerunRef = useRef(false);
  // Pass generation. ONLY a vault switch, a vault FOLDER change, auto-add being
  // turned off, or unmount invalidates a running pass. The `unmatched` list changing does NOT: every
  // add changes it (the realtime patch lands the new row), and cancelling on
  // that made each pass add one or two files, then restart from the top with a
  // fresh ledger load + stat of every unmatched file and a full vault refetch
  // in between. A 240-file test-data drop (2026-11-16) ran at ~10–40 s a file.
  // A folder change has to stop it too: it is what a person does to make it
  // stop, and the list it leaves behind is empty, which the pass reads as
  // "keep going" (2026-12-02).
  const genRef = useRef(0);
  useEffect(() => () => {
    genRef.current++;
    approvedRef.current = new Set();
    skippedRef.current = new Set();
    heldRef.current = [];
    pendingRef.current = new Set();
    recentRef.current = [];
    // Keyed by path in the vault: in another folder that path is another file.
    attemptsRef.current = new Map();
    setStatus((s) => (s.held === null ? s : { ...s, held: null }));
  }, [vaultId, enabled, root]);

  const addHeld = useCallback(() => {
    for (const f of heldRef.current) {
      approvedRef.current.add(keyOf(f));
      pendingRef.current.delete(keyOf(f));
    }
    heldRef.current = [];
    setStatus((s) => ({ ...s, held: null }));
    setTick((t) => t + 1);
  }, []);
  const skipHeld = useCallback(() => {
    for (const f of heldRef.current) {
      skippedRef.current.add(keyOf(f));
      pendingRef.current.delete(keyOf(f));
    }
    heldRef.current = [];
    setStatus((s) => ({ ...s, held: null }));
  }, []);

  useEffect(() => {
    if (!enabled || !vaultId || !root || unmatched.length === 0) {
      // Nothing to look at: the prompt goes, but what was held stays held
      // (pendingRef) if it turns up again — an empty list is often a gap.
      if (heldRef.current.length) {
        heldRef.current = [];
        setStatus((s) => ({ ...s, held: null }));
      }
      return;
    }
    if (busyRef.current) {
      rerunRef.current = true;
      return;
    }
    const gen = genRef.current;
    const isCurrent = () => genRef.current === gen;
    busyRef.current = true;
    rerunRef.current = false;

    void (async () => {
      try {
        const ledger = await loadLedger(vaultId);
        // What auto add could ever take. A leftover installer folder (1,252
        // files) is not stat-ed on every pass, and never keeps a re-check alive.
        const looked = unmatched.filter((f) => f.sha256 && !autoAddSkipReason(f.relativePath) && isUnder(root, f) && !skippedRef.current.has(keyOf(f)));
        const mtimes = new Map<string, number | null>();
        for (const f of looked) {
          try {
            const info = await stat(f.absolutePath);
            mtimes.set(f.relativePath, info.mtime ? info.mtime.getTime() : null);
          } catch {
            mtimes.set(f.relativePath, null); // gone/unreadable → not a candidate
          }
        }
        const now = Date.now();
        // Again after the awaits: "Not these" may have been pressed meanwhile.
        const candidates = selectAutoAddCandidates(
          looked, ledger, mtimes, attemptsRef.current, now,
        ).filter((f) => !skippedRef.current.has(keyOf(f)));
        const deferredFresh = looked.some((f) => {
          const m = mtimes.get(f.relativePath);
          return f.sha256 && m != null && now - m < STABLE_AGE_MS;
        });
        if (deferredFresh && isCurrent()) {
          setTimeout(() => setTick((t) => t + 1), STABLE_AGE_MS + 500);
        }
        recentRef.current = recentRef.current.filter((t) => now - t < BURST_WINDOW_MS);
        const { go, held } = splitBurst(candidates, approvedRef.current, recentRef.current.length, pendingRef.current);
        if (!isCurrent()) return;
        heldRef.current = held;
        for (const f of held) pendingRef.current.add(keyOf(f));
        setStatus((s) => (held.length === 0 && s.held === null ? s : {
          ...s,
          held: held.length ? { count: held.length, where: commonFolder(held), names: held.slice(0, 5).map((f) => f.basename) } : null,
        }));
        if (go.length === 0) return;

        const added: string[] = [];
        const failures: { name: string; error: string }[] = [];
        // One folder-lookup memo per pass: files of the same drop share their
        // folder chain instead of each re-querying every path segment.
        const folderCache: FolderLookupCache = new Map();
        let cacheFolders = foldersRef.current;
        for (const f of go) {
          // A folder change since the memo was filled may be a delete or move
          // of a memoized folder (pdm_add_and_lock does not refuse a deleted
          // folder_id) — re-query rather than file into it.
          if (foldersRef.current !== cacheFolders) {
            folderCache.clear();
            cacheFolders = foldersRef.current;
          }
          if (!isCurrent()) break;
          if (skippedRef.current.has(keyOf(f))) continue;
          // An EMPTY latest list is not evidence: BrowseScreen yields [] while
          // its snapshot is inconsistent (a file row whose new folder hasn't
          // been fetched yet — every add into a fresh subfolder). Keep going;
          // re-adding an existing row is idempotent (created:false).
          const latest = latestUnmatchedRef.current;
          if (latest.length > 0 && !stillUnmatched(latest, f)) continue;
          attemptsRef.current.set(f.relativePath, Date.now());
          setStatus((s) => ({ ...s, adding: f.basename }));
          // "auto": a huge file is left for a person to add by hand, never
          // a dialog popped up from a background job.
          const r = await addRunRef.current(vaultId, f, undefined, "auto", folderCache);
          if (r.ok) {
            added.push(f.basename);
            // What a person said yes to is not a burst Helios started.
            // (A pass a folder change stopped does not count toward the new folder.)
            if (isCurrent() && !approvedRef.current.has(keyOf(f))) recentRef.current.push(Date.now());
          }
          else failures.push({ name: f.basename, error: r.error ?? "failed" });
        }
        if (!isCurrent()) return;
        setStatus((s) => ({ ...s, adding: null, failures, lastAdded: added }));
        // ONE catalog/locks refetch + rescan for the whole pass, not per file.
        if (added.length > 0) onAddedRef.current();
      } finally {
        busyRef.current = false;
        // Always clear the "Vaulting …" banner, even for a pass a vault switch
        // stopped — the same hook instance carries on into the new vault.
        setStatus((s) => (s.adding === null ? s : { ...s, adding: null }));
        // Something changed while we were busy (new files, a vault switch, a
        // fresh tick) — look again now that we're free.
        if (rerunRef.current) {
          rerunRef.current = false;
          setTick((t) => t + 1);
        }
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, vaultId, root, unmatched, tick]);

  return useMemo(() => ({ ...status, addHeld, skipHeld }), [status, addHeld, skipHeld]);
}

/**
 * Is `f` still waiting to be added, per the newest unmatched list? False once
 * the file is in the vault (matched), gone from disk, or its content changed
 * since the pass snapshot (the next pass picks up the new bytes). Exported for
 * tests.
 */
export function stillUnmatched(latest: LocalFile[], f: LocalFile): boolean {
  return latest.some((u) => u.relativePath === f.relativePath && u.sha256 === f.sha256);
}
