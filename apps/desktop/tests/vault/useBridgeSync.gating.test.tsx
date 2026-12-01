import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { SupabaseAuthProvider } from "@helios/auth";
import type { ReactNode } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * What the bridge feed asks Supabase for while the add-in is connected. It used
 * to pull every live file of every vault on each look (18 pages per machine
 * every 5 minutes); now a look asks each vault for its counts and pulls only a
 * vault that changed.
 */

const pushes: unknown[] = [];
const uis: { theme: string; people: Record<string, string>; faces: Record<string, string>; serverOk: boolean | null; autoSync: Record<string, boolean>; updatesFor: string | null; updates: string[] }[] = [];
const beats: string[][] = [];
const news: { tookMs?: number; locks?: boolean; files?: boolean; serverOk: boolean; error?: string }[] = [];
const invokeMock = vi.fn((cmd: string, args?: { snapshot?: unknown; ui?: (typeof uis)[number]; ops?: string[]; news?: (typeof news)[number] }) => {
  if (cmd === "bridge_ui_beat") beats.push(args!.ops!);
  if (cmd === "bridge_fresh") news.push(args!.news!);
  if (cmd === "bridge_set_ui" && args?.ui) uis.push(args.ui);
  if (cmd === "bridge_addin_active") return Promise.resolve(true);
  if (cmd === "bridge_set_snapshot") pushes.push(args?.snapshot);
  return Promise.resolve(null);
});
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...(a as [string])) }));

let connectHandler: (() => void) | null = null;
const handlers = new Map<string, () => void>();
const ping = () => act(async () => { handlers.get("bridge://ping")?.(); });
vi.mock("@tauri-apps/api/event", () => ({
  listen: (name: string, cb: () => void) => {
    if (name === "bridge://addin-connected") connectHandler = cb;
    handlers.set(name, cb);
    return Promise.resolve(() => {});
  },
}));
vi.mock("../../src/modules/vault/data/useVaultFolder", async (orig) => ({
  ...(await orig<typeof import("../../src/modules/vault/data/useVaultFolder")>()),
  useVaultFolder: () => ({ root: "C:/Vault" }),
}));

import { useBridgeSync, FULL_RELOAD_MS, FIRST_LOOK_MS } from "../../src/modules/vault/data/useBridgeSync";
import { notifyLockChange, resetLockEventsForTests } from "../../src/modules/vault/data/lock-events";
import { beginBridgeOp } from "../../src/modules/vault/data/bridge-ops";
import { publishVaultEvent } from "../../src/modules/vault/data/vault-events";

const LIVE = "vault-live";
const OLD = "vault-old-car";

// The server, as far as this hook can see it.
let cursors: Record<string, { live_files: number; versions: number; live_folders: number; active_locks: number }>;
let files: Record<string, { id: string; vault_id: string; folder_id: null; name: string; latest_version_id: string }[]>;
let locks: { id: string; file_id: string; user_id: string; released_at: null; acquired_at?: string }[];
let leaveOut: unknown;
let directory: { id: string; name: string | null; email: string | null }[];
/** Every pull of files or folders, as `table:vault`. */
let pulls: string[] = [];
let lockReads = 0;
let failFiles = false;
let failLocks = false;
let failVault: string | null = null;
const refreshed = vi.fn().mockResolvedValue({});

function makeClient(): SupabaseClient {
  const rows = (table: string, vault?: string) => {
    if (table === "vaults") return [{ id: LIVE, name: "SDM27", archived: false, leave_out: leaveOut }, { id: OLD, name: "SDM25", archived: true }];
    if (table === "locks") return locks;
    if (table === "files") return vault ? files[vault] ?? [] : Object.values(files).flat();
    return [];
  };
  const builder = (table: string) => {
    let vault: string | undefined;
    const b: Record<string, unknown> = {
      select: () => b,
      order: () => b,
      is: () => b,
      eq: (_col: string, v: string) => { vault = v; return b; },
      range: (from: number, to: number) => {
        // One entry per pull, not per page (a full page is followed by an empty one).
        if (from === 0 && (table === "files" || table === "folders")) pulls.push(`${table}:${vault ?? "every vault"}`);
        if (from === 0 && table === "locks") lockReads++;
        if (table === "locks" && failLocks) return Promise.resolve({ data: null, error: { message: "offline" } });
        if (table === "files" && vault === failVault) return Promise.resolve({ data: null, error: { message: "permission denied" } });
        if (table === "files" && failFiles) return Promise.resolve({ data: null, error: { message: "offline" } });
        return Promise.resolve({ data: rows(table, vault).slice(from, to + 1), error: null });
      },
    };
    return b;
  };
  return {
    auth: {
      getSession: vi.fn().mockResolvedValue({
        data: { session: { access_token: "tok", user: { id: "u1", email: "e@x", user_metadata: {} } } },
        error: null,
      }),
      refreshSession: refreshed,
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
    from: (table: string) => builder(table),
    schema: () => ({ rpc: () => Promise.resolve({ data: directory, error: null }) }),
    rpc: (fn: string, args?: { p_vault_id: string }) =>
      fn === "vault_cursor"
        ? Promise.resolve({ data: [cursors[args!.p_vault_id]], error: null })
        : builder("files"),
  } as unknown as SupabaseClient;
}

const wrapper = ({ children }: { children: ReactNode }) => (
  <SupabaseAuthProvider client={makeClient()}>{children}</SupabaseAuthProvider>
);

/** Mount, and wait for the first look to have pulled both vaults. */
async function mounted(): Promise<void> {
  renderHook(() => useBridgeSync(), { wrapper });
  await waitFor(() => expect(pulls).toContain(`files:${OLD}`));
  await waitFor(() => expect(pulls).toContain(`folders:${LIVE}`));
  await waitFor(() => expect(connectHandler).not.toBeNull());
  await settle();
}
/** Let a look that is under way finish. */
async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  });
}
/** One more look, as the add-in reconnecting or the 5 minute interval causes. */
async function look(): Promise<void> {
  pulls = [];
  await act(async () => { connectHandler?.(); });
  await settle();
}

describe("useBridgeSync: what a look pulls", () => {
  beforeEach(() => {
    pushes.length = 0;
    uis.length = 0;
    leaveOut = {};
    directory = [];
    localStorage.clear();
    pulls = [];
    lockReads = 0;
    failFiles = false;
    failLocks = false;
    failVault = null;
    beats.length = 0;
    news.length = 0;
    handlers.clear();
    refreshed.mockClear();
    connectHandler = null;
    invokeMock.mockClear();
    resetLockEventsForTests();
    cursors = {
      [LIVE]: { live_files: 1, versions: 4, live_folders: 0, active_locks: 0 },
      [OLD]: { live_files: 1, versions: 9, live_folders: 0, active_locks: 0 },
    };
    files = {
      [LIVE]: [{ id: "f-live", vault_id: LIVE, folder_id: null, name: "frame.sldprt", latest_version_id: "v4" }],
      [OLD]: [{ id: "f-old", vault_id: OLD, folder_id: null, name: "upright.sldprt", latest_version_id: "v9" }],
    };
    locks = [];
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("says nothing of any file before files AND locks were read, then whose list it is", async () => {
    vi.useFakeTimers();
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    failLocks = true;
    renderHook(() => useBridgeSync(), { wrapper });
    await act(async () => { await vi.advanceTimersByTimeAsync(1_500); });
    expect(pulls).toContain(`files:${LIVE}`);
    // An empty lock list would say that nobody has anything checked out.
    expect(pushes).toEqual([]);
    expect(news.some((n) => n.serverOk === false && n.error === "offline")).toBe(true);
    failLocks = false;
    await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(pushes).toHaveLength(1);
    expect(pushes[0]).toMatchObject({ userId: "u1", vaultRoot: "C:/Vault" });
    quiet.mockRestore();
  });

  it("one vault that cannot be read keeps the others from nothing, and the server is not said to be gone", async () => {
    vi.useFakeTimers();
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    failVault = OLD;
    renderHook(() => useBridgeSync(), { wrapper });
    await act(async () => { await vi.advanceTimersByTimeAsync(1_500); });
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(pushes).toHaveLength(1);
    // Nothing is claimed of what is in the one that failed.
    expect(pushes[0]).toMatchObject({ userId: "u1", unread: ["SDM25"] });
    expect((pushes[0] as { files: { fileId: string }[] }).files.map((f) => f.fileId)).toEqual(["f-live"]);
    expect(news.at(-1)).toMatchObject({ serverOk: true });
    // It is read when it can be.
    failVault = null;
    await act(async () => { window.dispatchEvent(new Event("online")); await vi.advanceTimersByTimeAsync(100); });
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(pushes.at(-1)).toMatchObject({ unread: [] });
    quiet.mockRestore();
  });

  it("a server that answers nothing is said to", async () => {
    vi.useFakeTimers();
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    failFiles = true;
    renderHook(() => useBridgeSync(), { wrapper });
    await act(async () => { await vi.advanceTimersByTimeAsync(1_500); });
    expect(pushes).toEqual([]);
    expect(news.some((n) => n.serverOk === false)).toBe(true);
    quiet.mockRestore();
  });

  it("looks at the locks at once when the bridge asks, and says how long that took", async () => {
    await mounted();
    const had = lockReads;
    await act(async () => { handlers.get("bridge://refresh-locks")?.(); });
    await settle();
    expect(lockReads).toBe(had + 1);
    expect(news.filter((n) => n.locks).at(-1)!.tookMs).toBeGreaterThanOrEqual(0);
  });

  it("a first look that fails is made again soon, not in five minutes", async () => {
    vi.useFakeTimers();
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    failFiles = failLocks = true;
    renderHook(() => useBridgeSync(), { wrapper });
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    const tries: number[] = [];
    for (const wait of [...FIRST_LOOK_MS, 30_000]) {
      const before = lockReads;
      await act(async () => { await vi.advanceTimersByTimeAsync(wait - 600); });
      tries.push(lockReads - before);
      await act(async () => { await vi.advanceTimersByTimeAsync(700); });
      expect(lockReads).toBeGreaterThan(before);
    }
    failFiles = failLocks = false;
    await act(async () => { await vi.advanceTimersByTimeAsync(31_000); });
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(pushes).toHaveLength(1);
    quiet.mockRestore();
  });

  it("the network coming back is a look at once", async () => {
    vi.useFakeTimers();
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    failFiles = failLocks = true;
    renderHook(() => useBridgeSync(), { wrapper });
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    failFiles = failLocks = false;
    await act(async () => { window.dispatchEvent(new Event("online")); await vi.advanceTimersByTimeAsync(100); });
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(pushes).toHaveLength(1);
    quiet.mockRestore();
  });

  it("one hiccup is looked past after ten seconds, a lasting one backs off", async () => {
    vi.useFakeTimers();
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    renderHook(() => useBridgeSync(), { wrapper });
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    failLocks = true;
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    let had = lockReads;
    await act(async () => { await vi.advanceTimersByTimeAsync(10_500); });
    expect(lockReads).toBe(had + 1);
    had = lockReads;
    await act(async () => { await vi.advanceTimersByTimeAsync(100_000); });
    expect(lockReads).toBeLessThanOrEqual(had + 1);
    quiet.mockRestore();
  });

  it("answers a ping with what it works on", async () => {
    await mounted();
    const end = beginBridgeOp("op-7");
    await ping();
    end();
    await ping();
    expect(beats).toEqual([["op-7"], []]);
  });

  it("a ping does what a hidden window's timers are late with, and wakes it after a sleep", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await mounted();
    await settle();
    const had = lockReads;
    await ping();
    expect(lockReads).toBe(had); // in time
    vi.setSystemTime(Date.now() + 46_000);
    await ping();
    await settle();
    expect(lockReads).toBe(had + 1);
    pulls = [];
    cursors[LIVE]!.versions = 6;
    vi.setSystemTime(Date.now() + 3_600_000);
    await ping();
    await settle();
    expect(pulls).toContain(`files:${LIVE}`);
  });

  it("renews the sign-in when the bridge's was refused", async () => {
    await mounted();
    handlers.get("bridge://refresh-session")!();
    expect(refreshed).toHaveBeenCalledTimes(1);
  });

  it("pulls each vault by itself the first time", async () => {
    await mounted();
    expect(pulls.sort()).toEqual([`files:${LIVE}`, `files:${OLD}`, `folders:${LIVE}`, `folders:${OLD}`]);
  });

  it("pulls nothing when no vault's counts moved", async () => {
    await mounted();
    await look();
    await look();
    expect(pulls).toEqual([]);
  });

  it("pulls only the vault whose counts moved", async () => {
    await mounted();
    cursors[LIVE]!.versions = 5; // a check-in in the live vault
    files[LIVE]![0]!.latest_version_id = "v5";
    await look();
    expect(pulls.sort()).toEqual([`files:${LIVE}`, `folders:${LIVE}`]);
    // And it is settled: the next look is quiet again.
    await look();
    expect(pulls).toEqual([]);
  });

  it("does not pull for a check-out: the lock count is not part of it", async () => {
    await mounted();
    cursors[LIVE]!.active_locks = 3;
    await look();
    expect(pulls).toEqual([]);
  });

  it("pulls a vault the open Vault window heard a file event for (a rename moves no count)", async () => {
    await mounted();
    publishVaultEvent(LIVE, "files", {});
    await look();
    expect(pulls.sort()).toEqual([`files:${LIVE}`, `folders:${LIVE}`]);
  });

  it("keeps an event whose pull failed for the next look", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    await mounted();
    publishVaultEvent(LIVE, "files", {});
    failFiles = true;
    await look();
    failFiles = false;
    await look();
    expect(pulls.sort()).toEqual([`files:${LIVE}`, `folders:${LIVE}`]);
    quiet.mockRestore();
  });

  it("pulls a live vault again every 15 minutes, an archived one only when it changes", async () => {
    vi.useFakeTimers();
    renderHook(() => useBridgeSync(), { wrapper });
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    expect(pulls).toContain(`files:${LIVE}`);
    expect(pulls).toContain(`files:${OLD}`);

    pulls = [];
    await act(async () => { await vi.advanceTimersByTimeAsync(FULL_RELOAD_MS - 301_000); });
    expect(pulls).toEqual([]); // only quiet looks

    await act(async () => { await vi.advanceTimersByTimeAsync(600_000); });
    expect(pulls).toContain(`files:${LIVE}`);
    expect(pulls).not.toContain(`files:${OLD}`);
  });

  it("pushes the snapshot once, and again only when a lock changed", async () => {
    await mounted();
    await waitFor(() => expect(pushes.length).toBe(1));
    const first = pushes[0] as { vaultRoot: string; files: { fileId: string; localPath: string; lock: unknown }[] };
    expect(first.vaultRoot).toBe("C:/Vault");
    expect(first.files.map((f) => f.localPath).sort()).toEqual(["C:/Vault/SDM25/upright.sldprt", "C:/Vault/SDM27/frame.sldprt"]);

    // The locks are read again and say the same: nothing crosses to Rust.
    const before = lockReads;
    await act(async () => { notifyLockChange(); });
    await waitFor(() => expect(lockReads).toBeGreaterThan(before));
    await act(async () => { await new Promise((r) => setTimeout(r, 500)); });
    expect(pushes.length).toBe(1);

    locks = [{ id: "l1", file_id: "f-live", user_id: "u1", released_at: null }];
    await act(async () => { resetLockEventsForTests(); notifyLockChange(); });
    await waitFor(() => expect(pushes.length).toBe(2));
    const second = pushes[1] as typeof first;
    expect(second.files.find((f) => f.fileId === "f-live")!.lock).toEqual({ userId: "u1", byMe: true, name: null, since: null });
  });

  it("says who has a file by name and since when, and who wrote a version", async () => {
    directory = [{ id: "u2", name: "Ann Lee", email: "ann@x" }];
    locks = [{ id: "l1", file_id: "f-live", user_id: "u2", released_at: null, acquired_at: "2026-12-01T10:00:00Z" }];
    await mounted();
    await waitFor(() => expect(uis.at(-1)?.people).toEqual({ u2: "Ann Lee" }));
    expect(uis.at(-1)!.faces["Ann Lee"]).toMatch(/^#[0-9A-Fa-f]{6}$/);
    expect(["light", "dark"]).toContain(uis.at(-1)!.theme);
    await waitFor(() => {
      const f = (pushes.at(-1) as { files: { fileId: string; lock: unknown; vaultId: string }[] }).files.find((x) => x.fileId === "f-live")!;
      expect(f.lock).toEqual({ userId: "u2", byMe: false, name: "Ann Lee", since: "2026-12-01T10:00:00Z" });
      expect(f.vaultId).toBe(LIVE);
    });
  });

  it("says whether the server answers, what is kept up to date, and nothing about updates it does not know", async () => {
    localStorage.setItem("helios.vault.downloadMode", JSON.stringify({ [LIVE]: "auto", [OLD]: "auto" }));
    await mounted();
    await waitFor(() => expect(uis.at(-1)?.serverOk).toBe(true));
    // An archived vault is never kept up to date, whatever was chosen once.
    expect(uis.at(-1)!.autoSync).toEqual({ [LIVE]: true, [OLD]: false });
    expect(uis.at(-1)!.updatesFor).toBeNull();
    act(() => void window.dispatchEvent(new Event("offline")));
    await waitFor(() => expect(uis.at(-1)?.serverOk).toBe(false));
  });

  it("marks what is left out of downloads, for everyone and on this computer", async () => {
    leaveOut = { exts: ["sldprt"] };
    await mounted();
    const of = () => (pushes.at(-1) as { files: { fileId: string; leftOut?: boolean }[] }).files;
    await waitFor(() => expect(of().find((f) => f.fileId === "f-live")!.leftOut).toBe(true));
    expect(of().find((f) => f.fileId === "f-old")!.leftOut).toBeUndefined();
    // Nothing but the rules of the vault moved.
    leaveOut = {};
    await look();
    await waitFor(() => expect(of().find((f) => f.fileId === "f-live")!.leftOut).toBeUndefined());
  });
});
