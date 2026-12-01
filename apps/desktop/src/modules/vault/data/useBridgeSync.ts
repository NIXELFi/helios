import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useSession, useSupabaseClientOrNull, useUser } from "@helios/auth";
import { loadConnection } from "../../../auth/connection";
import { sanitizePathSegment } from "./folder-paths";
import { sanitizeVaultName, useVaultFolder } from "./useVaultFolder";
import { fetchAllRows } from "./paginate";
import { subscribeLockChanges } from "./lock-events";
import { subscribeVaultEvents } from "./vault-events";
import { fetchVaultCursor } from "./vault-cursor";
import { useInterval } from "./useInterval";
import { fetchDirectory } from "./usePeopleNames";
import { leaveOutTest, parseLeaveOut } from "./leave-out";
import { useAllMyLeaveOut } from "./useLeaveOut";
import { useTheme } from "../../../lib/theme";
import { useAllDownloadModes } from "./useDownloadMode";
import { faceFill } from "../../../next/kit/people";
import { syncStore, useStoreSlice, vaultStore } from "../../../next/vault/services/store";
import { activeBridgeOps } from "./bridge-ops";
import type { Folder, Lock, Vault, VaultFile } from "./types";

/**
 * Feeds the SOLIDWORKS add-in bridge (apps/desktop/src-tauri/src/bridge/): the
 * current Supabase session + a snapshot of EVERY vault the user can access, so
 * the localhost API can answer status / versions / checkout for a file open in
 * SOLIDWORKS no matter which vault it belongs to — even while Helios is
 * minimized in the tray.
 *
 * Self-fetching (no props) and mounted once in the Shell, so it stays current
 * across every module and right after launch.
 *
 * PERFORMANCE (this is mounted app-wide and runs on lock changes, so it must
 * never block the main thread):
 *   - Path resolution is the expensive part (one path per file across all
 *     vaults). It's memoized on the structural inputs (files/folders/vaults/root)
 *     and uses an O(1) folder-id map with a depth guard — NOT the O(folders)
 *     recursive scan, which froze the UI on check-out when run over 13k+ files.
 *   - The snapshot push is debounced and only merges lock state onto the
 *     memoized paths, so a check-out (which fires a lock change) does cheap work
 *     off the click path instead of rebuilding every path synchronously.
 *   - The slow interval only ASKS each vault whether it changed (its counts,
 *     one small call) and pulls the files and folders of a vault that did. It
 *     used to pull every live file of every vault each time: 18 pages per
 *     machine every 5 minutes, for a day in which 2 files were added.
 *   - Locks (which change on every check-in/out) refresh on a fast, cheap
 *     interval + the in-app bus.
 */
const FILES_REFRESH_MS = 300_000; // 5 min — files/folders/vaults change rarely
const LOCKS_REFRESH_MS = 30_000; // 30 s — locks change on every check-in/out
/** A rename, a move or the publishing of a teammate's draft (its first check-in,
 *  unchanged) moves no count. A vault that is not archived is pulled this often
 *  anyway, so the add-in's paths are at most this old. An archived
 *  vault (an old car) is pulled when its counts move, and once per session. */
export const FULL_RELOAD_MS = 900_000;

/** The first look after a sign-in, again: Helios that starts with the computer is there
 *  before the network is, and until one look succeeds the add-in is told nothing. */
export const FIRST_LOOK_MS = [2_000, 5_000, 10_000, 20_000, 30_000] as const;
const AGAIN_MS = 10_000;
/** A hidden window's timers come as late as once a minute. The bridge's ping (an event,
 *  which is not held back) makes up for a refresh that is this late. */
const LOCKS_LATE_MS = 45_000;
const FILES_LATE_MS = FILES_REFRESH_MS * 1.3;
/** Pings come every 10 s at the latest while an add-in is there. */
const SLEPT_MS = 60_000;
/** A look that is under way longer than this hangs on a dead connection. */
const LOOK_HANGS_MS = 90_000;

type VaultView = ReturnType<typeof vaultStore.get>;
let updatesMemo: { files: unknown; states: unknown; test: unknown; text: string } | null = null;
/** As text, so the same answer twice is one value; read once per list, as a store is
 *  asked on every render. Null: no Vault is open in the new look, or it has not looked yet. */
const updatesOf = (v: VaultView): string | null => {
  if (v === null || !v.vaultId || v.files === null || v.localFiles === null) return null;
  const test = v.leaveOut?.test ?? null;
  if (updatesMemo && updatesMemo.files === v.files && updatesMemo.states === v.states && updatesMemo.test === test) return updatesMemo.text;
  const ids = v.files.filter((f) => v.states.get(f.id)?.here === "behind" && !test?.(f)).slice(0, 200).map((f) => f.id);
  updatesMemo = { files: v.files, states: v.states, test, text: JSON.stringify([v.vaultId, ids]) };
  return updatesMemo.text;
};

/** Counted in steps: the bridge need not hear of every file. */
const syncOf = (s: ReturnType<typeof syncStore.get>): string | null => {
  if (!s?.enabled || !s.status.busy || s.status.totalTasks === 0) return null;
  const step = Math.max(1, Math.floor(s.status.totalTasks / 20));
  return JSON.stringify({ done: Math.floor(s.status.completedTasks / step) * step, total: s.status.totalTasks });
};

const NOBODY: ReadonlyMap<string, string> = new Map();

/** One vault's part of the snapshot, with the counts it was read at. */
interface VaultPart {
  files: VaultFile[];
  folders: Folder[];
  /** `liveFiles:versions:liveFolders`, or null when the counts could not be asked. */
  key: string | null;
  at: number;
}

/** Same rows in the same order (both pulls are ordered by id)? Then the pull
 *  changed nothing and the snapshot is not built or pushed again. */
function sameFiles(a: VaultFile[], b: VaultFile[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!, y = b[i]!;
    if (x.id !== y.id || x.folder_id !== y.folder_id || x.name !== y.name || (x.latest_version_id ?? null) !== (y.latest_version_id ?? null)) return false;
  }
  return true;
}
function sameFolders(a: Folder[], b: Folder[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!, y = b[i]!;
    if (x.id !== y.id || x.parent_id !== y.parent_id || x.name !== y.name) return false;
  }
  return true;
}

/** Slash-joined folder path via an O(1) id→folder map, with a depth guard so a
 *  malformed parent_id cycle can't stack-overflow (we run this over every
 *  vault's folders at once). */
/** Fire a bridge IPC command without ever throwing or rejecting. `invoke` can
 *  throw *synchronously* when the Tauri internals aren't present (non-Tauri
 *  contexts such as tests), so a plain `.catch()` isn't enough — we also need a
 *  try/catch around the call itself. The bridge is best-effort by design. */
function safeInvoke(cmd: string, args?: Record<string, unknown>): void {
  try {
    void invoke(cmd, args).catch(() => {});
  } catch {
    // Tauri internals absent — ignore (the add-in just won't get this update).
  }
}

// After a failed reload, skip this many interval ticks before retrying so a
// persistent error (network down, RLS denial) doesn't hammer Supabase.
const SKIP_AFTER_ERROR = 4;

/** Has this process seen "no such function" for pdm.bridge_live_files? A
 *  database that predates 20260909100400 answers that every time, so we latch
 *  it once and use the plain RLS'd table read for the rest of the session.
 *
 *  fetchAllRows flattens the PostgREST error to `new Error(message)` and drops
 *  `error.code`, so unlike the cursor probes this can only match on wording —
 *  which is fine: "Could not find the function ..." is PostgREST's own PGRST202
 *  message, and "does not exist" is Postgres 42883. */
let bridgeRpcMissing = false;
const MISSING_FUNCTION_RE = /could not find the function|does not exist/i;

/** Detect an expired/invalid-token failure. fetchAllRows flattens the PostgREST
 *  error to its message, so we match the auth-failure messages (JWT expired /
 *  invalid credentials / PGRST301) rather than an HTTP status code. */
function isAuthError(e: unknown): boolean {
  const msg = (e instanceof Error ? e.message : String(e ?? "")).toLowerCase();
  return msg.includes("jwt expired") || msg.includes("invalid authentication") ||
    msg.includes("invalid jwt") || msg.includes("pgrst301") || msg.includes("token is expired");
}

function folderSub(folderId: string | null, byId: Map<string, Folder>, depth = 0): string {
  if (!folderId || depth > 256) return "";
  const f = byId.get(folderId);
  if (!f) return "";
  const parent = folderSub(f.parent_id, byId, depth + 1);
  const name = sanitizePathSegment(f.name);
  return parent ? `${parent}/${name}` : name;
}

export function useBridgeSync(): void {
  const lastPush = useRef<{ built: unknown; locks: string; me: string | null; people: unknown; unread: unknown } | null>(null);
  const client = useSupabaseClientOrNull();
  const session = useSession();
  const user = useUser();
  const { root } = useVaultFolder({ vaultName: null });

  // Push (or clear) the session on auth change — including token refresh.
  useEffect(() => {
    if (!session?.access_token || !user) {
      // The bridge forgets what it was told, so the same list is news to it.
      lastPush.current = null;
      safeInvoke("bridge_clear_session");
      return;
    }
    const conn = loadConnection();
    if (!conn) return;
    const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
    const displayName =
      (meta.display_name as string | undefined) ??
      (meta.full_name as string | undefined) ??
      (meta.name as string | undefined) ??
      user.email ??
      null;
    safeInvoke("bridge_set_session", {
      session: {
        supabaseUrl: conn.url,
        anonKey: conn.anonKey,
        accessToken: session.access_token,
        userId: user.id,
        displayName,
        email: user.email ?? null,
      },
    });
  }, [session?.access_token, user?.id, user]);

  const userId = useRef<string | null>(user?.id ?? null);
  userId.current = user?.id ?? null;

  // Cross-vault data, fetched directly (not the per-vault hooks).
  const [vaults, setVaults] = useState<Vault[]>([]);
  const [files, setFiles] = useState<VaultFile[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [locks, setLocks] = useState<Lock[]>([]);

  // Signed-in gate for every Supabase pull below. Once the session is truly
  // gone (SIGNED_OUT — e.g. the refresh token expired on a machine left
  // running for weeks), supabase-js falls back to the anon key and every pull
  // becomes a guaranteed 401. A shop PC in exactly that state produced ~62% of
  // the project's daily Postgres errors by polling locks/files/vaults/folders
  // forever. A ref (not a dep) so the loaders don't re-create — and re-arm
  // their effects — on every benign session refresh.
  const signedInRef = useRef<boolean>(user !== null);
  signedInRef.current = user !== null;

  // Failure backoff: after a failed reload, skip the next SKIP_AFTER_ERROR
  // interval ticks before trying again, so a persistent error (network down,
  // RLS denial) doesn't hammer Supabase every interval. `skipTicks` is consumed
  // by the interval gate below and reset to 0 on any success. A ref (not state)
  // so updating it never re-renders this app-wide hook.
  const skipTicks = useRef(0);
  // Guards a single in-flight token refresh so concurrent failing loaders don't
  // each kick off their own refresh.
  const refreshing = useRef(false);

  // On an auth failure, refresh the session ONCE (the auth provider pushes the
  // new token via the session effect above and re-runs the loaders) instead of
  // blindly re-pulling the whole catalog with a dead token. Best-effort: any
  // failure just leaves the backoff in place until the next attempt.
  const refreshSession = useCallback(() => {
    if (refreshing.current || !client) return;
    refreshing.current = true;
    void (async () => {
      try {
        await (client as any).auth?.refreshSession?.();
      } catch (e) {
        console.error("useBridgeSync: session refresh failed", e);
      } finally {
        refreshing.current = false;
      }
    })();
  }, [client]);

  // Both loaders are best-effort and called from several places (initial mount,
  // lock-change bus, intervals) — they must never reject, or an unfed bridge
  // turns into an unhandled rejection. On failure we log, arm the backoff, and
  // (for an auth failure) trigger a session refresh.
  // Whether the server answered the last time it was asked. Null: not asked yet.
  const [serverOk, setServerOk] = useState<boolean | null>(null);
  // Whose files and locks have been read in full, so that there is something to say.
  const [filesFor, setFilesFor] = useState<string | null>(null);
  // Folders of vaults that could not be read: nothing is said of what is in them.
  const [unread, setUnread] = useState<readonly string[]>([]);
  const [locksFor, setLocksFor] = useState<string | null>(null);
  const loaded = useRef<{ files: string | null; locks: string | null }>({ files: null, locks: null });
  const heard = useCallback((news: { tookMs?: number; locks?: boolean; files?: boolean; serverOk: boolean; error?: string }) => {
    setServerOk(news.serverOk);
    safeInvoke("bridge_fresh", { news: { ...news, offline: typeof navigator !== "undefined" && navigator.onLine === false } });
  }, []);
  useEffect(() => {
    const off = () => heard({ serverOk: false, error: "offline" });
    window.addEventListener("offline", off);
    return () => window.removeEventListener("offline", off);
  }, [heard]);

  // The first look again, until one succeeds: by a timer, or by a ping when that is late.
  const firstTries = useRef(0);
  const hiccup = useRef(false);
  const retryAt = useRef<number | null>(null);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const kickRef = useRef<() => void>(() => {});
  const retrySoon = useCallback(() => {
    const me = userId.current;
    if (me === null || retryAt.current !== null) return;
    let wait: number = AGAIN_MS;
    if (loaded.current.files === me && loaded.current.locks === me) {
      // One hiccup: once more soon, as the add-in does nothing meanwhile. After that the
      // backoff, as before.
      if (hiccup.current) return;
      hiccup.current = true;
    } else {
      wait = FIRST_LOOK_MS[Math.min(firstTries.current, FIRST_LOOK_MS.length - 1)]!;
      firstTries.current += 1;
    }
    retryAt.current = Date.now() + wait;
    retryTimer.current = setTimeout(() => kickRef.current(), wait);
  }, []);
  useEffect(() => () => { if (retryTimer.current) clearTimeout(retryTimer.current); }, []);

  const onReloadError = useCallback((label: string, e: unknown) => {
    heard({ serverOk: false, error: (e instanceof Error ? e.message : String(e ?? "")).slice(0, 200) });
    console.error(`useBridgeSync: failed to reload ${label}`, e);
    skipTicks.current = SKIP_AFTER_ERROR;
    retrySoon();
    if (isAuthError(e)) refreshSession();
  }, [refreshSession, heard, retrySoon]);

  const locksTried = useRef(0);
  const locksSeq = useRef(0);
  const reloadLocks = useCallback(async () => {
    if (!client || !signedInRef.current) return;
    const begun = Date.now();
    locksTried.current = begun;
    const seq = ++locksSeq.current;
    const me = userId.current;
    try {
      const { rows, error } = await fetchAllRows<Lock>(
        () => (client.from("locks") as any)
          .select("*")
          .is("released_at", null)
          .order("id", { ascending: true }),
      );
      if (error) throw error;
      // A later look has begun, or somebody else has signed in: not the news it was.
      if (seq !== locksSeq.current || userId.current !== me) return;
      setLocks(rows);
      loaded.current.locks = me;
      setLocksFor(me);
      // As old as its beginning: what was written while it ran may not be in it.
      heard({ locks: true, tookMs: Math.max(0, Date.now() - begun), serverOk: true });
      hiccup.current = false;
      skipTicks.current = 0;
    } catch (e) {
      if (seq === locksSeq.current) onReloadError("locks", e);
    }
  }, [client, onReloadError, heard]);

  // Who is who, so the pane can say who has a file. Once per sign-in, and only
  // while there is a pane to say it.
  const [people, setPeople] = useState<ReadonlyMap<string, string>>(NOBODY);
  const peopleFor = useRef<string | null>(null);
  const loadPeople = useCallback(() => {
    const me = userId.current;
    if (!client || !signedInRef.current || me === null || peopleFor.current === me) return;
    peopleFor.current = me;
    void (async () => {
      try {
        const m = await fetchDirectory(client);
        if (userId.current === me) setPeople(m);
      } catch {
        // Names only: asked again at the next look.
        if (peopleFor.current === me) peopleFor.current = null;
      }
    })();
  }, [client]);

  // What was last read of each vault, for the signed-in person it was read as.
  const parts = useRef(new Map<string, VaultPart>());
  const partsFor = useRef<string | null>(null);
  const vaultsRef = useRef<Vault[]>([]);
  // Vaults the open Vault window heard a file or folder event for: a rename
  // there moves no count, so it is pulled at the next look.
  const touched = useRef(new Set<string>());
  // One look at a time: mount, a reconnect and the interval can all ask at once.
  // Whoever asks meanwhile gets one more look after it (a sign-in as somebody
  // else must not be answered with the look that began before it).
  const structureRun = useRef<Promise<void> | null>(null);
  const structureAgain = useRef(false);
  const structureTried = useRef(0);

  const reloadStructure = useCallback((): Promise<void> => {
    if (!client || !signedInRef.current) return Promise.resolve();
    if (structureRun.current && Date.now() - structureTried.current < LOOK_HANGS_MS) {
      structureAgain.current = true;
      return structureRun.current;
    }
    structureTried.current = Date.now();
    const run: Promise<void> = (async () => {
      // Live files only: without the deleted_at filter the add-in's path map
      // treated recycle-bin files as live, and a bridge getLatest could
      // re-materialize a teammate's deleted file — auto-add then resurrected
      // the soft-deleted row (the delete silently undone as a phantom re-add).
      //
      // The fast path is pdm.bridge_live_files(), a security-definer RPC that
      // returns exactly the same columns with exactly the same visibility rule
      // (live, and published or the caller's own draft) but resolves vault
      // membership once instead of per row — this pull was 14 pages at a mean
      // of 207 ms each in prod. rpc() returns a PostgrestFilterBuilder and
      // PostgREST honours filters and limit/offset on POST /rpc, so one vault
      // can be asked for and fetchAllRows' range paging works unchanged.
      const filesViaRpc = (vaultId: string) => () => (client.rpc("bridge_live_files") as any)
        .eq("vault_id", vaultId)
        .order("id", { ascending: true });
      const filesViaTable = (vaultId: string) => () => (client.from("files") as any)
        .select("id,vault_id,folder_id,name,latest_version_id")
        .is("deleted_at", null)
        .eq("vault_id", vaultId)
        .order("id", { ascending: true });
      const loadFiles = async (vaultId: string): Promise<{ rows: VaultFile[]; error: Error | null }> => {
        if (!bridgeRpcMissing) {
          const res = await fetchAllRows<VaultFile>(filesViaRpc(vaultId));
          if (!res.error) return res;
          // Anything other than "the migration isn't applied here" is a real
          // failure and must surface (backoff + session refresh), not silently
          // fall back to the expensive read.
          if (!MISSING_FUNCTION_RE.test(res.error.message)) return res;
          bridgeRpcMissing = true;
        }
        return fetchAllRows<VaultFile>(filesViaTable(vaultId));
      };
      const loadFolders = (vaultId: string) => fetchAllRows<Folder>(() => (client.from("folders") as any)
        .select("id,vault_id,parent_id,name").eq("vault_id", vaultId).order("id", { ascending: true }));

      const me = userId.current;
      if (partsFor.current !== me) {
        // Somebody else signed in: what the last person could see does not carry over.
        parts.current.clear();
        partsFor.current = me;
      }
      const held = parts.current;
      let changed = false;
      let firstErr: unknown = null;
      // The list of vaults came, so the server answers; and of one of them, at least.
      let listed = false, some = false;
      try {
        // `*`: four rows, and `archived` is not there on an older database.
        const v = await fetchAllRows<Vault>(() => (client.from("vaults") as any)
          .select("*").order("id", { ascending: true }));
        // fetchAllRows resolves with an error field rather than rejecting.
        if (v.error) throw v.error;
        listed = true;
        const was = vaultsRef.current;
        if (was.length !== v.rows.length || was.some((w, i) => w.id !== v.rows[i]!.id || w.name !== v.rows[i]!.name || JSON.stringify(w.leave_out ?? null) !== JSON.stringify(v.rows[i]!.leave_out ?? null))) changed = true;
        vaultsRef.current = v.rows;
        for (const id of [...held.keys()]) {
          if (!v.rows.some((x) => x.id === id)) { held.delete(id); changed = true; }
        }
        const now = Date.now();
        const results = await Promise.allSettled(v.rows.map(async (vault) => {
          const had = held.get(vault.id);
          // Counts only, and not the lock count: locks have their own pull.
          // Not answered means not known, which is pulled (see fetchVaultCursor).
          let key: string | null = null;
          try {
            const c = await fetchVaultCursor(client as any, vault.id);
            key = `${c.liveFiles}:${c.versions}:${c.liveFolders}`;
          } catch {
            key = null;
          }
          const due = !had || key === null || key !== had.key || touched.current.has(vault.id) ||
            (vault.archived !== true && now - had.at >= FULL_RELOAD_MS);
          if (!due) return;
          const wasTouched = touched.current.delete(vault.id);
          const [f, fo] = await Promise.all([loadFiles(vault.id), loadFolders(vault.id)]);
          const err = f.error ?? fo.error;
          if (err) {
            // The event is not answered yet.
            if (wasTouched) touched.current.add(vault.id);
            throw err;
          }
          if (had && sameFiles(had.files, f.rows) && sameFolders(had.folders, fo.rows)) {
            held.set(vault.id, { ...had, key, at: now });
            return;
          }
          held.set(vault.id, { files: f.rows, folders: fo.rows, key, at: now });
          changed = true;
        }));
        firstErr = results.find((r): r is PromiseRejectedResult => r.status === "rejected")?.reason ?? null;
        some = v.rows.length === 0 || results.some((r, i) => r.status === "fulfilled" && held.has(v.rows[i]!.id));
      } catch (e) {
        firstErr = e;
      }
      // What did arrive is kept and shown, also when another vault's pull failed.
      if (userId.current !== me) {
        // Signed out or somebody else meanwhile: none of this is theirs.
        held.clear();
        partsFor.current = null;
      } else if (changed) {
        const all = [...held.values()];
        setVaults(vaultsRef.current);
        setFiles(all.flatMap((p) => p.files));
        setFolders(all.flatMap((p) => p.folders));
      }
      // One vault that cannot be read (its rows, its rights) says nothing about the server
      // nor about the others.
      const fine = listed && some;
      if (fine && userId.current === me) {
        const missing = vaultsRef.current.filter((x) => !held.has(x.id)).map((x) => sanitizeVaultName(x.name));
        setUnread((u) => (u.length === missing.length && u.every((x, k) => x === missing[k]) ? u : missing));
        loaded.current.files = me;
        setFilesFor(me);
      }
      if (firstErr && !fine) onReloadError("vault structure", firstErr);
      else if (firstErr) {
        console.error("useBridgeSync: a vault could not be read", firstErr);
        heard({ files: true, serverOk: true, error: (firstErr instanceof Error ? firstErr.message : String(firstErr)).slice(0, 200) });
        if (isAuthError(firstErr)) refreshSession();
        else retrySoon();
      } else {
        skipTicks.current = 0;
        heard({ files: true, serverOk: true });
      }
    })().finally(() => {
      // One that hung and was given up on does not end the one after it.
      if (structureRun.current !== run) return;
      structureRun.current = null;
      if (structureAgain.current) {
        structureAgain.current = false;
        void reloadRef.current();
      }
    });
    structureRun.current = run;
    return run;
  }, [client, onReloadError, heard, refreshSession, retrySoon]);
  const reloadRef = useRef(reloadStructure);
  reloadRef.current = reloadStructure;

  // Is the SOLIDWORKS add-in currently connected? The bridge snapshot (and its
  // locks) are consumed ONLY by the add-in, so with no add-in we skip the
  // periodic Supabase pulls entirely — that's where the idle-session egress
  // went. `invoke` can throw synchronously off Tauri (tests); treat any failure
  // as "not connected".
  const addinActive = useCallback(async (): Promise<boolean> => {
    try {
      return (await invoke("bridge_addin_active")) === true;
    } catch {
      return false;
    }
  }, []);

  // Everything, now, whatever the backoff says: the network is back, the computer is
  // awake, the sign-in was renewed, or the first look is due again.
  const kick = useCallback(() => {
    if (retryTimer.current) clearTimeout(retryTimer.current);
    retryTimer.current = null;
    retryAt.current = null;
    void (async () => {
      if (!signedInRef.current || !(await addinActive())) return;
      skipTicks.current = 0;
      void reloadStructure();
      void reloadLocks();
      loadPeople();
    })();
  }, [addinActive, reloadStructure, reloadLocks, loadPeople]);
  kickRef.current = kick;

  // Another person: their first look is yet to come.
  useEffect(() => {
    firstTries.current = 0;
    retryAt.current = null;
    loaded.current = { files: null, locks: null };
    setFilesFor(null);
    setUnread([]);
    setLocksFor(null);
  }, [user?.id]);

  useEffect(() => {
    window.addEventListener("online", kick);
    return () => window.removeEventListener("online", kick);
  }, [kick]);

  // A renewed sign-in, while the first look has not succeeded.
  useEffect(() => {
    const me = userId.current;
    if (session?.access_token && me !== null && (loaded.current.files !== me || loaded.current.locks !== me) && firstTries.current > 0) kick();
  }, [session?.access_token, kick]);

  // The bridge asks whether this window is there. Answered at once; and, since an event
  // is not held back as a hidden window's timers are, what is late is done now.
  const pinged = useRef(0);
  useEffect(() => {
    let cancelled = false;
    const offs: (() => void)[] = [];
    const keep = (u: () => void) => (cancelled ? u() : offs.push(u));
    const onPing = () => {
      safeInvoke("bridge_ui_beat", { ops: activeBridgeOps() });
      const now = Date.now();
      const gap = pinged.current === 0 ? 0 : now - pinged.current;
      pinged.current = now;
      if (!signedInRef.current) return;
      if (gap > SLEPT_MS || (retryAt.current !== null && now >= retryAt.current)) kickRef.current();
      else {
        const late = skipTicks.current > 0 ? SKIP_AFTER_ERROR + 1 : 1;
        if (locksTried.current > 0 && now - locksTried.current >= LOCKS_LATE_MS * late) void reloadLocks();
        if (structureTried.current > 0 && now - structureTried.current >= FILES_LATE_MS) void reloadRef.current();
      }
    };
    try {
      void listen("bridge://ping", onPing).then(keep, () => {});
      // A write of the add-in's that the server did not answer.
      void listen("bridge://refresh-locks", () => void reloadLocks()).then(keep, () => {});
      void listen("bridge://refresh-session", () => refreshSession()).then(keep, () => {});
    } catch {
      // Not under Tauri (tests).
    }
    return () => {
      cancelled = true;
      for (const u of offs) u();
    };
  }, [reloadLocks, refreshSession]);

  // Re-fetch on sign-in (user?.id), not only on mount: the first mount can fire
  // BEFORE the session is restored from storage, so the queries return 0 rows
  // under RLS. Gated on the add-in being connected — with no add-in there's
  // nothing to feed, and a (re)connect fires an immediate refresh via the event
  // below, so the snapshot still populates the moment it's needed.
  useEffect(() => {
    // Sign-OUT also lands here (user?.id -> undefined); the loaders' signed-in
    // gate makes that a no-op instead of four dead-token pulls.
    void (async () => {
      if (await addinActive()) {
        void reloadStructure();
        void reloadLocks();
        loadPeople();
      }
    })();
  }, [reloadStructure, reloadLocks, loadPeople, addinActive, user?.id]);

  // The bridge asks for an immediate snapshot the moment the add-in (re)connects
  // (see the guard in bridge/server.rs), so it never waits a whole interval for
  // data after SOLIDWORKS opens.
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void (async () => {
      try {
        const un = await listen("bridge://addin-connected", () => {
          void reloadStructure();
          void reloadLocks();
          loadPeople();
        });
        if (cancelled) un();
        else unlisten = un;
      } catch {
        // Not running under Tauri (tests) — no event channel.
      }
    })();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [reloadStructure, reloadLocks, loadPeople]);

  // Lock mutations refresh the bridge snapshot only while the add-in is
  // connected (its sole consumer); a (re)connect fires an immediate reload via
  // the event above, so nothing is lost by skipping the pull when it is absent.
  useEffect(
    () => subscribeLockChanges(() => {
      void (async () => { if (await addinActive()) void reloadLocks(); })();
    }),
    [reloadLocks, addinActive],
  );

  // A file or folder event in the open Vault window: that vault is pulled at the
  // next look whatever its counts say.
  useEffect(() => {
    const offs = vaults.map((v) => subscribeVaultEvents(v.id, (table) => {
      if (table === "files" || table === "folders") touched.current.add(v.id);
    }));
    return () => { for (const off of offs) off(); };
  }, [vaults]);

  // Periodic refreshes, but only while the add-in is connected — an idle session
  // (no SOLIDWORKS) does zero bridge network traffic. The cheap addinActive()
  // check is a local IPC call, not a network request. After a failed reload the
  // backoff (skipTicks) elapses a few ticks before retrying, shared across both
  // intervals so a persistent error doesn't hammer Supabase every cycle.
  const backoffElapsed = useCallback((): boolean => {
    if (skipTicks.current > 0) { skipTicks.current -= 1; return false; }
    return true;
  }, []);
  // Also gated on a live sign-in: with the session gone every pull is a
  // guaranteed anon 401, so the intervals stop entirely (delay null) and
  // re-arm the moment someone signs back in.
  useInterval(
    () => void (async () => { if (backoffElapsed() && await addinActive()) { void reloadStructure(); loadPeople(); } })(),
    client && user ? FILES_REFRESH_MS : null,
  );
  useInterval(
    () => void (async () => { if (backoffElapsed() && await addinActive()) void reloadLocks(); })(),
    client && user ? LOCKS_REFRESH_MS : null,
  );

  // Expensive path resolution, memoized on the structural inputs only — so a
  // lock change (frequent) does NOT recompute every path.
  const leftOutHere = useAllMyLeaveOut();
  const built = useMemo(() => {
    if (!root) return null;
    // Only the folder rows of a vault are looked at for it: ids are unique.
    const mine = JSON.parse(leftOutHere) as Record<string, unknown>;
    const leftOut = new Map(vaults.map((v) => [v.id, leaveOutTest(parseLeaveOut(v.leave_out), parseLeaveOut(mine[v.id]), folders)]));
    const cleanRoot = root.replace(/[\\/]+$/, "");
    const folderById = new Map(folders.map((f) => [f.id, f]));
    const nameByVault = new Map(vaults.map((v) => [v.id, v.name]));
    const base = files.flatMap((f) => {
      const vaultName = nameByVault.get(f.vault_id);
      if (!vaultName) return [];
      const vaultRoot = `${cleanRoot}/${sanitizeVaultName(vaultName)}`;
      const sub = folderSub(f.folder_id, folderById);
      const fileName = sanitizePathSegment(f.name);
      const localPath = sub ? `${vaultRoot}/${sub}/${fileName}` : `${vaultRoot}/${fileName}`;
      return [{
        fileId: f.id,
        vaultId: f.vault_id,
        vaultName,
        localPath,
        name: f.name,
        latestVersionId: f.latest_version_id ?? null,
        ...(leftOut.get(f.vault_id)?.(f) ? { leftOut: true } : {}),
      }];
    });
    return { cleanRoot, base };
  }, [files, folders, vaults, root, leftOutHere]);

  // The directory lists every account there is: who is not in it has none anymore.
  const names = useMemo(() => (user ? Object.fromEntries(people) : {}), [people, user]);

  // Merge lock state onto the memoized paths and push — debounced, off the
  // synchronous lock-change/click path. Compared first, so an identical snapshot
  // doesn't re-cross the IPC boundary: by the paths (they only change identity
  // when a pull changed something) and the locks. Not by the whole snapshot as
  // JSON, which was megabytes on every lock refresh.
  useEffect(() => {
    // Before both were read, an empty list would say "not in the vault, nobody has it".
    if (!built || !user || filesFor !== user.id || locksFor !== user.id) return;
    const handle = setTimeout(() => {
      const lockByFile = new Map<string, Lock>();
      let lockSig = "";
      for (const l of locks) {
        if (l.released_at) continue;
        lockByFile.set(l.file_id, l);
        lockSig += `${l.file_id}:${l.user_id}:${l.acquired_at ?? ""},`;
      }
      const myId = user?.id ?? null;
      const was = lastPush.current;
      if (was && was.built === built && was.locks === lockSig && was.me === myId && was.people === names && was.unread === unread) return;
      lastPush.current = { built, locks: lockSig, me: myId, people: names, unread };
      const snapFiles = built.base.map((b) => {
        const lock = lockByFile.get(b.fileId) ?? null;
        return {
          ...b,
          lock: lock ? { userId: lock.user_id, byMe: lock.user_id === myId, name: names[lock.user_id] ?? null, since: lock.acquired_at ?? null } : null,
        };
      });
      safeInvoke("bridge_set_snapshot", { snapshot: { vaultRoot: built.cleanRoot, files: snapFiles, userId: myId, unread } });
    }, 400);
    return () => clearTimeout(handle);
  }, [built, locks, names, user, filesFor, locksFor, unread]);

  // How the pane should look, and the authors in a version list.
  const theme = useTheme();
  const modes = useAllDownloadModes();
  const autoSync = useMemo(
    () => JSON.stringify(Object.fromEntries(vaults.map((v) => [v.id, v.archived !== true && modes[v.id] === "auto"]))),
    [vaults, modes],
  );
  // The new look's Vault knows what is older here and what a pass is doing. The
  // classic one keeps that to itself: then nothing is said, not "nothing".
  const updates = useStoreSlice(vaultStore, updatesOf);
  const sync = useStoreSlice(syncStore, syncOf);
  useEffect(() => {
    const [updatesFor, ids] = updates === null ? [null, []] : (JSON.parse(updates) as [string, string[]]);
    safeInvoke("bridge_set_ui", {
      ui: {
        theme,
        people: names,
        faces: Object.fromEntries(Object.values(names).map((n) => [n, faceFill(n)])),
        serverOk,
        autoSync: JSON.parse(autoSync) as Record<string, boolean>,
        sync: sync === null ? null : (JSON.parse(sync) as { done: number; total: number }),
        updatesFor,
        updates: ids,
        noFolder: !root,
        root: root ?? null,
      },
    });
  }, [theme, names, serverOk, autoSync, sync, updates, root]);
}
