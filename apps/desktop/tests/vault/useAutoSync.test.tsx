import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { SupabaseAuthProvider } from "@helios/auth";
import type { ReactNode } from "react";
import type { SupabaseClient } from "@helios/auth";
import { useAutoSync, AUTO_SYNC_QUIET_MS } from "../../src/modules/vault/data/useAutoSync";
import { onLocalDeleteBlocked, onLocalDeletesPropagated } from "../../src/modules/vault/data/local-delete-events";
import type { Folder, Lock, VaultFile, Version } from "../../src/modules/vault/data/types";
import type { LocalFile } from "../../src/modules/vault/data/useLocalFolderScan";

// Mock useDownloadVersion so tests can both control timing per-sha (deferred
// promise) and capture which (sha, dest, signal) tuples actually executed.
const downloadCalls: Array<{ sha: string; dest: string; signal?: AbortSignal }> = [];
const downloadResolvers = new Map<string, (ok: boolean) => void>();

function deferredDownload(sha: string, dest: string, signal?: AbortSignal): Promise<boolean> {
  downloadCalls.push({ sha, dest, signal });
  return new Promise<boolean>((resolve) => {
    // Tests must use distinct shas per concurrent task to disambiguate.
    downloadResolvers.set(sha, resolve);
  });
}

vi.mock("../../src/modules/vault/data/useDownloadVersion", () => ({
  useDownloadVersion: () => ({
    run: deferredDownload,
    loading: false,
    error: null,
  }),
}));

// Controllable on-disk existence for the scan-absence re-probes: exists(path)
// resolves true iff the path was registered via seedOnDisk. Defaults to false —
// matching the real jsdom Tauri stub (invoke → null → falsy) the pre-mock tests
// relied on. mkdir is consumed by ensureLocalFolderTree at pass start.
const onDiskPaths = vi.hoisted(() => new Set<string>());
vi.mock("@tauri-apps/plugin-fs", () => ({
  exists: (path: string) => Promise.resolve(onDiskPaths.has(path)),
  mkdir: () => Promise.resolve(),
}));
function seedOnDisk(...paths: string[]) {
  for (const p of paths) onDiskPaths.add(p);
}

// Capture setReadonly calls from the reconciliation pass. vi.hoisted so the
// array exists when the hoisted vi.mock factory runs.
const readonlyCalls = vi.hoisted(() => [] as Array<{ path: string; readonly: boolean }>);
vi.mock("../../src/modules/vault/data/fs-readonly", () => ({
  setReadonly: (path: string, readonly: boolean) => {
    readonlyCalls.push({ path, readonly });
    return Promise.resolve();
  },
  flipSwReadonly: vi.fn(),
}));

// Mock the sync ledger so tests can seed "we materialized this relpath locally"
// (loadLedger) and observe ledger writes. The pure classify/record/remove logic
// is unit-tested separately in sync-ledger.test.ts; here we only need to drive
// the three-bucket partition deterministically (the real IO half resolves to an
// empty ledger under the jsdom Tauri stub, which would make propagation
// untestable). `seedLedgerRels` lists relpaths the ledger should report present.
const seededRels = new Set<string>();
const ledgerRecordCalls: Array<{ vaultId: string; rel: string; sha: string }> = [];
const ledgerRemoveCalls: Array<{ vaultId: string; rel: string }> = [];
const ledgerAwayCalls = vi.hoisted(() => [] as Array<{ vaultId: string; rel: string }>);
// H1: propagation now writes a tombstone (ledgerTombstone) instead of removing
// the ledger entry, so a reappearing copy of a deleted file isn't auto-re-added.
const ledgerTombstoneCalls: Array<{ vaultId: string; rel: string }> = [];
function seedLedger(...rels: string[]) {
  for (const r of rels) seededRels.add(r.normalize("NFC").toLowerCase());
}
vi.mock("../../src/modules/vault/data/sync-ledger", () => ({
  emptyLedger: () => ({ entries: {} }),
  loadLedger: vi.fn(async () => {
    const entries: Record<string, { sha256: string; recordedAt: string }> = {};
    for (const r of seededRels) entries[r] = { sha256: "x", recordedAt: "t" };
    return { entries };
  }),
  classifyMissing: (
    ledger: { entries: Record<string, unknown> },
    relPath: string,
    presentLocally: boolean,
  ) => {
    if (presentLocally) return "present";
    const key = relPath.normalize("NFC").toLowerCase();
    return key in ledger.entries ? "locally-deleted" : "never-downloaded";
  },
  ledgerRecord: vi.fn((vaultId: string, rel: string, sha: string) => {
    ledgerRecordCalls.push({ vaultId, rel, sha });
    return Promise.resolve();
  }),
  ledgerMarkAway: vi.fn((vaultId: string, rel: string) => {
    ledgerAwayCalls.push({ vaultId, rel });
    return Promise.resolve();
  }),
  ledgerRemove: vi.fn((vaultId: string, rel: string) => {
    ledgerRemoveCalls.push({ vaultId, rel });
    return Promise.resolve();
  }),
  ledgerTombstone: vi.fn((vaultId: string, rel: string) => {
    ledgerTombstoneCalls.push({ vaultId, rel });
    return Promise.resolve();
  }),
  flushLedger: vi.fn(() => Promise.resolve()),
}));

function resolveDownload(sha: string, ok = true): void {
  const r = downloadResolvers.get(sha);
  if (!r) throw new Error(`no pending download for sha ${sha}`);
  downloadResolvers.delete(sha);
  r(ok);
}

// Mock Supabase client: the hook calls useSupabaseClient() (needs a provider)
// and client.rpc("pdm_delete_file") to propagate local deletions of checked-out
// files. Capture rpc calls; let tests control the error result.
const rpcCalls: Array<{ name: string; args: unknown }> = [];
let rpcError: unknown = null;
function makeClient(): SupabaseClient {
  return {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: { user: { id: "u1" } } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
    rpc: (name: string, args: unknown) => {
      rpcCalls.push({ name, args });
      return Promise.resolve({ data: null, error: rpcError });
    },
  } as unknown as SupabaseClient;
}
const wrap =
  (c: SupabaseClient) =>
  ({ children }: { children: ReactNode }) =>
    <SupabaseAuthProvider client={c}>{children}</SupabaseAuthProvider>;
/** Default wrapper used by every renderHook so useSupabaseClient() resolves. */
const wrapper = wrap(makeClient());

function makeFile(id: string, name: string, folderId: string | null = null): VaultFile {
  return {
    id, vault_id: "v1", folder_id: folderId, name,
    latest_version_id: `${id}-v1`, created_at: "2026-01-01T00:00:00Z",
  };
}

function makeVersion(fileId: string, sha: string, size = 100): Version {
  return {
    id: `${fileId}-v1`, file_id: fileId, version_num: 1,
    sha256: sha, size_bytes: size, author_id: "u1",
    comment: null, parent_version_id: null, revision: null, properties: null,
    created_at: "2026-01-01T00:00:00Z",
  };
}

// Stable-identity inputs are critical: the hook's `run` useCallback dep list
// includes `files / localFiles / versionsByFileId / locks / folders`, so a
// caller that hands fresh array identities every render would (correctly)
// cause supersedes. Real callers (BrowseScreen) feed values from React Query
// hooks with stable identities. Tests mirror that.
const EMPTY_LOCAL: LocalFile[] = [];
const EMPTY_LOCKS: Lock[] = [];
const EMPTY_FOLDERS: Folder[] = [];

describe("useAutoSync", () => {
  beforeEach(() => {
    downloadCalls.length = 0;
    downloadResolvers.clear();
    readonlyCalls.length = 0;
    rpcCalls.length = 0;
    rpcError = null;
    seededRels.clear();
    onDiskPaths.clear();
    ledgerRecordCalls.length = 0;
    ledgerRemoveCalls.length = 0;
    ledgerAwayCalls.length = 0;
    ledgerTombstoneCalls.length = 0;
    localStorage.clear(); // reset the per-vault read-only migration flag
  });

  it("with the disk asked: bytes nobody knows, a save since the scan and an unseen file are left alone, an answer lets it on", async () => {
    const files = [makeFile("f1", "x.bin")];
    const versionsByFileId = new Map<string, Version[]>([["f1", [makeVersion("f1", "sha-new")]]]);
    const ro = [{ relativePath: "x.bin", absolutePath: "/v/x.bin", sha256: "strange", sizeBytes: 1, basename: "x.bin", readonly: true }] as LocalFile[];
    const locks: Lock[] = [];
    const disk = { onDisk: async () => false, bytesAre: vi.fn(async () => true), holdStill: vi.fn(async () => async () => true) };
    const unknown = (): number | null => null;
    const base = { enabled: true, files, versionsByFileId, locks, currentUserId: "u1", vaultRoot: "/v", folders: EMPTY_FOLDERS, vaultId: null, disk };
    const wait = () => act(async () => { await new Promise((r) => setTimeout(r, AUTO_SYNC_QUIET_MS + 60)); });
    const a = renderHook((o: { localFiles: LocalFile[]; known: (id: string, sha: string) => number | null }) => useAutoSync({ ...base, ...o }), { wrapper, initialProps: { localFiles: ro, known: unknown } });
    await wait();
    expect(downloadCalls).toHaveLength(0);
    a.rerender({ localFiles: ro, known: () => 3 });
    await waitFor(() => expect(downloadCalls).toHaveLength(1), { timeout: 15_000 });
    await act(async () => { downloadResolvers.get("sha-new")!(true); });
    a.unmount();
    downloadCalls.length = 0;
    disk.holdStill.mockResolvedValue(null as never);
    const b = renderHook(() => useAutoSync({ ...base, localFiles: ro, known: () => 3 }), { wrapper });
    await wait();
    expect(downloadCalls).toHaveLength(0);
    b.unmount();
    disk.holdStill.mockResolvedValue(async () => true);
    const none: LocalFile[] = [];
    const c = renderHook(() => useAutoSync({ ...base, disk: { ...disk, onDisk: async () => true }, localFiles: none, known: unknown }), { wrapper });
    await wait();
    expect(downloadCalls).toHaveLength(0);
    c.unmount();
  }, 25_000);

  describe("a writable copy of a known older version that no ledger entry names", () => {
    const files = [makeFile("f1", "x.bin")];
    const versionsByFileId = new Map<string, Version[]>([["f1", [{ ...makeVersion("f1", "sha-new"), version_num: 5 }]]]);
    const copy = [{ relativePath: "x.bin", absolutePath: "/v/x.bin", sha256: "sha-old", sizeBytes: 1, basename: "x.bin", readonly: false }] as LocalFile[];
    const still = async () => true;
    const disk = { onDisk: async () => true, bytesAre: vi.fn(async () => true), holdStill: vi.fn(async () => still) };
    const known = (_: string, sha: string) => (sha === "sha-old" ? 3 : null);
    const locks: Lock[] = [];
    const base = { enabled: true, files, localFiles: copy, versionsByFileId, locks, currentUserId: "u1", vaultRoot: "/v", folders: EMPTY_FOLDERS, vaultId: "v1", disk, known };
    const settle = () => act(async () => { await new Promise((r) => setTimeout(r, AUTO_SYNC_QUIET_MS + 80)); });
    const pass = async (over: object) => {
      disk.bytesAre.mockClear();
      const o = { ...base, ...over };
      const r = renderHook(() => useAutoSync(o), { wrapper });
      await settle();
      return r;
    };
    it("is brought up to date, and hashed again before the write", async () => {
      const r = await pass({});
      expect(downloadCalls.map((c) => c.sha)).toEqual(["sha-new"]);
      expect(disk.bytesAre).toHaveBeenCalledWith("/v/x.bin", "sha-old");
      await act(async () => { resolveDownload("sha-new", true); });
      await waitFor(() => expect(r.result.current.busy).toBe(false));
      expect(r.result.current.lastHeldBack).toBe(0);
    });
    it("is left when it is mine, was saved since, is open, is named by the ledger, or is not known to be older", async () => {
      const mine: Lock[] = [{ id: "l", file_id: "f1", user_id: "u1", acquired_at: "t", released_at: null, force_released_by: null }];
      const openHere = new Set(["X.bin"]);
      const cases: [string, object, number][] = [
        ["mine", { locks: mine }, 0], ["open", { openInSw: openHere }, 1], ["newest", { known: () => 5 }, 1], ["no version", { known: () => null }, 1], ["no disk to ask", { disk: undefined }, 1], ["nobody to ask", { known: undefined }, 1],
      ];
      for (const [name, over, n] of cases) {
        const r = await pass(over);
        expect([name, downloadCalls.length, r.result.current.lastHeldBack]).toEqual([name, 0, n]);
        if (n) expect(r.result.current.heldBack).toEqual([{ id: "f1", name: "x.bin" }]);
        r.unmount();
      }
      disk.bytesAre.mockResolvedValueOnce(false);
      (await pass({})).unmount();
      expect(downloadCalls).toHaveLength(0);
      seedLedger("x.bin"); // names "x", another version
      const r = await pass({});
      expect([downloadCalls.length, r.result.current.lastHeldBack]).toEqual([0, 1]);
      r.unmount();
    }, 30_000);
    it("is looked at again when the server answers, and when it is closed", async () => {
      const r = renderHook((o: object) => useAutoSync({ ...base, ...o }), { wrapper, initialProps: { known: () => null, openInSw: new Set<string>() } as object });
      await settle();
      const openHere = new Set(["x.bin"]);
      r.rerender({ known, openInSw: openHere });
      await act(async () => { await new Promise((x) => setTimeout(x, 2900)); });
      expect(downloadCalls).toHaveLength(0);
      const none = new Set<string>();
      r.rerender({ known, openInSw: none });
      await waitFor(() => expect(downloadCalls).toHaveLength(1), { timeout: 5000 });
    }, 15_000);
    it("says which did not arrive", async () => {
      const r = await pass({});
      await act(async () => { resolveDownload("sha-new", false); });
      await waitFor(() => expect(r.result.current.lastFailed).toBe(1));
      expect(r.result.current.failedFiles).toEqual([{ id: "f1", name: "x.bin" }]);
    });
  });

  it("reconciles read-only bits to lock state (writable iff checked out by ME)", async () => {
    // All present files are synced (no downloads); the pass runs to reconcile.
    const files: VaultFile[] = [
      makeFile("f1", "a.bin"), makeFile("f2", "b.bin"), makeFile("f3", "c.bin"),
      makeFile("f4", "d.bin"), makeFile("f5", "e.bin"),
    ];
    const versionsByFileId = new Map<string, Version[]>([
      ["f1", [makeVersion("f1", "sha-a")]], ["f2", [makeVersion("f2", "sha-b")]],
      ["f3", [makeVersion("f3", "sha-c")]], ["f4", [makeVersion("f4", "sha-d")]],
      ["f5", [makeVersion("f5", "sha-e")]],
    ]);
    const localFiles: LocalFile[] = [
      // locked-by-me but read-only → made writable
      { basename: "a.bin", relativePath: "a.bin", absolutePath: "/v/a.bin", sha256: "sha-a", sizeBytes: 1, readonly: true },
      // unlocked, synced, writable → made read-only
      { basename: "b.bin", relativePath: "b.bin", absolutePath: "/v/b.bin", sha256: "sha-b", sizeBytes: 1, readonly: false },
      // unlocked, synced, already read-only → no toggle
      { basename: "c.bin", relativePath: "c.bin", absolutePath: "/v/c.bin", sha256: "sha-c", sizeBytes: 1, readonly: true },
      // locked by ANOTHER user, synced, writable → read-only for ME (not my lock)
      { basename: "d.bin", relativePath: "d.bin", absolutePath: "/v/d.bin", sha256: "sha-d", sizeBytes: 1, readonly: false },
      // f5 (e.bin) is locked-by-me but MISSING locally → no chmod possible
    ];
    const locks: Lock[] = [
      { id: "l1", file_id: "f1", user_id: "u1", acquired_at: "x", released_at: null, force_released_by: null },
      { id: "l2", file_id: "f4", user_id: "u2", acquired_at: "x", released_at: null, force_released_by: null },
      { id: "l3", file_id: "f5", user_id: "u1", acquired_at: "x", released_at: null, force_released_by: null },
    ];
    const { result } = renderHook(() =>
      useAutoSync({
        enabled: true, files, localFiles, versionsByFileId, locks,
        currentUserId: "u1", vaultRoot: "/v", folders: EMPTY_FOLDERS, vaultId: null, onComplete: () => {},
      }),
      { wrapper },
    );
    await waitFor(() => { expect(result.current.lastRunAt).not.toBeNull(); });
    expect(downloadCalls).toHaveLength(0);
    expect(readonlyCalls).toContainEqual({ path: "/v/a.bin", readonly: false }); // mine → writable
    expect(readonlyCalls).toContainEqual({ path: "/v/b.bin", readonly: true });  // unlocked synced → RO
    expect(readonlyCalls).toContainEqual({ path: "/v/d.bin", readonly: true });  // other's lock → RO for me
    expect(readonlyCalls.find((c) => c.path === "/v/c.bin")).toBeUndefined();    // already RO → no-op
    expect(readonlyCalls.find((c) => c.path.includes("e.bin"))).toBeUndefined(); // missing → no chmod
  });

  it("holds back a WRITABLE, unlocked, modified file (possible unsaved edit) — never clobbers or freezes it", async () => {
    const files: VaultFile[] = [makeFile("f1", "a.bin")];
    const versionsByFileId = new Map<string, Version[]>([["f1", [makeVersion("f1", "sha-latest")]]]);
    const localFiles: LocalFile[] = [
      { basename: "a.bin", relativePath: "a.bin", absolutePath: "/v/a.bin", sha256: "sha-LOCAL-DIFFERS", sizeBytes: 1, readonly: false },
    ];
    const { result } = renderHook(() =>
      useAutoSync({
        enabled: true, files, localFiles, versionsByFileId, locks: EMPTY_LOCKS,
        currentUserId: "u1", vaultRoot: "/v", folders: EMPTY_FOLDERS, vaultId: null, onComplete: () => {},
      }),
      { wrapper },
    );
    await waitFor(() => { expect(result.current.lastRunAt).not.toBeNull(); });
    expect(downloadCalls.find((c) => c.sha === "sha-latest")).toBeUndefined(); // not overwritten
    expect(result.current.lastHeldBack).toBe(1);
    // Not frozen read-only either — the user can still recover / check it in.
    expect(readonlyCalls.find((c) => c.path === "/v/a.bin" && c.readonly === true)).toBeUndefined();
  });

  it("refreshes a READ-ONLY, unlocked, stale file (clean copy; a newer version landed)", async () => {
    const files: VaultFile[] = [makeFile("f1", "a.bin")];
    const versionsByFileId = new Map<string, Version[]>([["f1", [makeVersion("f1", "sha-latest")]]]);
    const localFiles: LocalFile[] = [
      { basename: "a.bin", relativePath: "a.bin", absolutePath: "/v/a.bin", sha256: "sha-OLD", sizeBytes: 1, readonly: true },
    ];
    const { result } = renderHook(() =>
      useAutoSync({
        enabled: true, files, localFiles, versionsByFileId, locks: EMPTY_LOCKS,
        currentUserId: "u1", vaultRoot: "/v", folders: EMPTY_FOLDERS, vaultId: null, onComplete: () => {},
      }),
      { wrapper },
    );
    await waitFor(() => { expect(downloadResolvers.has("sha-latest")).toBe(true); });
    await act(async () => { resolveDownload("sha-latest", true); });
    await waitFor(() => { expect(result.current.busy).toBe(false); });
    expect(result.current.lastDownloaded).toBe(1); // refreshed, not held back
    expect(result.current.lastHeldBack).toBe(0);
  });

  it("freezes a just-downloaded file read-only immediately after a successful download", async () => {
    // A freshly-downloaded vault copy is always a clean copy (the user's
    // edited/locked files are held back earlier in the pass), so the download
    // worker freezes it read-only right away — closing the window where the
    // file is briefly writable before post-pass reconciliation runs.
    const files: VaultFile[] = [makeFile("f1", "a.bin")];
    const versionsByFileId = new Map<string, Version[]>([["f1", [makeVersion("f1", "sha-fresh")]]]);
    // No local copy → it's a download (missing file).
    const { result } = renderHook(() =>
      useAutoSync({
        enabled: true, files, localFiles: EMPTY_LOCAL, versionsByFileId, locks: EMPTY_LOCKS,
        currentUserId: "u1", vaultRoot: "/v", folders: EMPTY_FOLDERS, vaultId: null, onComplete: () => {},
      }),
      { wrapper },
    );
    await waitFor(() => { expect(downloadResolvers.has("sha-fresh")).toBe(true); });
    await act(async () => { resolveDownload("sha-fresh", true); });
    await waitFor(() => { expect(result.current.busy).toBe(false); });
    expect(result.current.lastDownloaded).toBe(1);
    // The download worker froze the just-downloaded destination read-only.
    expect(readonlyCalls).toContainEqual({ path: "/v/a.bin", readonly: true });
  });

  it("leaves ANSYS solver output in the cloud and downloads everything else", async () => {
    const files: VaultFile[] = [makeFile("f1", "file.rst"), makeFile("f2", "job.esav"), makeFile("f3", "a.bin")];
    const versionsByFileId = new Map<string, Version[]>([
      ["f1", [makeVersion("f1", "sha-rst", 906_625_024)]],
      ["f2", [makeVersion("f2", "sha-esav")]],
      ["f3", [makeVersion("f3", "sha-part")]],
    ]);
    const { result } = renderHook(() =>
      useAutoSync({
        enabled: true, files, localFiles: EMPTY_LOCAL, versionsByFileId, locks: EMPTY_LOCKS,
        currentUserId: "u1", vaultRoot: "/v", folders: EMPTY_FOLDERS, vaultId: null, onComplete: () => {},
      }),
      { wrapper },
    );
    await waitFor(() => { expect(downloadResolvers.has("sha-part")).toBe(true); });
    await act(async () => { resolveDownload("sha-part", true); });
    await waitFor(() => { expect(result.current.busy).toBe(false); });
    expect(downloadCalls.map((c) => c.sha)).toEqual(["sha-part"]);
    expect(result.current.lastDownloaded).toBe(1);
  });

  it("downloads nothing that is left out", async () => {
    const files = [makeFile("f1", "a.csv"), makeFile("f2", "b.sldprt")];
    const versions = new Map<string, Version[]>([["f1", [makeVersion("f1", "sha-csv")]], ["f2", [makeVersion("f2", "sha-prt")]]]);
    const leaveOut = (f: { name: string }) => (f.name.endsWith(".csv") ? { by: "team" as const, kind: "ext" as const, value: "csv" } : null);
    renderHook(() => useAutoSync({ enabled: true, files, localFiles: EMPTY_LOCAL, versionsByFileId: versions, locks: EMPTY_LOCKS, currentUserId: "u1", vaultRoot: "/v", vaultId: null, folders: EMPTY_FOLDERS, leaveOut }), { wrapper });
    await waitFor(() => expect(downloadResolvers.has("sha-prt")).toBe(true));
    await act(async () => { resolveDownload("sha-prt", true); });
    expect(downloadCalls.map((c) => c.sha)).toEqual(["sha-prt"]);
  });

  it("a left-out copy that is gone from disk is neither deleted from the vault nor fetched back", async () => {
    // f1 is checked out by me and gone: without the rule this is the vault-wide delete.
    // f2 is free and gone: without the rule it is fetched back with a warning.
    seedLedger("a.csv", "b.csv");
    const files = [makeFile("f1", "a.csv"), makeFile("f2", "b.csv"), makeFile("f3", "c.sldprt")];
    const versions = new Map<string, Version[]>([["f1", [makeVersion("f1", "s1")]], ["f2", [makeVersion("f2", "s2")]], ["f3", [makeVersion("f3", "s3")]]]);
    const locks: Lock[] = [{ id: "l1", file_id: "f1", user_id: "u1", acquired_at: "x", released_at: null, force_released_by: null }];
    const local: LocalFile[] = [{ absolutePath: "/v/other.txt", relativePath: "other.txt", basename: "other.txt", sizeBytes: 1, sha256: "z" }];
    const leaveOut = (f: { name: string }) => (f.name.endsWith(".csv") ? { by: "mine" as const, kind: "ext" as const, value: "csv" } : null);
    const { result } = renderHook(() => useAutoSync({ enabled: true, files, localFiles: local, versionsByFileId: versions, locks, currentUserId: "u1", vaultRoot: "/v", vaultId: "v1", folders: EMPTY_FOLDERS, leaveOut }), { wrapper });
    await waitFor(() => expect(downloadResolvers.has("s3")).toBe(true));
    await act(async () => { resolveDownload("s3", true); });
    await waitFor(() => expect(result.current.lastRunAt).not.toBeNull());
    expect(rpcCalls.filter((c) => c.name === "pdm_delete_file")).toEqual([]);
    expect(ledgerTombstoneCalls).toEqual([]);
    expect(downloadCalls.map((c) => c.sha)).toEqual(["s3"]);
    // Remembered, so taking the rule away later does not read it as a deletion.
    expect(ledgerAwayCalls.map((c) => c.rel).sort()).toEqual(["a.csv", "b.csv"]);
  });

  it("runs nothing while the lock list has not answered, and stops a pass that runs", async () => {
    const files = [makeFile("f1", "a.sldprt")];
    const versions = new Map<string, Version[]>([["f1", [makeVersion("f1", "s1")]]]);
    const base = { enabled: true, files, localFiles: [] as LocalFile[], versionsByFileId: versions, currentUserId: "u1", vaultRoot: "/v", vaultId: "v1", folders: EMPTY_FOLDERS };
    const { result, rerender } = renderHook(({ locks }: { locks: Lock[] | null }) => useAutoSync({ ...base, locks }), { wrapper, initialProps: { locks: null as Lock[] | null } });
    await act(async () => { await new Promise((r) => setTimeout(r, 900)); });
    expect(downloadCalls).toEqual([]);
    rerender({ locks: EMPTY_LOCKS });
    await waitFor(() => expect(result.current.busy).toBe(true));
    rerender({ locks: null });
    await waitFor(() => expect(result.current.busy).toBe(false));
  });

  it("a left-out copy the scan missed but that IS on disk is not marked as gone", async () => {
    seedLedger("a.csv");
    seedOnDisk("/v/a.csv");
    const files = [makeFile("f1", "a.csv"), makeFile("f3", "c.sldprt")];
    const versions = new Map<string, Version[]>([["f1", [makeVersion("f1", "s1")]], ["f3", [makeVersion("f3", "s3")]]]);
    const local: LocalFile[] = [{ absolutePath: "/v/other.txt", relativePath: "other.txt", basename: "other.txt", size: 1, mtimeMs: 0, sha256: "z" } as unknown as LocalFile];
    const leaveOut = (f: { name: string }) => (f.name.endsWith(".csv") ? { by: "mine" as const, kind: "ext" as const, value: "csv" } : null);
    const { result } = renderHook(() => useAutoSync({ enabled: true, files, localFiles: local, versionsByFileId: versions, locks: EMPTY_LOCKS, currentUserId: "u1", vaultRoot: "/v", vaultId: "v1", folders: EMPTY_FOLDERS, leaveOut }), { wrapper });
    await waitFor(() => expect(downloadResolvers.has("s3")).toBe(true));
    await act(async () => { resolveDownload("s3", true); });
    await waitFor(() => expect(result.current.lastRunAt).not.toBeNull());
    expect(ledgerAwayCalls).toEqual([]);
  });

  it("does not freeze a file whose download FAILED", async () => {
    const files: VaultFile[] = [makeFile("f1", "a.bin")];
    const versionsByFileId = new Map<string, Version[]>([["f1", [makeVersion("f1", "sha-fail")]]]);
    const { result } = renderHook(() =>
      useAutoSync({
        enabled: true, files, localFiles: EMPTY_LOCAL, versionsByFileId, locks: EMPTY_LOCKS,
        currentUserId: "u1", vaultRoot: "/v", folders: EMPTY_FOLDERS, vaultId: null, onComplete: () => {},
      }),
      { wrapper },
    );
    await waitFor(() => { expect(downloadResolvers.has("sha-fail")).toBe(true); });
    await act(async () => { resolveDownload("sha-fail", false); });
    await waitFor(() => { expect(result.current.busy).toBe(false); });
    expect(result.current.lastFailed).toBe(1);
    // Failed download → nothing on disk to freeze.
    expect(readonlyCalls.find((c) => c.path === "/v/a.bin")).toBeUndefined();
  });

  it("does not double-execute when multiple renders happen before the run starts", async () => {
    // Stable identities — caller would be passing memoized values from React
    // Query. Re-rendering with the same values must not cause two passes.
    const files: VaultFile[] = [makeFile("f1", "a.bin")];
    const versionsByFileId = new Map<string, Version[]>([
      ["f1", [makeVersion("f1", "sha-1")]],
    ]);

    const input = {
      enabled: true,
      files,
      localFiles: EMPTY_LOCAL,
      versionsByFileId,
      locks: EMPTY_LOCKS,
      currentUserId: "u1",
      vaultRoot: "/tmp/vault",
      vaultId: null,
      folders: EMPTY_FOLDERS,
      onComplete: () => {},
    };

    const { rerender } = renderHook(({ inp }) => useAutoSync(inp), {
      wrapper,
      initialProps: { inp: input },
    });
    // Trigger a couple of cheap re-renders with the SAME object identities;
    // these must not double-schedule, and once the timer fires only one run
    // should execute.
    rerender({ inp: input });
    rerender({ inp: input });

    await waitFor(() => { expect(downloadResolvers.has("sha-1")).toBe(true); });
    await act(async () => { resolveDownload("sha-1", true); });

    expect(downloadCalls.filter((c) => c.sha === "sha-1")).toHaveLength(1);
  });

  it("tracks two files with the same basename in different folders as separate activeFiles entries", async () => {
    // Two files named 'design.sldprt' in distinct folders. With concurrency=2
    // both go in flight; the pre-fix dedup-by-name bug would drop BOTH rows
    // when the first finished. Task-id-keyed tracking keeps the other row.
    const folders: Folder[] = [
      { id: "fa", vault_id: "v1", parent_id: null, name: "chassis", created_at: "x" },
      { id: "fb", vault_id: "v1", parent_id: null, name: "suspension", created_at: "x" },
    ];
    const files: VaultFile[] = [
      makeFile("f1", "design.sldprt", "fa"),
      makeFile("f2", "design.sldprt", "fb"),
    ];
    const versionsByFileId = new Map<string, Version[]>([
      ["f1", [makeVersion("f1", "sha-A")]],
      ["f2", [makeVersion("f2", "sha-B")]],
    ]);

    const { result } = renderHook(() =>
      useAutoSync({
        enabled: true,
        files,
        localFiles: EMPTY_LOCAL,
        versionsByFileId,
        locks: EMPTY_LOCKS,
        currentUserId: "u1",
        vaultRoot: "/tmp/vault",
      vaultId: null,
        folders,
        onComplete: () => {},
      }),
      { wrapper },
    );

    // Both workers should start (concurrency=2, exactly 2 tasks).
    await waitFor(() => {
      expect(downloadResolvers.has("sha-A")).toBe(true);
      expect(downloadResolvers.has("sha-B")).toBe(true);
    });

    // Both basenames are present despite being identical strings.
    await waitFor(() => {
      expect(result.current.activeFiles).toHaveLength(2);
    });
    expect(result.current.activeFiles).toEqual(["design.sldprt", "design.sldprt"]);

    // Finish one — only ONE entry should remain (filename-keyed dedup would
    // have dropped both here).
    await act(async () => { resolveDownload("sha-A", true); });
    await waitFor(() => {
      expect(result.current.activeFiles).toHaveLength(1);
    });
    expect(result.current.activeFiles).toEqual(["design.sldprt"]);

    // Finish the second — activeFiles drains and the pass commits.
    await act(async () => { resolveDownload("sha-B", true); });
    await waitFor(() => { expect(result.current.busy).toBe(false); });
    expect(result.current.activeFiles).toEqual([]);
    expect(result.current.lastDownloaded).toBe(2);
  });

  it("a pass that supersedes another doesn't re-fetch files the first one already landed", async () => {
    // The local scan is paused while a pass runs, so the superseding pass
    // partitions against the scan from BEFORE the first pass downloaded.
    // Without remembering what landed, it fetched those files again: on
    // 2026-11-03 that re-fetched a 1 GB file every time anyone checked out.
    const files: VaultFile[] = [makeFile("fa", "big.bin"), makeFile("fb", "other.bin")];
    const versions = new Map<string, Version[]>([
      ["fa", [makeVersion("fa", "sha-big")]],
      ["fb", [makeVersion("fb", "sha-other")]],
    ]);
    const base = {
      enabled: true,
      files,
      versionsByFileId: versions,
      localFiles: EMPTY_LOCAL,
      currentUserId: "u1",
      vaultRoot: "/tmp/vault",
      vaultId: null,
      folders: EMPTY_FOLDERS,
      onComplete: () => {},
    };
    const { rerender } = renderHook(
      ({ locks }) => useAutoSync({ ...base, locks }),
      { wrapper, initialProps: { locks: EMPTY_LOCKS } },
    );
    await waitFor(() => { expect(downloadResolvers.has("sha-big")).toBe(true); });
    await waitFor(() => { expect(downloadResolvers.has("sha-other")).toBe(true); });
    await act(async () => { resolveDownload("sha-big", true); });

    // A teammate checks something out → new locks array → supersede.
    const otherLock: Lock[] = [
      { id: "lx", file_id: "zz", user_id: "u2", acquired_at: "x", released_at: null, force_released_by: null },
    ];
    rerender({ locks: otherLock });
    await act(async () => { resolveDownload("sha-other", false); });

    // The new pass picks other.bin up again, but must not fetch big.bin.
    await waitFor(() => {
      expect(downloadCalls.filter((c) => c.sha === "sha-other").length).toBe(2);
    }, { timeout: 4000 });
    expect(downloadCalls.filter((c) => c.sha === "sha-big").length).toBe(1);
    await act(async () => { resolveDownload("sha-other", true); });
  });

  it("drops state writes from a superseded generation after deps change mid-flight", async () => {
    // Start a run, let it begin a download, then change deps so the trigger
    // effect supersedes the in-flight generation. The stale run's completion
    // write must not land — its `lastDownloaded` was computed against the old
    // versionsByFileId snapshot, and committing it would mask the fresher
    // run's results.
    const filesA: VaultFile[] = [makeFile("f1", "old.bin")];
    const versionsA = new Map<string, Version[]>([
      ["f1", [makeVersion("f1", "sha-old")]],
    ]);
    const filesB: VaultFile[] = [makeFile("f2", "new.bin")];
    const versionsB = new Map<string, Version[]>([
      ["f2", [makeVersion("f2", "sha-new")]],
    ]);

    const baseInput = {
      enabled: true,
      localFiles: EMPTY_LOCAL,
      locks: EMPTY_LOCKS,
      currentUserId: "u1",
      vaultRoot: "/tmp/vault",
      vaultId: null,
      folders: EMPTY_FOLDERS,
      onComplete: () => {},
    };

    const { result, rerender } = renderHook(
      ({ files, versionsByFileId }) =>
        useAutoSync({ ...baseInput, files, versionsByFileId }),
      { wrapper, initialProps: { files: filesA, versionsByFileId: versionsA } },
    );

    // Wait until the gen-N run is actually downloading sha-old.
    await waitFor(() => { expect(downloadResolvers.has("sha-old")).toBe(true); });
    await waitFor(() => { expect(result.current.busy).toBe(true); });

    const statusBefore = result.current;

    // Bump deps — the trigger effect re-runs, supersedes gen N (sets its
    // activeGen to 0), and schedules gen N+1 via the cooldown timer.
    rerender({ files: filesB, versionsByFileId: versionsB });

    // Let the OLD run finish its in-flight download. Its post-download writes
    // — including the terminal commit — must be dropped because gen-N is no
    // longer authoritative.
    await act(async () => { resolveDownload("sha-old", true); });
    // Give the old run a chance to attempt its final setStatus.
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });

    // The stale run's terminal write would have set lastDownloaded=1 +
    // lastRunAt; neither landed.
    expect(result.current.lastDownloaded).toBe(statusBefore.lastDownloaded);
    expect(result.current.lastRunAt).toBe(statusBefore.lastRunAt);

    // The new gen-(N+1) run takes over and downloads sha-new.
    await waitFor(() => { expect(downloadResolvers.has("sha-new")).toBe(true); });
    await act(async () => { resolveDownload("sha-new", true); });
    await waitFor(() => { expect(result.current.busy).toBe(false); });
    expect(result.current.lastDownloaded).toBe(1);

    // The old sha-old download fetch was kicked off exactly once — we don't
    // double-fetch even though its writes were abandoned.
    expect(downloadCalls.filter((c) => c.sha === "sha-old")).toHaveLength(1);
    expect(downloadCalls.filter((c) => c.sha === "sha-new")).toHaveLength(1);
  });

  it("aborts the in-flight download's AbortSignal on supersession", async () => {
    // Regression guard for the 2026-05-25 audit fix: useAutoSync now threads
    // an AbortController per generation through downloadVersionOnce. When the
    // trigger effect supersedes a run, the controller is aborted — so the
    // download path checks signal.aborted before its terminal writeFile and
    // bails out without overwriting the destination.
    //
    // Without the AbortController, a slow superseded run could still write
    // bytes to disk after the new run has already replaced them, producing
    // a torn-write race.
    const filesA: VaultFile[] = [makeFile("f1", "old.bin")];
    const versionsA = new Map<string, Version[]>([
      ["f1", [makeVersion("f1", "sha-old-abort")]],
    ]);
    const filesB: VaultFile[] = [makeFile("f2", "new.bin")];
    const versionsB = new Map<string, Version[]>([
      ["f2", [makeVersion("f2", "sha-new-abort")]],
    ]);

    const baseInput = {
      enabled: true,
      localFiles: EMPTY_LOCAL,
      locks: EMPTY_LOCKS,
      currentUserId: "u1",
      vaultRoot: "/tmp/vault",
      vaultId: null,
      folders: EMPTY_FOLDERS,
      onComplete: () => {},
    };

    const { rerender } = renderHook(
      ({ files, versionsByFileId }) =>
        useAutoSync({ ...baseInput, files, versionsByFileId }),
      { wrapper, initialProps: { files: filesA, versionsByFileId: versionsA } },
    );

    // Wait until run-1 dispatched the download with a signal.
    await waitFor(() => {
      const firstCall = downloadCalls.find((c) => c.sha === "sha-old-abort");
      expect(firstCall).toBeDefined();
      expect(firstCall!.signal).toBeDefined();
    });
    const firstCall = downloadCalls.find((c) => c.sha === "sha-old-abort")!;
    // Before supersession the signal must not be aborted.
    expect(firstCall.signal!.aborted).toBe(false);

    // Trigger supersession.
    rerender({ files: filesB, versionsByFileId: versionsB });

    // After supersession the run-1 controller must have been aborted, so
    // downloadVersionOnce will skip its writeFile.
    expect(firstCall.signal!.aborted).toBe(true);

    // Clean up: resolve the pending download so the test exits.
    await act(async () => { resolveDownload("sha-old-abort", true); });
    await waitFor(() => { expect(downloadResolvers.has("sha-new-abort")).toBe(true); });
    await act(async () => { resolveDownload("sha-new-abort", true); });
  });

  it("a stream of triggers faster than the quiet window still runs a pass (max wait)", async () => {
    // 2026-11-16: the 750 ms trailing quiet window restarts on every trigger;
    // a bulk add landing files < 750 ms apart must not starve auto-sync.
    vi.useFakeTimers();
    try {
      const base = {
        enabled: true, localFiles: EMPTY_LOCAL, locks: EMPTY_LOCKS, currentUserId: "u1",
        vaultRoot: "/tmp/vault", vaultId: null, folders: EMPTY_FOLDERS, onComplete: () => {},
      };
      const mk = (i: number) => ({
        files: [makeFile(`mw${i}`, `mw${i}.bin`)] as VaultFile[],
        versionsByFileId: new Map<string, Version[]>([[`mw${i}`, [makeVersion(`mw${i}`, `sha-mw-${i}`)]]]),
      });
      const { rerender } = renderHook(
        ({ files, versionsByFileId }) => useAutoSync({ ...base, files, versionsByFileId }),
        { wrapper, initialProps: mk(0) },
      );
      let started = false;
      for (let i = 1; i <= 16 && !started; i++) {
        await act(async () => { await vi.advanceTimersByTimeAsync(AUTO_SYNC_QUIET_MS - 250); });
        started = [...downloadResolvers.keys()].some((k) => k.startsWith("sha-mw-"));
        if (!started) rerender(mk(i));
      }
      expect(started).toBe(true);
      for (const k of [...downloadResolvers.keys()]) {
        if (k.startsWith("sha-mw-")) await act(async () => { resolveDownload(k, true); });
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("honors the cooldown after a superseded run finishes (lastFinishedAt is not left stale)", async () => {
    // Regression guard for the audit fix: a superseded run skips the final-
    // commit block, so it used to never set `lastFinishedAt`. With the cooldown
    // measuring `Date.now() - lastFinishedAt` and lastFinishedAt stuck at 0, a
    // later trigger would compute wait=0 and fire immediately — defeating the
    // 2s cooldown that throttles dependency churn. The reset of run-owned state
    // (lastFinishedAt + activeGenRef-if-still-owned) must run regardless of
    // isCurrent(), so the cooldown is honored after ANY completion.
    //
    // Isolation: we keep gen-2 in flight (never resolved) and supersede it with
    // gen-3. gen-3's timer reads `lastFinishedAt` at SCHEDULE time, so the only
    // thing that could have set it is gen-1's superseded completion. If the
    // superseded run failed to set it (the bug), gen-3 fires at wait=0; with the
    // fix it must wait the cooldown.
    vi.useFakeTimers();
    try {
      const filesA: VaultFile[] = [makeFile("f1", "a.bin")];
      const versionsA = new Map<string, Version[]>([
        ["f1", [makeVersion("f1", "sha-cd-1")]],
      ]);
      const filesB: VaultFile[] = [makeFile("f2", "b.bin")];
      const versionsB = new Map<string, Version[]>([
        ["f2", [makeVersion("f2", "sha-cd-2")]],
      ]);
      const filesC: VaultFile[] = [makeFile("f3", "c.bin")];
      const versionsC = new Map<string, Version[]>([
        ["f3", [makeVersion("f3", "sha-cd-3")]],
      ]);

      const baseInput = {
        enabled: true,
        localFiles: EMPTY_LOCAL,
        locks: EMPTY_LOCKS,
        currentUserId: "u1",
        vaultRoot: "/tmp/vault",
      vaultId: null,
        folders: EMPTY_FOLDERS,
        onComplete: () => {},
      };

      const { rerender } = renderHook(
        ({ files, versionsByFileId }) =>
          useAutoSync({ ...baseInput, files, versionsByFileId }),
        { wrapper, initialProps: { files: filesA, versionsByFileId: versionsA } },
      );

      // gen-1's trigger timer fires (only the quiet window: lastFinishedAt is 0).
      await act(async () => { await vi.advanceTimersByTimeAsync(AUTO_SYNC_QUIET_MS + 1); });
      expect(downloadResolvers.has("sha-cd-1")).toBe(true);

      // Supersede gen-1 with gen-2. gen-2's timer is scheduled with wait=0
      // (lastFinishedAt still 0 here). Let it fire so gen-2 is now in flight.
      rerender({ files: filesB, versionsByFileId: versionsB });
      await act(async () => { await vi.advanceTimersByTimeAsync(AUTO_SYNC_QUIET_MS + 1); });
      expect(downloadResolvers.has("sha-cd-2")).toBe(true);

      // NOW let the superseded gen-1 download resolve. Its post-download path
      // must run the reset (set lastFinishedAt) even though its final commit is
      // dropped by the isCurrent() guard, and it must NOT zero the activeGenRef
      // that gen-2 now owns.
      await act(async () => { resolveDownload("sha-cd-1", true); });
      await act(async () => { await Promise.resolve(); });

      // Supersede gen-2 (still in flight) with gen-3. gen-3's timer is scheduled
      // now, reading lastFinishedAt — which gen-1's finish set. So gen-3 must
      // wait the cooldown, not fire immediately.
      rerender({ files: filesC, versionsByFileId: versionsC });

      // Short advance: gen-3 must NOT have started.
      await act(async () => { await vi.advanceTimersByTimeAsync(500); });
      expect(downloadResolvers.has("sha-cd-3")).toBe(false);

      // After the cooldown elapses, gen-3 fires.
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(downloadResolvers.has("sha-cd-3")).toBe(true);

      // Clean up in-flight downloads.
      if (downloadResolvers.has("sha-cd-2")) {
        await act(async () => { resolveDownload("sha-cd-2", true); });
      }
      await act(async () => { resolveDownload("sha-cd-3", true); });
    } finally {
      vi.useRealTimers();
    }
  });

  // ── T7: local-deletion detection + propagation (third bucket) ──────────────

  it("propagates a locally-deleted CHECKED-OUT file: pdm_delete_file + ledgerTombstone + event", async () => {
    // File is locked by me, in the ledger, missing from disk → I deleted my
    // checked-out copy. The pass soft-deletes it in the vault and tombstones the
    // ledger entry (H1: so a reappearing copy isn't auto-re-added). No download.
    const files: VaultFile[] = [makeFile("f1", "frame.sldprt")];
    const versionsByFileId = new Map<string, Version[]>([["f1", [makeVersion("f1", "sha-1")]]]);
    const locks: Lock[] = [
      { id: "l1", file_id: "f1", user_id: "u1", acquired_at: "x", released_at: null, force_released_by: null },
    ];
    seedLedger("frame.sldprt");
    const propagated: string[] = [];
    const unsub = onLocalDeletesPropagated((names) => propagated.push(...names));

    const { result } = renderHook(() =>
      useAutoSync({
        enabled: true, files, localFiles: EMPTY_LOCAL, versionsByFileId, locks,
        currentUserId: "u1", vaultRoot: "/v", folders: EMPTY_FOLDERS, vaultId: "v1", onComplete: () => {},
      }),
      { wrapper },
    );

    await waitFor(() => { expect(result.current.lastRunAt).not.toBeNull(); });
    // No download for a locked-by-me file.
    expect(downloadCalls).toHaveLength(0);
    // Soft-deleted in the vault.
    expect(rpcCalls).toContainEqual({ name: "pdm_delete_file", args: { p_file_id: "f1" } });
    // Ledger entry tombstoned (not removed) so a reappearing copy isn't re-added.
    expect(ledgerTombstoneCalls).toContainEqual({ vaultId: "v1", rel: "frame.sldprt" });
    // Event fired with the file name.
    expect(propagated).toEqual(["frame.sldprt"]);
    unsub();
  });

  it("propagateDeletes: false leaves a checked-out file that is gone from disk alone", async () => {
    const files: VaultFile[] = [makeFile("f1", "frame.sldprt")];
    const versionsByFileId = new Map<string, Version[]>([["f1", [makeVersion("f1", "sha-1")]]]);
    const locks: Lock[] = [
      { id: "l1", file_id: "f1", user_id: "u1", acquired_at: "x", released_at: null, force_released_by: null },
    ];
    seedLedger("frame.sldprt");
    const { result } = renderHook(() =>
      useAutoSync({
        enabled: true, files, localFiles: EMPTY_LOCAL, versionsByFileId, locks, propagateDeletes: false,
        currentUserId: "u1", vaultRoot: "/v", folders: EMPTY_FOLDERS, vaultId: "v1", onComplete: () => {},
      }),
      { wrapper },
    );
    await waitFor(() => { expect(result.current.lastRunAt).not.toBeNull(); });
    expect(downloadCalls).toHaveLength(0);
    expect(rpcCalls.filter((c: { name: string }) => c.name === "pdm_delete_file")).toEqual([]);
    expect(ledgerTombstoneCalls).toEqual([]);
  });

  it("does NOT propagate when the lock is held by ANOTHER user (propagation needs MY lock)", async () => {
    // In ledger + missing from disk, but locked by someone else → NOT my
    // deletion to propagate. It's not in myLocks, so it's treated like the
    // not-checked-out case: re-downloaded (restored), NOT soft-deleted. The
    // all-three-conditions guard means pdm_delete_file never fires here.
    const files: VaultFile[] = [makeFile("f1", "frame.sldprt")];
    const versionsByFileId = new Map<string, Version[]>([["f1", [makeVersion("f1", "sha-1")]]]);
    const locks: Lock[] = [
      { id: "l1", file_id: "f1", user_id: "u2", acquired_at: "x", released_at: null, force_released_by: null },
    ];
    seedLedger("frame.sldprt");

    const { result } = renderHook(() =>
      useAutoSync({
        enabled: true, files, localFiles: EMPTY_LOCAL, versionsByFileId, locks,
        currentUserId: "u1", vaultRoot: "/v", folders: EMPTY_FOLDERS, vaultId: "v1", onComplete: () => {},
      }),
      { wrapper },
    );

    // It's re-downloaded (restored), not propagated.
    await waitFor(() => { expect(downloadResolvers.has("sha-1")).toBe(true); });
    await act(async () => { resolveDownload("sha-1", true); });
    await waitFor(() => { expect(result.current.busy).toBe(false); });
    expect(rpcCalls.find((c) => c.name === "pdm_delete_file")).toBeUndefined();
    expect(ledgerTombstoneCalls).toHaveLength(0);
  });

  it("does NOT propagate when the file is NOT in the ledger (never downloaded here)", async () => {
    // Locked by me + missing from disk, but the ledger has no record → we never
    // materialized it locally. Not a deletion; nothing to propagate.
    const files: VaultFile[] = [makeFile("f1", "frame.sldprt")];
    const versionsByFileId = new Map<string, Version[]>([["f1", [makeVersion("f1", "sha-1")]]]);
    const locks: Lock[] = [
      { id: "l1", file_id: "f1", user_id: "u1", acquired_at: "x", released_at: null, force_released_by: null },
    ];
    // No seedLedger → ledger empty.

    const { result } = renderHook(() =>
      useAutoSync({
        enabled: true, files, localFiles: EMPTY_LOCAL, versionsByFileId, locks,
        currentUserId: "u1", vaultRoot: "/v", folders: EMPTY_FOLDERS, vaultId: "v1", onComplete: () => {},
      }),
      { wrapper },
    );

    await waitFor(() => { expect(result.current.lastRunAt).not.toBeNull(); });
    expect(rpcCalls.find((c) => c.name === "pdm_delete_file")).toBeUndefined();
    expect(ledgerTombstoneCalls).toHaveLength(0);
  });

  it("warn-once: a blocked (not-checked-out) local delete is BOTH warned about AND re-downloaded in one pass", async () => {
    // File is in the ledger, missing from disk, NOT locked by me → I deleted a
    // copy I wasn't checked out for. The pass must (a) warn via the blocked
    // event AND (b) re-download it to restore it. The re-download's ledgerRecord
    // refreshes the stamp so the NEXT pass classifies it "present" (warn-once).
    const files: VaultFile[] = [makeFile("f1", "frame.sldprt")];
    const versionsByFileId = new Map<string, Version[]>([["f1", [makeVersion("f1", "sha-1")]]]);
    seedLedger("frame.sldprt");
    const blocked: string[] = [];
    const unsub = onLocalDeleteBlocked((names) => blocked.push(...names));

    const { result } = renderHook(() =>
      useAutoSync({
        enabled: true, files, localFiles: EMPTY_LOCAL, versionsByFileId, locks: EMPTY_LOCKS,
        currentUserId: "u1", vaultRoot: "/v", folders: EMPTY_FOLDERS, vaultId: "v1", onComplete: () => {},
      }),
      { wrapper },
    );

    // (b) It IS pushed as a download task this pass.
    await waitFor(() => { expect(downloadResolvers.has("sha-1")).toBe(true); });
    await act(async () => { resolveDownload("sha-1", true); });
    await waitFor(() => { expect(result.current.busy).toBe(false); });
    expect(result.current.lastDownloaded).toBe(1);

    // (a) It was warned about (blocked event) in the SAME pass.
    expect(blocked).toEqual(["frame.sldprt"]);
    // The re-download recorded a fresh ledger stamp → next pass sees "present".
    expect(ledgerRecordCalls).toContainEqual({ vaultId: "v1", rel: "frame.sldprt", sha: "sha-1" });
    // Not propagated (it wasn't checked out).
    expect(rpcCalls.find((c) => c.name === "pdm_delete_file")).toBeUndefined();
    unsub();
  });

  it("does nothing special when vaultId is null (ledger/propagation disabled)", async () => {
    // Even with a lock + a missing file, a null vaultId disables the ledger and
    // the third bucket entirely — the pass behaves like the legacy syncer.
    const files: VaultFile[] = [makeFile("f1", "frame.sldprt")];
    const versionsByFileId = new Map<string, Version[]>([["f1", [makeVersion("f1", "sha-1")]]]);
    const locks: Lock[] = [
      { id: "l1", file_id: "f1", user_id: "u1", acquired_at: "x", released_at: null, force_released_by: null },
    ];
    seedLedger("frame.sldprt");

    const { result } = renderHook(() =>
      useAutoSync({
        enabled: true, files, localFiles: EMPTY_LOCAL, versionsByFileId, locks,
        currentUserId: "u1", vaultRoot: "/v", folders: EMPTY_FOLDERS, vaultId: null, onComplete: () => {},
      }),
      { wrapper },
    );

    await waitFor(() => { expect(result.current.lastRunAt).not.toBeNull(); });
    expect(rpcCalls.find((c) => c.name === "pdm_delete_file")).toBeUndefined();
    expect(ledgerTombstoneCalls).toHaveLength(0);
    expect(ledgerRecordCalls).toHaveLength(0);
  });

  // ── Phantom-change guards (triage 2026-07-23) ───────────────────────────────

  it("rootMissing suppresses ALL deletion inference (no propagation, no blocked warning) but still downloads", async () => {
    // Restart with the vault root unplugged: scan publishes [] with
    // rootMissing=true while the ledger (which survives restarts) still lists
    // materialized files. Without the guard this soft-deleted every
    // checked-out file vault-wide and mass-warned "deleted locally".
    const files: VaultFile[] = [makeFile("f1", "locked.bin"), makeFile("f2", "free.bin")];
    const versionsByFileId = new Map<string, Version[]>([
      ["f1", [makeVersion("f1", "sha-locked")]],
      ["f2", [makeVersion("f2", "sha-free")]],
    ]);
    const locks: Lock[] = [
      { id: "l1", file_id: "f1", user_id: "u1", acquired_at: "x", released_at: null, force_released_by: null },
    ];
    seedLedger("locked.bin", "free.bin");
    const blocked: string[] = [];
    const unsub = onLocalDeleteBlocked((names) => blocked.push(...names));

    const { result } = renderHook(() =>
      useAutoSync({
        enabled: true, files, localFiles: EMPTY_LOCAL, versionsByFileId, locks,
        currentUserId: "u1", vaultRoot: "/v", folders: EMPTY_FOLDERS, vaultId: "v1",
        rootMissing: true, onComplete: () => {},
      }),
      { wrapper },
    );

    // The unlocked file still downloads (bootstrap must keep working)…
    await waitFor(() => { expect(downloadResolvers.has("sha-free")).toBe(true); });
    await act(async () => { resolveDownload("sha-free", true); });
    await waitFor(() => { expect(result.current.busy).toBe(false); });
    // …but nothing was inferred as a local deletion.
    expect(rpcCalls.find((c) => c.name === "pdm_delete_file")).toBeUndefined();
    expect(ledgerTombstoneCalls).toHaveLength(0);
    expect(blocked).toEqual([]);
    unsub();
  });

  it("circuit breaker: an empty scan with 2+ live ledger entries never propagates or warns (mass-wipe ≠ deletions)", async () => {
    const files: VaultFile[] = [makeFile("f1", "a.bin"), makeFile("f2", "b.bin")];
    const versionsByFileId = new Map<string, Version[]>([
      ["f1", [makeVersion("f1", "sha-a2")]],
      ["f2", [makeVersion("f2", "sha-b2")]],
    ]);
    const locks: Lock[] = [
      { id: "l1", file_id: "f1", user_id: "u1", acquired_at: "x", released_at: null, force_released_by: null },
    ];
    seedLedger("a.bin", "b.bin");
    const blocked: string[] = [];
    const unsub = onLocalDeleteBlocked((names) => blocked.push(...names));

    const { result } = renderHook(() =>
      useAutoSync({
        enabled: true, files, localFiles: EMPTY_LOCAL, versionsByFileId, locks,
        currentUserId: "u1", vaultRoot: "/v", folders: EMPTY_FOLDERS, vaultId: "v1", onComplete: () => {},
      }),
      { wrapper },
    );

    // The unlocked file re-downloads (restore still happens)…
    await waitFor(() => { expect(downloadResolvers.has("sha-b2")).toBe(true); });
    await act(async () => { resolveDownload("sha-b2", true); });
    await waitFor(() => { expect(result.current.busy).toBe(false); });
    // …but the locked one is NOT soft-deleted and no "deleted locally" warning fires.
    expect(rpcCalls.find((c) => c.name === "pdm_delete_file")).toBeUndefined();
    expect(ledgerTombstoneCalls).toHaveLength(0);
    expect(blocked).toEqual([]);
    unsub();
  });

  it("re-probes disk before the blocked warning: a scan-missed file that IS on disk is neither warned nor overwritten", async () => {
    // walk() drops files whose read throws (sharing violation — SolidWorks/AV
    // holding the file on a cold sha cache). Such a file is absent from the
    // scan but present on disk: the pass must leave it completely alone.
    const files: VaultFile[] = [makeFile("f1", "present.bin"), makeFile("f2", "held.bin")];
    const versionsByFileId = new Map<string, Version[]>([
      ["f1", [makeVersion("f1", "sha-present")]],
      ["f2", [makeVersion("f2", "sha-held")]],
    ]);
    // f1 scanned + synced; f2 missing from the scan but actually on disk.
    const localFiles: LocalFile[] = [
      { basename: "present.bin", relativePath: "present.bin", absolutePath: "/v/present.bin", sha256: "sha-present", sizeBytes: 1, readonly: true },
    ];
    seedLedger("held.bin");
    seedOnDisk("/v/held.bin");
    const blocked: string[] = [];
    const unsub = onLocalDeleteBlocked((names) => blocked.push(...names));

    const { result } = renderHook(() =>
      useAutoSync({
        enabled: true, files, localFiles, versionsByFileId, locks: EMPTY_LOCKS,
        currentUserId: "u1", vaultRoot: "/v", folders: EMPTY_FOLDERS, vaultId: "v1", onComplete: () => {},
      }),
      { wrapper },
    );

    await waitFor(() => { expect(result.current.lastRunAt).not.toBeNull(); });
    // No download queued for the on-disk-but-unreadable file, and no warning.
    expect(downloadCalls.find((c) => c.sha === "sha-held")).toBeUndefined();
    expect(blocked).toEqual([]);
    expect(result.current.lastSkipped).toBeGreaterThanOrEqual(1);
    unsub();
  });

  it("skips files whose folder_id is not in the folder snapshot (no collapsed-to-root download)", async () => {
    // A realtime file event can land before the folder refetch that carries
    // its parent. folderPath would collapse the dest to the vault root —
    // downloading the file there and stranding an orphan. The file must be
    // skipped for the pass instead.
    const folders: Folder[] = [
      { id: "known", vault_id: "v1", parent_id: null, name: "chassis", created_at: "x" },
    ];
    const files: VaultFile[] = [
      makeFile("f1", "ok.bin", "known"),
      makeFile("f2", "orphan.bin", "not-fetched-yet"),
    ];
    const versionsByFileId = new Map<string, Version[]>([
      ["f1", [makeVersion("f1", "sha-ok")]],
      ["f2", [makeVersion("f2", "sha-orphan")]],
    ]);

    const { result } = renderHook(() =>
      useAutoSync({
        enabled: true, files, localFiles: EMPTY_LOCAL, versionsByFileId, locks: EMPTY_LOCKS,
        currentUserId: "u1", vaultRoot: "/v", folders, vaultId: "v1", onComplete: () => {},
      }),
      { wrapper },
    );

    // The resolvable file downloads to its real folder path…
    await waitFor(() => { expect(downloadResolvers.has("sha-ok")).toBe(true); });
    expect(downloadCalls.find((c) => c.sha === "sha-ok")!.dest).toBe("/v/chassis/ok.bin");
    await act(async () => { resolveDownload("sha-ok", true); });
    await waitFor(() => { expect(result.current.busy).toBe(false); });
    // …the unresolvable one is not fetched at all (and certainly not to "/v/orphan.bin").
    expect(downloadCalls.find((c) => c.sha === "sha-orphan")).toBeUndefined();
  });
});
