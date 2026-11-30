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
import { ledgerRecord } from "./data/sync-ledger";
import { sanitizePathSegment } from "./data/folder-paths";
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
  | { id: string; op: "checkin"; fileId: string; path: string; comment: string | null }
  | { id: string; op: "getLatest"; sha: string; destPath: string }
  | { id: string; op: "add"; path: string };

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
  const downloadRef = useRef(download.run);
  downloadRef.current = download.run;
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
    void listen<{ path: string; readonly: boolean; marked: boolean; reason: FlipReason }>("bridge://sw-flip", ({ payload: p }) => {
      if (!p.marked) toast(p.readonly ? NOT_PROTECTED(p.path.split(/[\\/]/).pop() ?? p.path) : `${p.path.split(/[\\/]/).pop()} is checked out to you, but its copy here could not be made editable.`, "error");
      flipSwReadonly(p.path, p.readonly, { reason: p.reason });
      // The lock list here may not say so yet, and sync goes by it.
      notifyLockChange();
    }).then((u) => (active ? (unlisten = u) : u()), () => {});
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;

    void listen<OpPayload>("bridge://op", async (event) => {
      const p = event.payload;
      const respond = (result: Record<string, unknown>) =>
        void invoke("bridge_respond", { reply: { id: p.id, result } }).catch(() => {});
      try {
        if (p.op === "checkin") {
          // Containment: only read working copies inside the vault tree. Same
          // class as the `add` fix below — without this, a bridge caller with
          // the loopback token could exfiltrate any local file (SSH keys, …)
          // into the vault as a "new version".
          if (!resolveVaultForPath(p.path, rootRef.current, vaultsRef.current)) {
            // Also fires when the path is ambiguous (two vault names collapse
            // to the same on-disk folder) — we refuse rather than guess.
            respond({
              ok: false,
              error: "path isn't under your Helios vault folder, or matches more than one vault",
            });
            return;
          }
          const bytes = await readFile(p.path);
          const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
          let why: string | null = null;
          const ver = await checkInRef.current(p.fileId, buf, p.comment ?? null, {
            source: "bridge",
            fileName: p.path.split(/[\\/]/).pop(),
            onError: (e) => { why = e.message; },
          });
          respond(ver
            ? { ok: true, versionNum: ver.version_num, versionId: ver.id }
            : { ok: false, error: why ?? "check-in failed" });
        } else if (p.op === "getLatest") {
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
          const destExists = await exists(p.destPath);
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
          const ok = await downloadRef.current(p.sha, p.destPath);
          // Record the materialization in the sync ledger (T6), keyed the same
          // way useAddLocalFile keys it (sanitized vault-relative segments).
          // Without this a bridge-materialized file was un-ledgered: after a
          // vault-side delete reaped it and the add-in wrote it back, auto-add
          // saw an un-ledgered unmatched file and resurrected the deleted row.
          if (ok) {
            const rel = resolvedDest.relativePath.split("/").map(sanitizePathSegment).join("/");
            void ledgerRecord(resolvedDest.vaultId, rel, p.sha);
          }
          respond(ok ? { ok: true } : { ok: false, error: "download failed" });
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
      }
    }).then((u) => {
      if (active) unlisten = u;
      else u();
    });

    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  return null;
}
