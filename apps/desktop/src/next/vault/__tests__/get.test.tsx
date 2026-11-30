/** The real batch run against a disk that answers for itself: every state drawn as behind is fetched, nothing else is. */
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ download: vi.fn(), acquire: vi.fn(), release: vi.fn(), remove: vi.fn(), ro: vi.fn(), onDisk: vi.fn(), bytesAre: vi.fn(), hold: vi.fn(), entries: {} as Record<string, { sha256: string; deletedAt?: string }> }));
vi.mock("../../../modules/vault/data/useDownloadVersion", () => ({ useDownloadVersion: () => ({ run: h.download }), CHANGED_ON_DISK: "x" }));
vi.mock("../../../modules/vault/data/useAcquireLock", () => ({ useAcquireLock: () => ({ run: h.acquire }) }));
vi.mock("../../../modules/vault/data/useReleaseLock", () => ({ useReleaseLock: () => ({ run: h.release }) }));
vi.mock("../../../modules/vault/data/useDeleteFile", () => ({ useDeleteFile: () => ({ run: h.remove }) }));
vi.mock("../../../modules/vault/data/useCheckIn", () => ({ useCheckIn: () => ({ run: vi.fn() }) }));
vi.mock("../../../modules/vault/data/useRecordRefs", () => ({ useRecordRefs: () => ({ run: vi.fn() }) }));
vi.mock("../../../modules/vault/data/useRecordProperties", () => ({ useRecordProperties: () => ({ run: vi.fn() }) }));
vi.mock("../../../modules/vault/data/fs-readonly", () => ({ setReadonly: h.ro, flipSwReadonly: vi.fn() }));
vi.mock("../../../modules/vault/data/sync-ledger", () => ({ loadLedger: async () => ({ entries: { ...h.entries } }), ledgerRecord: vi.fn(async () => {}), ledgerRemove: vi.fn(async () => {}) }));
vi.mock("@tauri-apps/plugin-fs", () => ({ readFile: vi.fn(), stat: vi.fn() }));
vi.mock("../../../modules/vault/data/useCheckOutFile", () => ({ UNREADABLE_HERE: "It is on this computer but could not be read." }));

import { useVaultBatchOps, type BatchCtx } from "../../../modules/vault/data/useVaultBatchOps";
import type { Lock, VaultFile, Version } from "../../../modules/vault/data/types";
import type { LocalFile } from "../../../modules/vault/data/useLocalFolderScan";
import { computeStates } from "../state";
import { getResult } from "../words";

const latest = { id: "v4", file_id: "f", version_num: 4, sha256: "four", size_bytes: 10, author_id: "a", comment: null, parent_version_id: null, revision: null, created_at: "2026-11-20T00:00:00Z" } as Version;
const file: VaultFile = { id: "f", vault_id: "v", folder_id: null, name: "f.SLDPRT", latest_version_id: "v4", created_at: "x", published_at: "x", latest };
const local = (sha: string, readonly: boolean): LocalFile => ({ basename: "f.SLDPRT", relativePath: "f.SLDPRT", absolutePath: "/v/f.SLDPRT", sha256: sha, sizeBytes: 1, readonly });
const lock = (user: string): Lock => ({ id: "l", file_id: "f", user_id: user, acquired_at: "2026-11-25T00:00:00Z", released_at: null, force_released_by: null });
const guard = { onDisk: h.onDisk, bytesAre: h.bytesAre, holdStill: async () => h.hold };

function setup(localFiles: LocalFile[] | null, locks: Lock[] = [], over: Partial<BatchCtx> = {}) {
  const ctx: BatchCtx = { files: [file], localFiles, versionsByFileId: new Map([["f", [latest]]]), vaultRoot: "/v", folders: [], vaultId: "v", locks, currentUserId: "me", disk: guard, ...over };
  const r = renderHook((c: BatchCtx) => useVaultBatchOps(c), { initialProps: ctx });
  const state = computeStates({ files: [file], folders: [], localFiles, vaultPath: "/v", rootMissing: false, openInSw: new Set(), lockByFile: new Map(locks.map((l) => [l.file_id, l])), me: "me", ledger: h.entries, versionNums: new Map(), versionsAnswered: new Set(), cadRunning: false, kept: new Set() }).get("f")!;
  const get = async () => {
    let out: Awaited<ReturnType<typeof r.result.current.run>> = null;
    await act(async () => { out = await r.result.current.run("getLatest", ["f"]); });
    return out as unknown as NonNullable<Awaited<ReturnType<typeof r.result.current.run>>>;
  };
  return { ...r, ctx, state, get };
}

beforeEach(() => {
  for (const k of ["download", "acquire", "release", "remove", "ro", "onDisk", "bytesAre", "hold"] as const) h[k].mockReset();
  h.download.mockImplementation(async (_s: string, _d: string, _sig: unknown, still?: () => Promise<boolean>) => (still ? await still() : true));
  h.onDisk.mockResolvedValue(false);
  h.bytesAre.mockResolvedValue(true);
  h.hold.mockResolvedValue(true);
  for (const k of Object.keys(h.entries)) delete h.entries[k];
});

describe("every state drawn as behind is really fetched", () => {
  it("a read only older copy", async () => {
    const s = setup([local("three", true)]);
    expect(s.state.here).toBe("behind");
    expect((await s.get()).done).toEqual(["f"]);
    expect(h.ro).toHaveBeenCalledWith("/v/f.SLDPRT", true);
  });
  it("a writable one that nobody touched", async () => {
    h.entries["f.sldprt"] = { sha256: "three" };
    const s = setup([local("three", false)], [], { known: () => 3 });
    expect(s.state.here).toBe("behind");
    expect((await s.get()).done).toEqual(["f"]);
  });
  it("the same when it is mine, and it stays writable", async () => {
    h.entries["f.sldprt"] = { sha256: "three" };
    const s = setup([local("three", false)], [lock("me")], { known: () => 3 });
    expect(s.state.here).toBe("behind");
    expect((await s.get()).done).toEqual(["f"]);
    expect(h.ro).not.toHaveBeenCalled();
  });
  it("one that is not here", async () => {
    const s = setup([]);
    expect(s.state.here).toBe("notHere");
    expect((await s.get()).done).toEqual(["f"]);
  });
});

describe("and nothing that may be work is replaced", () => {
  it("an edit is kept, and it is said", async () => {
    h.entries["f.sldprt"] = { sha256: "three" };
    const s = setup([local("mine", false)]);
    expect(s.state.here).toBe("edited");
    const r = await s.get();
    expect(h.download).not.toHaveBeenCalled();
    expect(getResult(r).text).toContain("kept your local changes");
  });
  it("a writable copy saved since the scan is not untouched anymore", async () => {
    h.entries["f.sldprt"] = { sha256: "three" };
    h.bytesAre.mockResolvedValue(false);
    const r = await setup([local("three", false)]).get();
    expect(h.download).not.toHaveBeenCalled();
    expect(r.outcomes[0]!.kind).toBe("skipped");
  });
  it("a tombstone is not our copy", async () => {
    h.entries["f.sldprt"] = { sha256: "three", deletedAt: "2026-11-28T00:00:00Z" };
    await setup([local("three", false)]).get();
    expect(h.download).not.toHaveBeenCalled();
  });
  it("on disk but missing from the scan", async () => {
    h.onDisk.mockResolvedValue(true);
    h.bytesAre.mockResolvedValue(false);
    const r = await setup([], [lock("me")]).get();
    expect(h.download).not.toHaveBeenCalled();
    expect(r.outcomes[0]!.reason).toContain("could not be read");
  });
  it("but the newest version, landed by auto sync since the scan, is what was asked for", async () => {
    h.onDisk.mockResolvedValue(true);
    h.bytesAre.mockImplementation(async (_p: string, sha: string) => sha === "four");
    const r = await setup([]).get();
    expect(h.download).not.toHaveBeenCalled();
    expect(r.done).toEqual(["f"]);
  });
  it("saved while it was on its way", async () => {
    h.hold.mockResolvedValue(false);
    h.bytesAre.mockImplementation(async (_p: string, sha: string) => sha !== "four");
    const r = await setup([local("three", true)]).get();
    expect(r.done).toEqual([]);
    expect(r.outcomes[0]!.reason).toContain("saved here meanwhile");
    expect(h.ro).not.toHaveBeenCalled();
  });
  it("checked out while it was on its way: left alone, and never set read only", async () => {
    const s = setup([local("three", true)]);
    h.download.mockImplementation(async (_s: string, _d: string, _sig: unknown, still: () => Promise<boolean>) => {
      act(() => s.rerender({ ...s.ctx, asked: new Set(["f"]) }));
      return still();
    });
    const r = (await s.result.current.run("getLatest", ["f"]))!;
    expect(r.outcomes[0]!.reason).toContain("Checked out meanwhile");
    expect(h.ro).not.toHaveBeenCalled();
  });
  it("taken right after the bytes landed: still writable", async () => {
    const s = setup([local("three", true)]);
    h.download.mockImplementation(async () => {
      act(() => s.rerender({ ...s.ctx, locks: [lock("me")] }));
      return true;
    });
    expect((await s.result.current.run("getLatest", ["f"]))!.done).toEqual(["f"]);
    expect(h.ro).not.toHaveBeenCalled();
  });
  it("a folder that was not read", async () => {
    await setup(null).get();
    expect(h.download).not.toHaveBeenCalled();
  });
});

describe("an open document is not written under", () => {
  it("by a Get, or by a check out of several", async () => {
    const s = setup([local("three", true)], [], { openInSw: new Set(["f.SLDPRT"]) });
    expect((await s.get()).outcomes[0]!.reason).toContain("open here");
    let r: { outcomes: { reason: string }[] } | null = null;
    await act(async () => { r = await s.result.current.run("checkout", ["f"]); });
    expect(r!.outcomes[0]!.reason).toContain("open here");
    expect(h.acquire).not.toHaveBeenCalled();
    expect(h.download).not.toHaveBeenCalled();
  });
});

describe("a row that was promised to be given back", () => {
  it("is left alone when its bytes are not the vault's anymore", async () => {
    h.entries["f.sldprt"] = { sha256: "four" };
    const edited = setup([local("mine", false)], [lock("me")]);
    let r: { outcomes: { reason: string }[]; done?: string[] } | null = null;
    await act(async () => { r = await edited.result.current.run("checkin", ["f"], { includeUnchangedMine: true, expectUnchanged: new Set(["f"]) }); });
    expect(r!.outcomes[0]!.reason).toContain("a moment ago");
    // Equal in the scan, different by the time it is read.
    const fs = await import("@tauri-apps/plugin-fs");
    vi.mocked(fs.readFile).mockResolvedValue(new Uint8Array([1, 2, 3]));
    const same = setup([local("four", false)], [lock("me")]);
    await act(async () => { r = await same.result.current.run("checkin", ["f"], { includeUnchangedMine: true, expectUnchanged: new Set(["f"]) }); });
    expect(r!.done).toEqual([]);
    expect(r!.outcomes[0]!.reason).toContain("a moment ago");
  });
});

describe("check out asks the disk too", () => {
  it("a copy just downloaded and not scanned yet is checked out, not called unreadable", async () => {
    h.onDisk.mockResolvedValue(true);
    const s = setup([]);
    await act(async () => { await s.result.current.run("checkout", ["f"]); });
    expect(h.acquire).toHaveBeenCalled();
  });
  it("no lock is taken for a copy that cannot be read", async () => {
    h.onDisk.mockResolvedValue(true);
    h.bytesAre.mockResolvedValue(false);
    const s = setup([]);
    await act(async () => { await s.result.current.run("checkout", ["f"]); });
    expect(h.acquire).not.toHaveBeenCalled();
  });
});

describe("a stopped delete", () => {
  it("names what the server already took", async () => {
    const s = setup([]);
    h.remove.mockImplementation(async () => { s.result.current.stop(); return true; });
    let r: { done?: string[]; stopped: boolean } | null = null;
    await act(async () => { r = await s.result.current.run("delete", ["f"]); });
    expect(r).toMatchObject({ stopped: true, done: ["f"] });
  });
});
