import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ download: vi.fn(), acquire: vi.fn(), release: vi.fn(), checkIn: vi.fn(), removed: vi.fn(), entries: {} as Record<string, { sha256: string }> }));
vi.mock("../../../modules/vault/data/useDownloadVersion", () => ({ useDownloadVersion: () => ({ run: h.download }), CHANGED_ON_DISK: "x" }));
vi.mock("../../../modules/vault/data/useAcquireLock", () => ({ useAcquireLock: () => ({ run: h.acquire }) }));
vi.mock("../../../modules/vault/data/useReleaseLock", () => ({ useReleaseLock: () => ({ run: h.release }) }));
vi.mock("../../../modules/vault/data/useDeleteFile", () => ({ useDeleteFile: () => ({ run: vi.fn() }) }));
vi.mock("../../../modules/vault/data/useCheckIn", () => ({ useCheckIn: () => ({ run: h.checkIn }) }));
vi.mock("../../../modules/vault/data/useRecordRefs", () => ({ useRecordRefs: () => ({ run: vi.fn() }) }));
vi.mock("../../../modules/vault/data/useRecordProperties", () => ({ useRecordProperties: () => ({ run: vi.fn() }) }));
vi.mock("../../../modules/vault/data/fs-readonly", () => ({ setReadonly: vi.fn(), flipSwReadonly: vi.fn() }));
vi.mock("../../../modules/vault/data/sync-ledger", () => ({ loadLedger: async () => ({ entries: { ...h.entries } }), ledgerRecord: vi.fn(async () => {}), ledgerRemove: h.removed }));
vi.mock("@tauri-apps/plugin-fs", () => ({ readFile: vi.fn(async () => new Uint8Array([1, 2])), stat: vi.fn(async () => ({ size: 1, mtime: new Date(0) })) }));
vi.mock("@helios/auth", () => ({ useSupabaseClient: () => ({}), useUser: () => null }));

import { useVaultBatchOps, type BatchCtx } from "../../../modules/vault/data/useVaultBatchOps";
import type { Lock, VaultFile, Version } from "../../../modules/vault/data/types";
import type { LocalFile } from "../../../modules/vault/data/useLocalFolderScan";
import { computeStates, versionPairs, type StateInput } from "../state";
import { planCheckIn, planGet } from "../plan";
import { addable } from "../rows";
import { addStopped, syncLine } from "../services/SyncPanel";
import { checkInWhy, checkOutWhy } from "../guards";
import { factLine } from "../words";

const latest = { id: "v5", file_id: "f", version_num: 5, sha256: "five", size_bytes: 10, author_id: "a", comment: null, parent_version_id: null, revision: null, created_at: "2026-11-01T00:00:00Z" } as Version;
const file: VaultFile = { id: "f", vault_id: "v", folder_id: null, name: "f.SLDPRT", latest_version_id: "v5", created_at: "x", published_at: "x", latest };
const local = (sha: string, readonly = false): LocalFile => ({ basename: "f.SLDPRT", relativePath: "f.SLDPRT", absolutePath: "/v/f.SLDPRT", sha256: sha, sizeBytes: 1, readonly });
const mine: Lock = { id: "l", file_id: "f", user_id: "me", acquired_at: "2026-11-20T00:00:00Z", released_at: null, force_released_by: null };
const st = (l: LocalFile, o: Partial<StateInput> = {}) => computeStates({ files: [file], folders: [], localFiles: [l], vaultPath: "/v", rootMissing: false, openInSw: new Set(), lockByFile: new Map(), me: "me", ledger: {}, versionNums: new Map(), versionsAnswered: new Set(), cadRunning: false, kept: new Set(), ...o }).get("f")!;
const held = { lockByFile: new Map([["f", mine]]) };
const v3 = { versionNums: new Map([["f:three", 3]]), versionsAnswered: new Set(["f:three"]) };
const known = (n: Record<string, number>) => (_: string, sha: string) => n[sha] ?? null;
const setup = (l: LocalFile[] | null, locks: Lock[], over: Partial<BatchCtx> = {}) => renderHook(() => useVaultBatchOps({ files: [file], localFiles: l, versionsByFileId: new Map([["f", [latest]]]), vaultRoot: "/v", folders: [], vaultId: "v", locks, currentUserId: "me", disk: { onDisk: async () => false, bytesAre: async () => true, holdStill: async () => async () => true }, ...over }));
const run = async (s: ReturnType<typeof setup>, op: "checkin" | "getLatest" | "checkout", o = {}) => { let r: Awaited<ReturnType<typeof s.result.current.run>> = null; await act(async () => { r = await s.result.current.run(op, ["f"], o); }); return r!; };

beforeEach(() => { for (const f of [h.download, h.acquire, h.release, h.checkIn, h.removed]) f.mockReset(); h.download.mockResolvedValue(true); h.acquire.mockResolvedValue({ id: "l" }); h.checkIn.mockResolvedValue({ id: "v6", sha256: "x" }); for (const k of Object.keys(h.entries)) delete h.entries[k]; });

describe("M2: bytes of an older version with no ledger entry", () => {
  it("are an older version, not an edit", () => {
    for (const o of [{}, held]) {
      const s = st(local("three"), { ...v3, ...o });
      expect([s.here, s.localNum]).toEqual(["behind", 3]);
      expect(planCheckIn([{ file, st: s }], () => "x").will).toEqual([]);
      expect(planGet([{ file, st: s }]).will).toHaveLength(1);
    }
  });
  it("with an entry they are what the entry says they are", () => {
    expect(st(local("three"), { ...v3, ...held, ledger: { "f.sldprt": { sha256: "five" } } }).here).toBe("edited");
  });
  it("a batch does not send them, and does fetch over them", async () => {
    const s = setup([local("three")], [mine], { known: known({ three: 3 }) });
    expect((await run(s, "checkin")).done).toEqual([]);
    expect(h.checkIn).not.toHaveBeenCalled();
    expect((await run(s, "getLatest")).done).toEqual(["f"]);
  });
});

describe("bytes of an older version, and an entry that names another", () => {
  beforeEach(() => { h.entries["f.sldprt"] = { sha256: "two" }; });
  const k = { known: known({ three: 3, two: 2 }) };
  it("nobody has it: fetched over, checked out, and not sent as an edit", async () => {
    expect((await run(setup([local("three")], [], k), "getLatest")).done).toEqual(["f"]);
    expect((await run(setup([local("three")], [], k), "checkout")).done).toEqual(["f"]);
    expect((await run(setup([local("three")], [], k), "checkin")).done).toEqual([]);
    expect(h.checkIn).not.toHaveBeenCalled();
  });
  it("mine, or nobody has said who has it: as before, they may be work", async () => {
    expect((await run(setup([local("three")], [mine], k), "getLatest")).done).toEqual([]);
    expect((await run(setup([local("three")], [], { ...k, locksKnown: false }), "getLatest")).done).toEqual([]);
    expect(h.download).not.toHaveBeenCalled();
  });
  it("saved since the scan is kept", async () => {
    const disk = { onDisk: async () => false, bytesAre: async () => false, holdStill: async () => async () => true };
    expect((await run(setup([local("three")], [], { ...k, disk }), "getLatest")).done).toEqual([]);
  });
});

describe("an edit whose base nobody knows", () => {
  it("is named, and is not one of many", () => {
    const s = st(local("work"), { ...held, versionsAnswered: new Set(["f:work"]) });
    expect([s.here, s.noBase]).toEqual(["edited", true]);
    const p = planCheckIn([{ file, st: s }], () => "x");
    expect(p.will).toEqual([]);
    expect(p.stays[0]!.why).toMatch(/which version/);
    expect(st(local("work"), { ...held, ledger: { "f.sldprt": { sha256: "five" } } }).noBase).toBeFalsy();
  });
  it("a batch leaves it, a base lets it go", async () => {
    const s = setup([local("work")], [mine], { known: known({}) });
    const r = await run(s, "checkin", { needBase: true });
    expect(h.checkIn).not.toHaveBeenCalled();
    expect(r.outcomes[0]!.reason).toMatch(/which version/);
    h.entries["f.sldprt"] = { sha256: "five" };
    expect((await run(s, "checkin", { needBase: true })).done).toEqual(["f"]);
  });
});

describe("read only bytes that are no version Helios knows", () => {
  it("are not fetched over while nobody answered what they are", () => {
    const s = st(local("strange", true));
    expect([s.here, s.unproven]).toEqual(["behind", true]);
    expect(planGet([{ file, st: s }]).will).toEqual([]);
    expect(st(local("three", true), v3).unproven).toBeFalsy();
    expect(st(local("three", true), { ledger: { "f.sldprt": { sha256: "three" } } }).unproven).toBe(true);
  });
  it("nor by a batch Get or check out", async () => {
    const s = setup([local("strange", true)], [], { known: known({}) });
    expect((await run(s, "getLatest")).done).toEqual([]);
    expect((await run(s, "checkout")).done).toEqual([]);
    expect(h.download).not.toHaveBeenCalled();
    expect(h.acquire).not.toHaveBeenCalled();
    const ok = setup([local("three", true)], [], { known: known({ three: 3 }) });
    expect((await run(ok, "getLatest")).done).toEqual(["f"]);
  });
});

describe("a ledger entry that names bytes which are no version (older builds wrote it)", () => {
  const bad = { ledger: { "f.sldprt": { sha256: "newwork" } } };
  it("is no proof: the copy is an edit, and while nobody answered it is kept", () => {
    for (const o of [{}, held]) {
      const s = st(local("newwork"), { ...bad, ...o, versionsAnswered: new Set(["f:newwork"]) });
      expect([s.here, s.noBase]).toEqual(["edited", true]);
      expect(planGet([{ file, st: s }]).will).toEqual([]);
      const w = st(local("newwork"), { ...bad, ...o });
      expect([w.here, w.unproven]).toEqual(["behind", true]);
      expect(planGet([{ file, st: w }]).will).toEqual([]);
    }
  });
  it("a batch Get keeps it", async () => {
    h.entries["f.sldprt"] = { sha256: "newwork" };
    for (const locks of [[], [mine]]) for (const ro of [true, false]) expect((await run(setup([local("newwork", ro)], locks, { known: known({}) }), "getLatest")).done).toEqual([]);
    expect(h.download).not.toHaveBeenCalled();
  });
});

describe("N4: classic, a disk guard without known: a writable copy that differs is kept, as v6.7.2 does", () => {
  for (const [name, entry] of [["no ledger entry", null], ["a right one", "three"], ["a wrong one", "newwork"]] as const) it(name, async () => {
    if (entry) h.entries["f.sldprt"] = { sha256: entry };
    const r = await run(setup([local(entry ?? "work")], []), "getLatest");
    expect(r.done).toEqual([]);
    expect(h.download).not.toHaveBeenCalled();
    expect(r.outcomes[0]!.reason).toBe("Kept your local changes");
  });
});

describe("N2: bytes the server has not been able to name", () => {
  const v = { offlineSince: null, rootMissing: false, locks: [], mode: "auto", lookups: { failed: 0, waiting: 0 }, loadedAt: null } as never as Parameters<typeof syncLine>[0];
  const ran = { busy: false, totalTasks: 0, completedTasks: 0, lastRunAt: new Date().toISOString() };
  it("are counted, and the vault is not called up to date", () => {
    expect(syncLine(v, ran)).toMatch(/^Up to date/);
    expect(syncLine({ ...v, lookups: { failed: 2, waiting: 5 } }, ran)).toBe("2 files could not be looked up");
    expect(syncLine({ ...v, lookups: { failed: 0, waiting: 5 } }, ran)).toBe("Looking up 5 files");
  });
  it("have words of their own, never edited and never older", () => {
    const s = st(local("strange", true));
    expect(factLine(file, s, () => "x")).toBe("Not known yet which version is here. The vault has v5.");
    const sv = { perms: { ready: true, canEdit: true }, offlineSince: null, locksError: null, filesError: null, foldersError: null, lockByFile: new Map(), vaultPath: "/v", rootMissing: false, localFiles: [], asked: new Set() } as never;
    expect(checkOutWhy(sv, file, s, true)).toMatch(/which version/);
    expect(checkInWhy(sv, st(local("strange", true), held))).toMatch(/which version/);
  });
  it("minor 4: says why nothing is added by itself", () => {
    const a = { mode: "auto", perms: { canEdit: true }, unmatched: [local("x")], deletedFiles: null, deletedFolders: [], deletedError: "boom" } as never as Parameters<typeof addStopped>[0];
    expect(addStopped(a)).toMatch(/One new file is not added yet: what is in Deleted could not be read/);
    expect(addStopped({ ...a, deletedFiles: [] })).toBeNull();
    expect(addStopped({ ...a, unmatched: [] })).toBeNull();
  });
});

it("N3: every pair is asked, 600 edits or not", () => {
  const files = Array.from({ length: 1600 }, (_, i) => ({ ...file, id: `f${i}`, name: `p${i}` }));
  const locals = files.map((f) => ({ ...local(`s${f.id}`), basename: f.name, relativePath: f.name }));
  expect(versionPairs(files, [], locals, {})).toHaveLength(1600);
});

it("minor 6: a check out before the folder was read keeps the ledger entry", async () => {
  expect((await run(setup(null, []), "checkout")).done).toEqual([]);
  expect(h.removed).not.toHaveBeenCalled();
  expect(h.acquire).not.toHaveBeenCalled();
});

describe("B2: what Add N adds", () => {
  const l = (p: string, size = 1): LocalFile => ({ basename: p.split("/").pop()!, relativePath: p, absolutePath: `/v/${p}`, sha256: p, sizeBytes: size });
  const folders = [{ id: "a", vault_id: "v", parent_id: null, name: "A" }, { id: "ab", vault_id: "v", parent_id: "a", name: "B" }, { id: "x", vault_id: "v", parent_id: null, name: "A2" }] as never;
  const gone = [{ ...file, id: "g", folder_id: "a", name: "Gone.SLDPRT", deleted_at: "2026-11-01" }] as VaultFile[];
  const un = [l("A/one.SLDPRT"), l("A/B/two.SLDPRT"), l("A2/other.SLDPRT"), l("root.SLDPRT"), l("A/gone.sldprt"), l("A/big.bin", 9e9)];
  const names = (id: string | null, deleted: VaultFile[] | null = gone) => addable(un, id, folders, deleted, []).map((x) => x.basename);
  it("is the pane's folder and below, without what is in Deleted, and nothing while that is unknown", () => {
    expect(names("a")).toEqual(["one.SLDPRT", "two.SLDPRT"]);
    expect(names("ab")).toEqual(["two.SLDPRT"]);
    expect(names(null)).toEqual(["one.SLDPRT", "two.SLDPRT", "other.SLDPRT", "root.SLDPRT"]);
    expect(names("a", null)).toEqual([]);
    expect(names("unknown")).toEqual([]);
  });
});
