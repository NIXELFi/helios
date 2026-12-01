import { NOT_PROTECTED, flipSwReadonly, type FlipReason } from "./data/fs-readonly";
import { toast } from "./data/toast";
import { notifyLockChange } from "./data/lock-events";
import { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { readFile, exists, stat } from "@tauri-apps/plugin-fs";
import { useCheckIn } from "./data/useCheckIn";
import { useDownloadVersion } from "./data/useDownloadVersion";
import { useAddLocalFile } from "./data/useAddLocalFile";
import { useVaults } from "./data/useVaults";
import { sanitizeVaultName, useVaultFolder } from "./data/useVaultFolder";
import { ledgerRecord, ledgerShaFor, loadLedger } from "./data/sync-ledger";
import { sanitizePathSegment } from "./data/folder-paths";
import { normalizePathForCompare } from "./data/local-match";
import { mtimeOf } from "./data/local-target";
import { isStaleBaseError } from "./data/pg-errors";
import { osNotify } from "./data/notify";
import { beginBridgeOp } from "./data/bridge-ops";
import { holdVault, registerBusy } from "../../shell/busy";
import type { LocalFile } from "./data/useLocalFolderScan";
import type { Vault } from "./data/types";

/**
 * Runs the SOLIDWORKS add-in bridge's BLOB / write operations in the UI, where
 * the tested upload/download/add code already lives (the metadata ops — status /
 * versions / checkout — are served natively in Rust). Rust emits `bridge://op`
 * with a request id; we run the op and reply via `bridge_respond` to unblock the
 * waiting HTTP request. Mounted only when signed in (the hooks need a client).
 */
type OpPayload =
  | { id: string; op: "checkin"; fileId: string; path: string; comment: string | null;
      /** sha of the newest version, asked a moment ago. */
      latestSha?: string | null;
      /** The file has no version yet: nothing to be stale against. */
      draft?: boolean }
  | { id: string; op: "getLatest"; sha: string; destPath: string }
  /** The undo of a check-out whose changes the person agreed to lose. Rust sends
   *  it from cancel-checkout only, never from what a request says. */
  | { id: string; op: "restore"; sha: string; destPath: string }
  /** An older version as a copy to look at, outside the vaults. Rust chooses the
   *  place (`copy_dest`), never a request. */
  | { id: string; op: "versionCopy"; sha: string; destPath: string }
  | { id: string; op: "ledger"; path: string }
  | { id: string; op: "add"; path: string };

/** The sync ledger's key for a vault-relative path (as useAddLocalFile keys it). */
function ledgerKey(relativePath: string): string {
  return relativePath.split("/").map(sanitizePathSegment).join("/");
}

/** The task pane has no "Check in anyway". */
export const STALE_IN_ADDIN = "To keep your copy anyway, check it in from the Helios window.";

/** Said in Helios too, and by the system when allowed: the person is looking at
 *  SOLIDWORKS, and its pane replaces an error with the status a moment later. */
function say(message: string): void {
  toast(message, "error");
  void osNotify("Helios Vault", message);
}

/**
 * Decide whether a bridge `getLatest` write should be skipped to prevent
 * clobbering an unsaved local edit.
 *
 * Mirrors the guard in useVaultDropImport.ts (~283-291) and the model described
 * in useAutoSync.ts (~281-293):
 *   - file absent           → safe to write (no local copy exists)
 *   - file present, read-only → safe to write (clean synced copy, no edits)
 *   - file present, writable  → SKIP (may hold unsaved edits — err on safe side)
 *
 * `destWritable` should be derived as `stat().readonly !== true` (with `catch
 * → true` so an unreadable stat is treated as writable / skip).
 */
export function shouldSkipBridgeOverwrite(
  destExists: boolean,
  destWritable: boolean,
): boolean {
  return destExists && destWritable;
}

/** True iff `rel` is a plain relative path fully contained in the vault subtree:
 *  no `..`/`.` segments, no leading slash, no Windows drive/UNC root, no empty
 *  segments. The `startsWith` containment check in `resolveVaultForPath` is
 *  purely lexical, so on its own a path like `<vroot>/../../secret` passes it
 *  while the file actually opened (`absolutePath`, which useAddLocalFile reads
 *  verbatim) escapes the vault — a bridge caller with the loopback token could
 *  pull an arbitrary local file (e.g. an SSH key) into the vault. Requiring the
 *  relative remainder to be traversal-free closes that. Exported for tests. */
export function isSafeVaultRelativePath(rel: string): boolean {
  if (rel === "") return false; // the vault root itself, not a file
  if (rel.startsWith("/")) return false; // absolute
  if (/^[a-zA-Z]:/.test(rel)) return false; // Windows drive-relative (C:foo)
  return rel.split("/").every((seg) => seg !== "" && seg !== "." && seg !== "..");
}

/** A copy of a version goes in the `Helios versions` folder Rust names, two levels
 *  deep, and never inside the Helios folder. Exported for tests. */
export function isVersionCopyPath(path: string, root: string | null): boolean {
  const p = path.replace(/\\/g, "/");
  const bits = p.split("/");
  if (bits.some((b) => b === ".." || b === ".")) return false;
  if (bits.at(-3) !== "Helios versions" || !/^[0-9a-f]{12}$/.test(bits.at(-2) ?? "") || !/ \(v\d+\)(\.[^.]+)?$/.test(bits.at(-1) ?? "")) return false;
  const r = root?.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  return !r || !p.toLowerCase().startsWith(`${r}/`);
}

/** Resolve which vault a local path belongs to (it lives at
 *  `<root>/<sanitize(vaultName)>/<relativePath>`), so an untracked file can be
 *  added to the right vault. Returns null for anything that doesn't resolve to a
 *  real file genuinely under a vault folder — including lexically-contained but
 *  traversing paths (see isSafeVaultRelativePath). Exported for tests. */
export function resolveVaultForPath(
  path: string,
  root: string | null,
  vaults: Vault[] | null,
): { vaultId: string; relativePath: string } | null {
  if (!root || !vaults) return null;
  const rootFwd = root.replace(/\\/g, "/").replace(/\/+$/, "");
  const pathFwd = path.replace(/\\/g, "/");
  const lower = pathFwd.toLowerCase();
  // Collect ALL matches rather than returning the first. The prefix test is
  // case-insensitive (Windows paths are), so vaults whose names differ only by
  // case — `SDM26` and `sdm26` — share ONE on-disk directory and both match.
  // Returning the first put the add-in's check-in / getLatest on whichever
  // vault happened to sort first in the list: the same bytes could land as a
  // new version of a file in the wrong vault. Ambiguous is not resolvable, so
  // we refuse and let the caller surface it (the user renames one vault).
  const matches: Array<{ vaultId: string; relativePath: string }> = [];
  for (const v of vaults) {
    const vroot = `${rootFwd}/${sanitizeVaultName(v.name)}`;
    if (lower.startsWith(vroot.toLowerCase() + "/")) {
      const relativePath = pathFwd.slice(vroot.length + 1);
      if (!isSafeVaultRelativePath(relativePath)) return null;
      matches.push({ vaultId: v.id, relativePath });
    }
  }
  if (matches.length !== 1) return null;
  return matches[0]!;
}

export function BridgeOpHandler(): null {
  const checkIn = useCheckIn();
  const download = useDownloadVersion();
  const addFile = useAddLocalFile();
  const { root } = useVaultFolder({ vaultName: null });
  const { data: vaults } = useVaults();

  // The hooks return change identity on internal state sets; keep the latest in
  // refs so the once-registered listener always calls the current values.
  const checkInRef = useRef(checkIn.run);
  checkInRef.current = checkIn.run;
  const downloadRef = useRef(download);
  downloadRef.current = download;
  const addRef = useRef(addFile.run);
  addRef.current = addFile.run;
  const rootRef = useRef(root);
  rootRef.current = root;
  const vaultsRef = useRef<Vault[] | null>(vaults);
  vaultsRef.current = vaults;

  // The add-in checked a file out or in: the same queue as Helios's own buttons, so
  // SOLIDWORKS is asked what it did, and a refusal is said.
  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    void listen<{ path: string; readonly: boolean; marked: boolean; reason: FlipReason; reload?: boolean }>("bridge://sw-flip", ({ payload: p }) => {
      if (!p.marked) toast(p.readonly ? NOT_PROTECTED(p.path.split(/[\\/]/).pop() ?? p.path) : `${p.path.split(/[\\/]/).pop()} is checked out to you, but its copy here could not be made editable.`, "error");
      // reload: the check-out put newer bytes on disk, and SOLIDWORKS may hold the older ones.
      flipSwReadonly(p.path, p.readonly, { reason: p.reason, reload: p.reload === true });
      // The lock list here may not say so yet, and sync goes by it.
      notifyLockChange();
    }).then((u) => (active ? (unlisten = u) : u()), () => {});
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  // A refusal the person has to read, and the version a check-out or cancel
  // found the copy to be (the base its next check-in sends).
  useEffect(() => {
    let active = true;
    const off: (() => void)[] = [];
    const keep = (u: () => void) => (active ? off.push(u) : u());
    void listen<{ message: string }>("bridge://note", ({ payload: p }) => {
      if (typeof p?.message === "string" && p.message) say(p.message);
    }).then(keep, () => {});
    void listen<{ path: string; sha: string }>("bridge://ledger", ({ payload: p }) => {
      const at = resolveVaultForPath(p.path, rootRef.current, vaultsRef.current);
      if (at && p.sha) void ledgerRecord(at.vaultId, ledgerKey(at.relativePath), p.sha);
    }).then(keep, () => {});
    return () => {
      active = false;
      for (const u of off) u();
    };
  }, []);

  // What the bridge does by itself for the add-in (a lock, a hash) holds the updater's
  // countdown as well.
  useEffect(() => {
    let active = true;
    let off: (() => void) | undefined;
    let release: (() => void) | null = null;
    void listen<number>("bridge://busy", ({ payload: n }) => {
      if (n > 0) release ??= registerBusy("vault:bridge", "The vault is sending or getting files");
      else {
        release?.();
        release = null;
      }
    }).then((u) => (active ? (off = u) : u()), () => {});
    return () => {
      active = false;
      off?.();
      release?.();
    };
  }, []);

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    const announce = (ready: boolean) => {
      try {
        void invoke("bridge_ui_ready", { ready }).catch(() => {});
      } catch {
        // Not under Tauri.
      }
    };

    void listen<OpPayload>("bridge://op", async (event) => {
      const p = event.payload;
      const ended = beginBridgeOp(p.id);
      const release = p.op === "ledger" ? null : holdVault();
      const respond = (result: Record<string, unknown>) =>
        void invoke("bridge_respond", { reply: { id: p.id, result } }).catch(() => {});
      try {
        if (p.op === "checkin") {
          // Containment: only read working copies inside the vault tree. Same
          // class as the `add` fix below — without this, a bridge caller with
          // the loopback token could exfiltrate any local file (SSH keys, …)
          // into the vault as a "new version".
          const resolved = resolveVaultForPath(p.path, rootRef.current, vaultsRef.current);
          if (!resolved) {
            // Also fires when the path is ambiguous (two vault names collapse
            // to the same on-disk folder) — we refuse rather than guess.
            respond({
              ok: false,
              error: "path isn't under your Helios vault folder, or matches more than one vault",
            });
            return;
          }
          const rel = ledgerKey(resolved.relativePath);
          const name = p.path.split(/[\\/]/).pop();
          const mtime = await mtimeOf(p.path);
          const bytes = await readFile(p.path);
          const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
          // The version this copy was made from, as the Helios window sends it:
          // the server then refuses instead of putting an older copy on top of
          // a teammate's newer version. No entry means no base, not a refusal.
          const baseSha = p.draft ? null : (await ledgerShaFor(resolved.vaultId, rel)) || null;
          let why: string | null = null;
          const ver = await checkInRef.current(p.fileId, buf, p.comment ?? null, {
            source: "bridge",
            fileName: name,
            baseSha,
            latestSha: p.latestSha ?? null,
            onError: (e) => { why = e.message; },
          });
          if (!ver) {
            const stale = isStaleBaseError(why);
            const error = stale ? `${why} ${STALE_IN_ADDIN}` : why ?? "check-in failed";
            if (stale) say(`${name}: ${error}`);
            respond({ ok: false, error });
            return;
          }
          // Saved again while the upload ran: the disk no longer holds what was
          // checked in, so it is neither recorded nor made read-only (Rust skips
          // the mark on savedAgain), as in the Helios window.
          const after = await mtimeOf(p.path);
          const savedAgain = mtime !== null && after !== null && after !== mtime;
          if (savedAgain) say(`${name} was saved again during check-in. Your newer edit was left writable; check it out and in again to keep it.`);
          // Without this the entry kept naming the version before, and the next
          // check-in of this file was refused as stale against the person's own.
          else void ledgerRecord(resolved.vaultId, rel, ver.sha256);
          respond({ ok: true, versionNum: ver.version_num, versionId: ver.id, savedAgain });
        } else if (p.op === "ledger") {
          // What this computer last put at the path. Only a live entry counts:
          // a copy that went away, or a deleted file's, proves nothing.
          const at = resolveVaultForPath(p.path, rootRef.current, vaultsRef.current);
          const e = at ? (await loadLedger(at.vaultId)).entries[normalizePathForCompare(ledgerKey(at.relativePath))] : undefined;
          respond({ ok: true, sha: e && !e.deletedAt && !e.away && e.sha256 ? e.sha256 : null });
        } else if (p.op === "getLatest" || p.op === "restore") {
          // Containment: only write inside the vault tree. Without this the op
          // is an arbitrary-file-WRITE primitive (drop an attacker-chosen blob
          // at any path, e.g. a Startup folder) for anyone holding the
          // loopback token.
          const resolvedDest = resolveVaultForPath(p.destPath, rootRef.current, vaultsRef.current);
          if (!resolvedDest) {
            respond({
              ok: false,
              error:
                "destination isn't under your Helios vault folder, or matches more than one vault",
            });
            return;
          }
          // Guard: refuse to clobber a writable destination — it may hold
          // unsaved edits. Mirrors useVaultDropImport.ts ~283-291 and the
          // model in useAutoSync.ts ~281-293. Unknown stat → treat as writable.
          // Not for a restore: its copy is checked out, so always writable,
          // which is why the undo of a check-out never put anything back.
          const destExists = p.op === "getLatest" && (await exists(p.destPath));
          const destWritable = destExists
            ? await stat(p.destPath)
                .then((info) => (info as { readonly?: boolean }).readonly !== true)
                .catch(() => true)
            : false;
          if (shouldSkipBridgeOverwrite(destExists, destWritable)) {
            console.warn(`[vault] bridge getLatest skipped — writable copy at ${p.destPath}`);
            respond({ ok: false, error: "Would overwrite a checked-out copy — skipped" });
            return;
          }
          // Saved while the bytes were on their way: that newer save stays.
          const before = await mtimeOf(p.destPath);
          const stillOk = async () => (await mtimeOf(p.destPath)) === before;
          const ok = await downloadRef.current.run(p.sha, p.destPath, undefined, stillOk);
          // Record the materialization in the sync ledger (T6), keyed the same
          // way useAddLocalFile keys it (sanitized vault-relative segments).
          // Without this a bridge-materialized file was un-ledgered: after a
          // vault-side delete reaped it and the add-in wrote it back, auto-add
          // saw an un-ledgered unmatched file and resurrected the deleted row.
          if (ok) void ledgerRecord(resolvedDest.vaultId, ledgerKey(resolvedDest.relativePath), p.sha);
          // The reason goes back: a file SOLIDWORKS holds open cannot be replaced.
          respond(ok ? { ok: true } : { ok: false, error: downloadRef.current.errorRef?.current?.message ?? "download failed" });
        } else if (p.op === "versionCopy") {
          // The other way round from the rest: it must NOT be in a vault folder,
          // where it would be taken for a file somebody put there.
          if (!isVersionCopyPath(p.destPath, rootRef.current)) {
            respond({ ok: false, error: "that is not a place for copies of versions" });
            return;
          }
          const ok = await downloadRef.current.run(p.sha, p.destPath);
          respond(ok ? { ok: true } : { ok: false, error: downloadRef.current.errorRef?.current?.message ?? "download failed" });
        } else if (p.op === "add") {
          const resolved = resolveVaultForPath(p.path, rootRef.current, vaultsRef.current);
          if (!resolved) {
            respond({
              ok: false,
              error: "file isn't under your Helios vault folder, or matches more than one vault",
            });
            return;
          }
          const local: LocalFile = {
            basename: resolved.relativePath.split("/").pop() ?? resolved.relativePath,
            relativePath: resolved.relativePath,
            absolutePath: p.path,
            sha256: "", // empty → useAddLocalFile reads + hashes the file itself
            sizeBytes: 0,
          };
          const res = await addRef.current(resolved.vaultId, local, undefined, "bridge");
          respond(res.ok
            ? { ok: true, lockAcquired: res.lockAcquired, alreadyExisted: res.alreadyExisted }
            : { ok: false, error: res.error });
        } else {
          respond({ ok: false, error: "unknown bridge op" });
        }
      } catch (e) {
        respond({ ok: false, error: e instanceof Error ? e.message : String(e) });
      } finally {
        ended();
        release?.();
      }
    }).then((u) => {
      if (active) {
        unlisten = u;
        // Only now can an op be run: the bridge refuses them until it hears so.
        announce(true);
      } else u();
    }, () => {});

    return () => {
      active = false;
      announce(false);
      unlisten?.();
    };
  }, []);

  return null;
}
