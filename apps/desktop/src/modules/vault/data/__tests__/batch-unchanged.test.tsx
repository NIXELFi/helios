import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ rpc: vi.fn(), upload: vi.fn(), invoke: vi.fn(), readFile: vi.fn(), stat: vi.fn(), refs: vi.fn(async () => {}), props: vi.fn(async () => {}) }));
vi.mock("@helios/auth", () => ({ useSupabaseClient: () => client, useUser: () => ({ id: "me" }) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: h.invoke }));
vi.mock("@tauri-apps/plugin-fs", () => ({ readFile: h.readFile, stat: h.stat, exists: vi.fn(async () => true), readTextFile: vi.fn(async () => { throw new Error("none"); }), writeTextFile: vi.fn(async () => {}), mkdir: vi.fn(async () => {}), BaseDirectory: { AppLocalData: 1 } }));
const client = { rpc: h.rpc, storage: { from: () => ({ upload: h.upload }) }, from: () => ({}) };

vi.mock("../useRecordRefs", () => ({ useRecordRefs: () => ({ run: h.refs }) }));
vi.mock("../useRecordProperties", () => ({ useRecordProperties: () => ({ run: h.props }) }));
import { useVaultBatchOps, type BatchCtx } from "../useVaultBatchOps";
import type { VaultFile, Version } from "../types";
import { useCheckIn } from "../useCheckIn";
import { busyReasons } from "../../../../shell/busy";

const sha = (i: number) => String(i).padStart(64, "a");
const version = (i: number): Version => ({ id: `v${i}`, file_id: `f${i}`, version_num: 3, sha256: sha(i), size_bytes: 10, author_id: "x", comment: null, parent_version_id: null, revision: null, created_at: "2026-01-01" }) as Version;
const N = 12;
const files = Array.from({ length: N }, (_, i) => ({ id: `f${i}`, vault_id: "v", folder_id: null, name: `p${i}.txt`, latest_version_id: `v${i}`, created_at: "x", published_at: "x", latest: version(i) }) as unknown as VaultFile);
const ctx = (): BatchCtx => ({
  files, localFiles: files.map((f, i) => ({ basename: f.name, relativePath: f.name, absolutePath: `/v/${f.name}`, sha256: sha(i), sizeBytes: 10, readonly: false })),
  versionsByFileId: new Map(files.map((f, i) => [f.id, [version(i)]])), vaultRoot: "/v", folders: [], vaultId: null,
  locks: files.map((f) => ({ id: `l${f.id}`, file_id: f.id, user_id: "me", acquired_at: "x", released_at: null, force_released_by: null })) as BatchCtx["locks"], currentUserId: "me",
});
const ids = files.map((f) => f.id);

let now = 0, most = 0;
beforeEach(() => {
  for (const k of ["rpc", "upload", "invoke", "readFile", "stat"] as const) h[k].mockReset();
  now = 0; most = 0;
  h.stat.mockResolvedValue({ size: 10, mtime: new Date(5) });
  h.invoke.mockImplementation(async (cmd: string, a: { path: string }) => (cmd === "file_sha256" ? sha(Number(/p(\d+)/.exec(a.path)![1])) : null));
  h.rpc.mockImplementation(async (_: string, a: { p_file_id: string }) => {
    most = Math.max(most, ++now);
    await new Promise((r) => setTimeout(r, 5));
    now--;
    return { data: version(Number(a.p_file_id.slice(1))), error: null };
  });
});

async function go(op: "checkin" | "cancel", o = {}) {
  const { result } = renderHook(() => useVaultBatchOps(ctx()));
  let r!: Awaited<ReturnType<typeof result.current.run>>;
  await act(async () => { r = await result.current.run(op, ids, o); });
  return r!;
}

describe("checking in files nobody changed", () => {
  it("is one call per file, side by side, and no bytes are read or sent", async () => {
    const r = await go("checkin", { includeUnchangedMine: true, expectUnchanged: new Set(ids) });
    expect(r.ok).toBe(N);
    expect(r.unchanged).toHaveLength(N);
    expect(h.rpc.mock.calls.map((c) => c[0])).toEqual(Array(N).fill("pdm_check_in"));
    expect(h.rpc.mock.calls[0]![1]).toMatchObject({ p_sha256: sha(0), p_base_sha256: sha(0) });
    expect(h.readFile).not.toHaveBeenCalled();
    expect(h.upload).not.toHaveBeenCalled();
    expect(most).toBe(6);
  });
  it("one saved since the scan is left alone when no new version was promised", async () => {
    const real = h.invoke.getMockImplementation()!;
    h.invoke.mockImplementation(async (cmd: string, a: { path: string }) => (cmd === "file_sha256" && a.path.endsWith("p4.txt") ? "b".repeat(64) : real(cmd, a)));
    const r = await go("checkin", { includeUnchangedMine: true, expectUnchanged: new Set(ids) });
    expect(r.ok).toBe(N - 1);
    expect(r.outcomes).toMatchObject([{ id: "f4", kind: "skipped" }]);
    expect(h.rpc.mock.calls.some((c) => c[1].p_file_id === "f4")).toBe(false);
  });
  it("a newer version that landed meanwhile is refused by the server and said", async () => {
    h.rpc.mockResolvedValue({ data: null, error: { message: "A newer version (v4) was checked in after your copy was made, so checking it in would replace that work. Get the latest, redo your change, then check in." } });
    const r = await go("checkin", { includeUnchangedMine: true });
    expect(r.ok).toBe(0);
    expect(r.failedCount).toBe(N);
    expect(h.invoke.mock.calls.some((c) => c[0] === "set_path_readonly")).toBe(false);
  });
  it("nothing is recorded again for them, but a new file's first check-in is recorded", async () => {
    h.refs.mockClear();
    const was = files[2]!.published_at;
    (files[2] as { published_at: string | null }).published_at = null;
    const r = await go("checkin", { includeUnchangedMine: true });
    (files[2] as { published_at: string | null | undefined }).published_at = was;
    expect(r.ok).toBe(N);
    await vi.waitFor(() => expect(h.props).toHaveBeenCalled());
    expect(h.refs.mock.calls.map((x) => (x as unknown[])[0])).toEqual(["v2"]);
  });
  it("a copy that cannot be made read-only again is said", async () => {
    const real = h.invoke.getMockImplementation()!;
    h.invoke.mockImplementation(async (cmd: string, a: { path: string }) => { if (cmd === "set_path_readonly" && a.path.endsWith("p5.txt")) throw new Error("denied"); return real(cmd, a); });
    const r = await go("checkin", { includeUnchangedMine: true });
    expect(r.outcomes).toMatchObject([{ id: "f5", reason: expect.stringContaining("could not be made read-only") }]);
  });
  it("one saved while the call ran stays writable", async () => {
    let n = 0;
    h.stat.mockImplementation(async () => ({ size: 10, mtime: new Date(++n) }));
    const r = await go("checkin", { includeUnchangedMine: true });
    expect(r.outcomes).toHaveLength(N);
    expect(h.invoke.mock.calls.some((c) => c[0] === "set_path_readonly")).toBe(false);
  });
});

it("undoing check-outs goes side by side", async () => {
  const r = await go("cancel");
  expect(r.ok).toBe(N);
  expect(most).toBe(6);
});

describe("the automatic update", () => {
  const real = () => h.rpc.getMockImplementation()!;
  it("waits while a batch runs, and is let go after it", async () => {
    const seen: number[] = [];
    const rpc = real();
    h.rpc.mockImplementation(async (...a: unknown[]) => {
      seen.push(busyReasons().length);
      return rpc(...a);
    });
    await go("checkin", { includeUnchangedMine: true });
    expect(new Set(seen)).toEqual(new Set([1]));
    expect(busyReasons()).toEqual([]);
  });

  it("waits while one file is checked in, also when that fails", async () => {
    const { result } = renderHook(() => useCheckIn());
    const seen: number[] = [];
    h.rpc.mockImplementation(async (fn: string) => {
      seen.push(busyReasons().length);
      return fn === "pdm_object_exists" ? { data: true, error: null } : { data: null, error: { message: "no" } };
    });
    await act(async () => void (await result.current.run("f0" as never, new Uint8Array([1, 2]).buffer, null)));
    await act(async () => void (await result.current.runSame("f0" as never, { sha256: sha(0), size_bytes: 10 }, null)));
    expect(seen).toEqual([1, 1, 1]);
    expect(busyReasons()).toEqual([]);
  });
});
