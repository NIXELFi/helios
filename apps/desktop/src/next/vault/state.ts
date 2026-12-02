/**
 * What is true about a file: its bytes here, and who has it. Pure. Two separate
 * answers (law 3): `here` is bytes on this computer, `who` is people. Both are
 * drawn independently; neither ever hides the other.
 *
 * It must agree with batch-classify (what a bulk run would do) and with
 * auto-sync (what it would overwrite). Tests hold the three together.
 */
import { localFileIndex, normalizePathForCompare, vaultRelativePath } from "../../modules/vault/data/local-match";
import { isAnsysSolverOutput } from "../../modules/vault/data/ansys-solver-output";
import { localVersionKey, type LocalVersionPair } from "../../modules/vault/data/useLocalVersionNums";
import type { FileId, Folder, Lock, UserId, VaultFile } from "../../modules/vault/data/types";
import type { LocalFile } from "../../modules/vault/data/useLocalFolderScan";

export type Here =
  /** No Helios folder chosen: nothing is known about bytes. */
  | "noFolder"
  /** The disk is still being read. */
  | "reading"
  /** The folder is gone (drive unplugged). Keep the last picture, no verbs on bytes. */
  | "unreachable"
  /** Solver output: the vault does not keep it. */
  | "notStored"
  | "notHere"
  | "current"
  /** An untouched older version. */
  | "behind"
  | "edited"
  /** Edited from an older version while a newer one was checked in. */
  | "twoVersions";

export type Who =
  /** The lock list has not answered. Not "nobody". */
  | "asking"
  | "nobody"
  | "me"
  | "other";

/** What SolidWorks (or Excel) may still hold in memory. Unknown counts as unsaved. */
export type Saved = "saved" | "unsaved" | "unknown";

export interface FileState {
  here: Here;
  who: Who;
  lock: Lock | null;
  /** Never checked in. Only its creator can see it. */
  draft: boolean;
  saved: Saved;
  local: LocalFile | null;
  /** Version number of the bytes here, when they are a known version. */
  localNum: number | null;
  /** Version the edited copy was made from, when known. */
  baseNum: number | null;
  /** An edit, and nobody knows of which version: sending it names none to the server, so it is asked about. */
  noBase?: boolean;
  /** Drawn as behind, but these bytes are neither what this computer got nor (so far) a known version: never fetched over. */
  unproven?: boolean;
}

export type Group = "yours" | "differs" | "newer" | "with" | "current" | "notHere" | "rest";

/** The ten states (SPEC 5), plus the helpers. One per file, for marks and sorting. */
export type Code = "current" | "notHere" | "newer" | "loose" | "yours" | "yoursEdited" | "yoursUnsaved" | "fork" | "draft" | "other" | "notStored" | "asking";

export interface StateInput {
  files: readonly VaultFile[];
  folders: Folder[];
  /** Null: not read yet (or no folder: see `vaultPath`). */
  localFiles: LocalFile[] | null;
  /** Null: no Helios folder. */
  vaultPath: string | null;
  rootMissing: boolean;
  openInSw: ReadonlySet<string>;
  lockByFile: ReadonlyMap<FileId, Lock> | null;
  me: UserId | null;
  ledger: Record<string, { sha256: string; deletedAt?: string }> | null;
  versionNums: ReadonlyMap<string, number>;
  versionsAnswered: ReadonlySet<string>;
  /** Windows, and the SolidWorks add-in is connected: no probe says what it holds. */
  cadRunning: boolean;
  /** Files this session chose to check out and keep. */
  kept: ReadonlySet<FileId>;
}

const CAD = /\.(sldprt|sldasm|slddrw)$/i;
export const isCad = (name: string): boolean => CAD.test(name);
export const isAssembly = (name: string): boolean => /\.sldasm$/i.test(name);

/** A draft is a file nobody else can see yet. Older servers have no column: then a file with no version. */
export const isDraft = (f: VaultFile): boolean => (f.published_at === undefined ? f.latest_version_id === null : f.published_at === null);

const same = (a: string | null | undefined, b: string | null | undefined): boolean => !!a && !!b && a.toLowerCase() === b.toLowerCase();

// Path keys cost a walk and a normalize per file; both inputs are immutable rows.
const keyCache = new WeakMap<Folder[], WeakMap<VaultFile, string>>();
export function relKey(f: VaultFile, folders: Folder[]): string {
  let m = keyCache.get(folders);
  if (!m) keyCache.set(folders, (m = new WeakMap()));
  let k = m.get(f);
  if (k === undefined) m.set(f, (k = normalizePathForCompare(vaultRelativePath(f, folders))));
  return k;
}

export function openKeys(openInSw: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  for (const p of openInSw) out.add(normalizePathForCompare(p));
  return out;
}

/** One file. Use `computeStates` for a list. */
export function stateOf(f: VaultFile, i: StateInput, index: ReadonlyMap<string, LocalFile> | null, open: ReadonlySet<string>): FileState {
  const key = relKey(f, i.folders);
  const local = index?.get(key) ?? null;
  const lock = i.lockByFile?.get(f.id) ?? null;
  const who: Who = i.lockByFile === null ? "asking" : lock === null ? "nobody" : lock.user_id === i.me ? "me" : "other";
  const latest = f.latest ?? null;
  const draft = isDraft(f);

  let here: Here;
  let localNum: number | null = null;
  let baseNum: number | null = null;
  let noBase = false;
  let unproven = false;

  if (!i.vaultPath) here = "noFolder";
  else if (i.localFiles === null) here = i.rootMissing ? "unreachable" : "reading";
  else if (i.rootMissing) here = "unreachable";
  else if (!local) here = isAnsysSolverOutput(key) ? "notStored" : "notHere";
  else if (!latest) here = draft ? "current" : "edited";
  else if (same(local.sha256, latest.sha256)) {
    here = "current";
    localNum = latest.version_num;
  } else {
    const entry = i.ledger?.[key];
    const led = entry && !entry.deletedAt ? entry.sha256 : undefined;
    const mine = localVersionKey(f.id, local.sha256);
    const num = i.versionNums.get(mine) ?? null;
    if (local.readonly === true) {
      // Read-only is the clean copy marker. Not any version we know of: auto
      // sync would overwrite it, so it is worth a row.
      const gone = num === null && i.versionsAnswered.has(mine);
      here = gone ? "edited" : "behind";
      localNum = num;
      unproven = !gone && num === null;
      noBase = gone && !led;
    } else if (same(led, local.sha256)) {
      // The entry names these bytes, but they are no version at all: it was written
      // for something else (an add over a deleted name), and they are work.
      const gone = num === null && i.versionsAnswered.has(mine);
      here = gone ? "edited" : "behind";
      localNum = num;
      unproven = !gone && num === null;
      noBase = gone && !draft;
    } else if (num !== null && num < latest.version_num && (!led || who === "nobody" || who === "other")) {
      // The ledger lost it or names another, the server knows it: bytes of an older version, not work.
      // Checked out to me they may have been put back on purpose, as work.
      here = "behind";
      localNum = num;
    } else {
      here = "edited";
      noBase = !led && !draft;
      if (led) {
        const base = same(led, latest.sha256) ? latest.version_num : (i.versionNums.get(localVersionKey(f.id, led)) ?? null);
        baseNum = base;
        // The ledger can be stale, so two versions needs positive evidence: it
        // names a known OLDER version, and the newer one is not ours to have
        // made (no lock, or it landed after we took it, or we chose to keep).
        if (base !== null && base < latest.version_num) {
          const after = lock !== null && lock.user_id === i.me && Date.parse(latest.created_at) > Date.parse(lock.acquired_at);
          if (who !== "me" || after || i.kept.has(f.id)) here = who === "asking" ? "edited" : "twoVersions";
        }
      }
    }
  }

  return { here, who, lock, draft, saved: savedOf(f, key, who, i, open), local, localNum, baseNum, ...(noBase ? { noBase } : {}), ...(unproven ? { unproven } : {}) };
}

function savedOf(f: VaultFile, key: string, who: Who, i: StateInput, open: ReadonlySet<string>): Saved {
  if (open.has(key)) return "unsaved";
  if (who === "me" && i.cadRunning && isCad(f.name)) return "unknown";
  return "saved";
}

/** Every file in one pass. 13,000 files stay under 50 ms. */
export function computeStates(i: StateInput): Map<FileId, FileState> {
  const index = i.localFiles ? localFileIndex(i.localFiles) : null;
  const open = openKeys(i.openInSw);
  const out = new Map<FileId, FileState>();
  for (const f of i.files) out.set(f.id, stateOf(f, i, index, open));
  return out;
}

export function codeOf(s: FileState): Code {
  if (s.here === "twoVersions") return "fork";
  if (s.draft) return "draft";
  if (s.who === "me") return s.saved !== "saved" && (s.here === "edited" || s.saved === "unsaved") ? "yoursUnsaved" : s.here === "edited" ? "yoursEdited" : s.here === "behind" ? "newer" : "yours";
  if (s.here === "edited") return s.who === "asking" ? "asking" : "loose";
  if (s.here === "behind") return "newer";
  if (s.who === "other") return "other";
  if (s.here === "notStored") return "notStored";
  if (s.here === "notHere") return "notHere";
  return "current";
}

/** The group a file sits in by default. First match wins, so it appears once. */
export function groupOf(s: FileState): Group {
  if (s.who === "asking") return "rest";
  if (s.who === "me") return "yours";
  if (s.here === "twoVersions" || s.here === "edited" || s.draft) return "differs";
  if (s.here === "behind") return "newer";
  if (s.who === "other") return "with";
  if (s.here === "current") return "current";
  if (s.here === "notHere" || s.here === "notStored") return "notHere";
  return "rest";
}

/** Danger first, then what a Get fixes, then what only this computer has. */
export const DIFFERS_ORDER: Partial<Record<Code, number>> = { fork: 0, loose: 1, newer: 2, draft: 3, notStored: 4 };

export const isDanger = (s: FileState): boolean => {
  const c = codeOf(s);
  return c === "fork" || c === "loose";
};

/** An edit here that is not a version yet. */
export const hasEdits = (s: FileState): boolean => s.here === "edited" || s.here === "twoVersions";

/**
 * Pairs to ask the server about: which version are these bytes. Edits and older
 * copies only, plus what the ledger says an edit was made from.
 */
export function versionPairs(files: readonly VaultFile[], folders: Folder[], localFiles: LocalFile[] | null, ledger: StateInput["ledger"]): LocalVersionPair[] {
  if (!localFiles) return [];
  const index = localFileIndex(localFiles);
  const out: LocalVersionPair[] = [];
  for (const f of files) {
    if (!f.latest) continue;
    const key = relKey(f, folders);
    const local = index.get(key);
    if (!local?.sha256 || same(local.sha256, f.latest.sha256)) continue;
    out.push({ fileId: f.id, sha256: local.sha256, at: f.latest_version_id });
    const led = ledger?.[key];
    if (led && !led.deletedAt && led.sha256 && !same(led.sha256, local.sha256) && !same(led.sha256, f.latest.sha256)) out.push({ fileId: f.id, sha256: led.sha256, at: f.latest_version_id });
  }
  return out;
}

/**
 * Entries to correct: the bytes here ARE the latest version and the ledger
 * already names this path with another version. Never creates an entry (that
 * would widen what counts as "this computer once had it").
 */
export function ledgerHeals(states: ReadonlyMap<FileId, FileState>, files: readonly VaultFile[], folders: Folder[], ledger: StateInput["ledger"]): { rel: string; sha: string }[] {
  if (!ledger) return [];
  const out: { rel: string; sha: string }[] = [];
  for (const f of files) {
    const s = states.get(f.id);
    if (!s || s.here !== "current" || !f.latest) continue;
    const key = relKey(f, folders);
    const e = ledger[key];
    if (e && !e.deletedAt && e.sha256 && !same(e.sha256, f.latest.sha256)) out.push({ rel: vaultRelativePath(f, folders), sha: f.latest.sha256 });
  }
  return out;
}

/** Notes nobody wrote. Drawn as no note. */
const MACHINE = [/^bulk check-in$/i, /^checked in from checkouts$/i, /^folder check-in\b/i, /^added from local folder$/i];

export interface NoteText {
  text: string | null;
  /** `Put back from v11`, when the server wrote the note for a restore. */
  restored: number | null;
}

export function noteText(comment: string | null | undefined): NoteText {
  // Text from the server may hold a long dash; the interface has none.
  const t = (comment ?? "").replace(/\s*[\u2013\u2014]\s*/g, ", ").trim();
  if (!t) return { text: null, restored: null };
  const r = /^restored from v(\d+)\b(?:[,:]\s*(.*))?$/i.exec(t);
  if (r) return { text: r[2]?.trim() || null, restored: Number(r[1]) };
  if (MACHINE.some((m) => m.test(t))) return { text: null, restored: null };
  return { text: t, restored: null };
}

export function noteLine(comment: string | null | undefined): string | null {
  const n = noteText(comment);
  return n.restored !== null ? `v${n.restored} put back${n.text ? `, ${n.text}` : ""}` : n.text;
}
