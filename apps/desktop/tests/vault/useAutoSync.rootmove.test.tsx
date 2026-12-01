import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { SupabaseAuthProvider } from "@helios/auth";
import type { ReactNode } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useAutoSync } from "../../src/modules/vault/data/useAutoSync";
import { __resetLedgerCacheForTests, ledgerMarkAway, loadLedger } from "../../src/modules/vault/data/sync-ledger";
import type { Folder, Lock, VaultFile, Version } from "../../src/modules/vault/data/types";
import type { LocalFile } from "../../src/modules/vault/data/useLocalFolderScan";

// The REAL sync ledger runs here (seeded through readTextFile): the bug was in how
// the breaker's verdict and the ledger work together over two passes.

const downloadCalls: Array<{ sha: string; dest: string }> = [];
vi.mock("../../src/modules/vault/data/useDownloadVersion", () => ({
  useDownloadVersion: () => ({
    run: (sha: string, dest: string) => { downloadCalls.push({ sha, dest }); return Promise.resolve(true); },
    loading: false, error: null,
  }),
}));
const onDiskPaths = vi.hoisted(() => new Set<string>());
vi.mock("@tauri-apps/plugin-fs", () => ({
  exists: (path: string) => Promise.resolve(onDiskPaths.has(path)),
  mkdir: () => Promise.resolve(),
  readTextFile: () => Promise.resolve(JSON.stringify({ entries: {
    "locked.sldprt": { sha256: "sha-locked", recordedAt: "2026-11-01T00:00:00Z" },
    "free.sldprt": { sha256: "sha-free", recordedAt: "2026-11-01T00:00:00Z" },
    "other.sldprt": { sha256: "sha-other", recordedAt: "2026-11-01T00:00:00Z" },
  } })),
  writeTextFile: () => Promise.resolve(),
  BaseDirectory: { AppLocalData: 1 },
}));
vi.mock("../../src/modules/vault/data/fs-readonly", () => ({
  setReadonly: () => Promise.resolve(true),
  flipSwReadonly: vi.fn(),
}));

const rpcCalls: Array<{ name: string; args: unknown }> = [];
function makeClient(): SupabaseClient {
  return {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: { user: { id: "u1" } } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
    rpc: (name: string, args: unknown) => { rpcCalls.push({ name, args }); return Promise.resolve({ data: null, error: null }); },
  } as unknown as SupabaseClient;
}
const client = makeClient();
const wrapper = ({ children }: { children: ReactNode }) => <SupabaseAuthProvider client={client}>{children}</SupabaseAuthProvider>;

const file = (id: string, name: string): VaultFile => ({ id, vault_id: "v1", folder_id: null, name, latest_version_id: `${id}-v1`, created_at: "2026-01-01T00:00:00Z" } as VaultFile);
const ver = (fileId: string, sha: string): Version => ({ id: `${fileId}-v1`, file_id: fileId, version_num: 1, sha256: sha, size_bytes: 100, author_id: "u1", comment: null, parent_version_id: null, created_at: "2026-01-01T00:00:00Z" } as Version);
const local = (root: string, name: string, sha: string, readonly = true): LocalFile => ({ basename: name, relativePath: name, absolutePath: `${root}/${name}`, sha256: sha, sizeBytes: 100, readonly });
const NO_FOLDERS: Folder[] = [];
const files = [file("f1", "locked.sldprt"), file("f2", "free.sldprt"), file("f3", "other.sldprt")];
const versionsByFileId = new Map<string, Version[]>([["f1", [ver("f1", "sha-locked")]], ["f2", [ver("f2", "sha-free")]], ["f3", [ver("f3", "sha-other")]]]);
const locks: Lock[] = [{ id: "l1", file_id: "f1", user_id: "u1", acquired_at: "x", released_at: null, force_released_by: null }];
const deletes = () => rpcCalls.filter((c) => c.name === "pdm_delete_file");

type Props = { localFiles: LocalFile[]; rootMissing: boolean; vaultRoot: string; propagateDeletes?: boolean; folders?: Folder[]; files?: VaultFile[] };
function mount(initial: Props) {
  return renderHook(
    (p: Props) => useAutoSync({
      enabled: true, files: p.files ?? files, propagateDeletes: p.propagateDeletes, localFiles: p.localFiles, versionsByFileId, locks,
      currentUserId: "u1", vaultRoot: p.vaultRoot, folders: p.folders ?? NO_FOLDERS, vaultId: "v1", rootMissing: p.rootMissing, onComplete: () => {},
    }),
    { wrapper, initialProps: initial },
  );
}

describe("Classic auto sync: the vault folder is emptied, moved or pointed somewhere new", () => {
  beforeEach(() => {
    downloadCalls.length = 0; rpcCalls.length = 0; onDiskPaths.clear(); localStorage.clear();
    __resetLedgerCacheForTests();
  });

  it("a new empty folder: my check-out is not deleted for everyone on the pass after the downloads", async () => {
    // Pass 1: the new <root>/<vault> is not there yet: [] + rootMissing.
    const { result, rerender } = mount({ localFiles: [], rootMissing: true, vaultRoot: "/new/SDM27" });
    await waitFor(() => { expect(result.current.lastRunAt).not.toBeNull(); });
    expect(downloadCalls.map((d) => d.dest).sort()).toEqual(["/new/SDM27/free.sldprt", "/new/SDM27/other.sldprt"]);
    expect(deletes()).toEqual([]);
    const firstRun = result.current.lastRunAt;

    // Pass 2: the rescan sees the two downloads. The checked-out file was never fetched.
    for (const d of downloadCalls) onDiskPaths.add(d.dest);
    const second = [local("/new/SDM27", "free.sldprt", "sha-free"), local("/new/SDM27", "other.sldprt", "sha-other")];
    await act(async () => { rerender({ localFiles: second, rootMissing: false, vaultRoot: "/new/SDM27" }); });
    await waitFor(() => { expect(result.current.lastRunAt).not.toBe(firstRun); }, { timeout: 8000 });
    expect(deletes()).toEqual([]);
    // Away, with the sha kept as the base of a later check-in.
    expect((await loadLedger("v1")).entries["locked.sldprt"]).toMatchObject({ sha256: "sha-locked", away: true });
  }, 15000);

  it("an emptied folder: the same, with the root still there", async () => {
    const { result, rerender } = mount({ localFiles: [], rootMissing: false, vaultRoot: "/v/SDM27" });
    await waitFor(() => { expect(result.current.lastRunAt).not.toBeNull(); });
    expect(deletes()).toEqual([]);
    const firstRun = result.current.lastRunAt;
    for (const d of downloadCalls) onDiskPaths.add(d.dest);
    const second = [local("/v/SDM27", "free.sldprt", "sha-free"), local("/v/SDM27", "other.sldprt", "sha-other")];
    await act(async () => { rerender({ localFiles: second, rootMissing: false, vaultRoot: "/v/SDM27" }); });
    await waitFor(() => { expect(result.current.lastRunAt).not.toBe(firstRun); }, { timeout: 8000 });
    expect(deletes()).toEqual([]);
  }, 15000);

  it("a new folder that already holds other files: what the ledger says was at the old place", async () => {
    // A pass at the old place, everything there.
    for (const n of ["locked.sldprt", "free.sldprt", "other.sldprt"]) onDiskPaths.add(`/old/SDM27/${n}`);
    const old = [local("/old/SDM27", "locked.sldprt", "sha-locked", false), local("/old/SDM27", "free.sldprt", "sha-free"), local("/old/SDM27", "other.sldprt", "sha-other")];
    const { result, rerender } = mount({ localFiles: old, rootMissing: false, vaultRoot: "/old/SDM27" });
    await waitFor(() => { expect(result.current.lastRunAt).not.toBeNull(); });
    expect(deletes()).toEqual([]);
    const firstRun = result.current.lastRunAt;

    // The Helios folder now points at a copy without my checked-out file.
    for (const n of ["free.sldprt", "other.sldprt"]) onDiskPaths.add(`/new/SDM27/${n}`);
    const moved = [local("/new/SDM27", "free.sldprt", "sha-free"), local("/new/SDM27", "other.sldprt", "sha-other")];
    await act(async () => { rerender({ localFiles: moved, rootMissing: false, vaultRoot: "/new/SDM27" }); });
    await waitFor(() => { expect(result.current.lastRunAt).not.toBe(firstRun); }, { timeout: 8000 });
    expect(deletes()).toEqual([]);
    const secondRun = result.current.lastRunAt;

    // And it stays so on the passes after.
    const again = [...moved];
    await act(async () => { rerender({ localFiles: again, rootMissing: false, vaultRoot: "/new/SDM27" }); });
    await waitFor(() => { expect(result.current.lastRunAt).not.toBe(secondRun); }, { timeout: 8000 });
    expect(deletes()).toEqual([]);
  }, 20000);

  it("the new look runs first at the new folder: my check-out is away before the folder counts as known", async () => {
    localStorage.setItem("helios.vault.autoSyncRoot.v1", "/old/SDM27");
    for (const n of ["free.sldprt", "other.sldprt"]) onDiskPaths.add(`/new/SDM27/${n}`);
    const moved = [local("/new/SDM27", "free.sldprt", "sha-free"), local("/new/SDM27", "other.sldprt", "sha-other")];
    const { result, rerender } = mount({ localFiles: moved, rootMissing: false, vaultRoot: "/new/SDM27", propagateDeletes: false });
    await waitFor(() => { expect(result.current.lastRunAt).not.toBeNull(); });
    const firstRun = result.current.lastRunAt;
    expect((await loadLedger("v1")).entries["locked.sldprt"]?.away).toBe(true);
    // Switched to Classic, which propagates.
    await act(async () => { rerender({ localFiles: [...moved], rootMissing: false, vaultRoot: "/new/SDM27" }); });
    await waitFor(() => { expect(result.current.lastRunAt).not.toBe(firstRun); }, { timeout: 8000 });
    expect(deletes()).toEqual([]);
  }, 15000);

  it("a check-out whose folder row is not there yet keeps the new folder unknown", async () => {
    localStorage.setItem("helios.vault.autoSyncRoot.v1", "/old/SDM27");
    const inFolder = [{ ...files[0]!, folder_id: "d1" } as VaultFile, files[1]!, files[2]!];
    for (const n of ["free.sldprt", "other.sldprt"]) onDiskPaths.add(`/new/SDM27/${n}`);
    const moved = [local("/new/SDM27", "free.sldprt", "sha-free"), local("/new/SDM27", "other.sldprt", "sha-other")];
    const { result } = mount({ localFiles: moved, rootMissing: false, vaultRoot: "/new/SDM27", files: inFolder });
    await waitFor(() => { expect(result.current.lastRunAt).not.toBeNull(); });
    expect(localStorage.getItem("helios.vault.autoSyncRoot.v1")).toBe("/old/SDM27");
  }, 15000);

  it("copies already marked away do not weaken the empty-scan breaker", async () => {
    await ledgerMarkAway("v1", "free.sldprt");
    await ledgerMarkAway("v1", "other.sldprt");
    const { result } = mount({ localFiles: [], rootMissing: false, vaultRoot: "/v/SDM27" });
    await waitFor(() => { expect(result.current.lastRunAt).not.toBeNull(); });
    expect(deletes()).toEqual([]);
  }, 15000);

  it("a checked-out copy deleted in a folder that did not move is still deleted from the vault", async () => {
    for (const n of ["locked.sldprt", "free.sldprt", "other.sldprt"]) onDiskPaths.add(`/v/SDM27/${n}`);
    const all = [local("/v/SDM27", "locked.sldprt", "sha-locked", false), local("/v/SDM27", "free.sldprt", "sha-free"), local("/v/SDM27", "other.sldprt", "sha-other")];
    const { result, rerender } = mount({ localFiles: all, rootMissing: false, vaultRoot: "/v/SDM27" });
    await waitFor(() => { expect(result.current.lastRunAt).not.toBeNull(); });
    expect(deletes()).toEqual([]);
    const firstRun = result.current.lastRunAt;

    onDiskPaths.delete("/v/SDM27/locked.sldprt");
    await act(async () => { rerender({ localFiles: all.slice(1), rootMissing: false, vaultRoot: "/v/SDM27" }); });
    await waitFor(() => { expect(result.current.lastRunAt).not.toBe(firstRun); }, { timeout: 8000 });
    expect(deletes()).toEqual([{ name: "pdm_delete_file", args: { p_file_id: "f1" } }]);
  }, 15000);
});
