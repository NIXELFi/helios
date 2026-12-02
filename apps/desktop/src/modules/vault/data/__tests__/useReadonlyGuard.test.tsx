import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Folder, Lock, VaultFile } from "../types";
import type { LocalFile } from "../useLocalFolderScan";

const h = vi.hoisted(() => ({ set: vi.fn(), flip: vi.fn(), bytesAre: vi.fn(), touched: vi.fn() }));
vi.mock("../fs-readonly", () => ({ setReadonly: h.set, flipSwReadonly: h.flip, touchedLately: h.touched }));
vi.mock("../disk-guard", () => ({ bytesAre: h.bytesAre }));

import { readonlyFixes, useReadonlyGuard } from "../useReadonlyGuard";

const file = (id: string, sha = "new"): VaultFile => ({ id, vault_id: "v", folder_id: null, name: `${id}.SLDPRT`, latest_version_id: "x", created_at: "x", latest: { id: "x", file_id: id, version_num: 2, sha256: sha, size_bytes: 1, author_id: "a", comment: null, parent_version_id: null, revision: null, created_at: "x" } }) as unknown as VaultFile;
const copy = (id: string, sha: string, readonly: boolean): LocalFile => ({ basename: `${id}.SLDPRT`, relativePath: `${id}.SLDPRT`, absolutePath: `C:/v/${id}.SLDPRT`, sha256: sha, sizeBytes: 1, readonly }) as unknown as LocalFile;
const lock = (id: string, user: string, released: string | null = null): Lock => ({ id: `l${id}`, file_id: id, user_id: user, acquired_at: "x", released_at: released, force_released_by: null });
const NO: Folder[] = [];

describe("readonlyFixes", () => {
  it("mine and read-only becomes writable; nobody's of mine, writable and current becomes read-only", () => {
    expect(readonlyFixes([file("a"), file("b")], [copy("a", "new", true), copy("b", "new", false)], [lock("a", "me")], "me", NO)).toEqual([
      { fileId: "a", path: "C:/v/a.SLDPRT", sha: "new", readonly: false },
      { fileId: "b", path: "C:/v/b.SLDPRT", sha: "new", readonly: true },
    ]);
  });
  it("an older version of mine keeps its mark: it is what keeps it from being sent as an edit", () => expect(readonlyFixes([file("a")], [copy("a", "older", true)], [lock("a", "me")], "me", NO)).toEqual([]));
  it("a writable copy that differs may be work and is never frozen", () => expect(readonlyFixes([file("a")], [copy("a", "edited", false)], [], "me", NO)).toEqual([]));
  it("somebody else's check-out does not make it mine, and a released one is none", () => {
    expect(readonlyFixes([file("a")], [copy("a", "new", true)], [lock("a", "them")], "me", NO)).toEqual([]);
    expect(readonlyFixes([file("a")], [copy("a", "new", true)], [lock("a", "me", "then")], "me", NO)).toEqual([]);
  });
  it("a file whose folder is not known has no path to touch", () => expect(readonlyFixes([{ ...file("a"), folder_id: "gone" }], [copy("a", "new", false)], [], "me", NO)).toEqual([]));
});

describe("useReadonlyGuard", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    for (const f of Object.values(h)) f.mockReset();
    h.set.mockResolvedValue(true);
    h.bytesAre.mockResolvedValue(true);
    h.touched.mockReturnValue(false);
  });
  afterEach(() => vi.useRealTimers());
  const base = { enabled: true, files: [file("a")], localFiles: [copy("a", "new", false)], locks: [] as Lock[] | null, currentUserId: "me", folders: NO, vaultId: "v" };
  const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

  it("waits until a mark has looked wrong for a while, then sets it on disk and in SolidWorks", async () => {
    renderHook(() => useReadonlyGuard(base));
    await pass(10_500);
    expect(h.set).not.toHaveBeenCalled();
    await pass(10_000);
    expect(h.set).toHaveBeenCalledWith("C:/v/a.SLDPRT", true);
    expect(h.flip).toHaveBeenCalledWith("C:/v/a.SLDPRT", true, { reason: "released" });
  });
  it("the check-out that shows up meanwhile wins: nothing is frozen", async () => {
    const r = renderHook((p: typeof base) => useReadonlyGuard(p), { initialProps: base });
    await pass(10_500);
    r.rerender({ ...base, locks: [lock("a", "me")] });
    await pass(60_000);
    expect(h.set).not.toHaveBeenCalled();
  });
  it("a copy this computer just marked is left alone, however the lock list looks", async () => {
    h.touched.mockReturnValue(true);
    renderHook(() => useReadonlyGuard(base));
    await pass(60_000);
    expect(h.set).not.toHaveBeenCalled();
  });
  it("saved since the scan: left writable", async () => {
    h.bytesAre.mockResolvedValue(false);
    renderHook(() => useReadonlyGuard(base));
    await pass(60_000);
    expect(h.set).not.toHaveBeenCalled();
  });
  it("a mark that did not change is not told to SolidWorks as if it had", async () => {
    h.set.mockResolvedValue(false);
    renderHook(() => useReadonlyGuard(base));
    await pass(30_000);
    expect(h.set).toHaveBeenCalled();
    expect(h.flip).not.toHaveBeenCalled();
  });
  it("does nothing while off, without a lock list, or between two vaults", async () => {
    for (const over of [{ enabled: false }, { locks: null }, { vaultId: "other" }]) renderHook(() => useReadonlyGuard({ ...base, ...over }));
    await pass(60_000);
    expect(h.set).not.toHaveBeenCalled();
  });
});
