import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  only: vi.fn(), removeFolder: vi.fn(),
  checkOut: vi.fn(), send: vi.fn(), undo: vi.fn(), toVault: vi.fn(), toPath: vi.fn(), acquire: vi.fn(), release: vi.fn(), restore: vi.fn(), batch: vi.fn(), remove: vi.fn(), read: vi.fn(), bytesAre: vi.fn(), holdStill: vi.fn(), hold: vi.fn(), stop: vi.fn(), restoreFile: vi.fn(), sendSame: vi.fn(), sha: vi.fn(),
  led: {} as Record<string, { sha256: string }>, move: vi.fn(), left: { current: null as string | null }, moveErr: { current: null as Error | null }, rev: vi.fn(), add: vi.fn(),
  acquireErr: { current: null as Error | null }, restoreErr: { current: null as Error | null }, save: vi.fn(),
}));
vi.mock("@helios/auth", () => ({ useSupabaseClient: () => ({}), useUser: () => ({ id: "me" }) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: h.save }));
vi.mock("@tauri-apps/plugin-fs", () => ({ readFile: vi.fn(async () => new Uint8Array([1])), writeFile: vi.fn(async () => {}) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => false) }));
vi.mock("../../../modules/vault/data/useCheckOutFile", () => ({ useCheckOutFile: () => ({ run: h.checkOut }) }));
vi.mock("../../../modules/vault/data/useCheckInFile", () => ({ useCheckInFile: () => ({ send: h.send, sendSame: h.sendSame }), checkInCandidate: () => "/v/f.SLDPRT", readForCheckIn: h.read }));
vi.mock("../../../modules/vault/data/useUndoCheckOut", () => ({ useUndoCheckOut: () => ({ run: h.undo }) }));
vi.mock("../../../modules/vault/data/useGetFile", () => ({ useGetFile: () => ({ toVault: h.toVault, toPath: h.toPath }) }));
vi.mock("../../../modules/vault/data/useAcquireLock", () => ({ useAcquireLock: () => ({ run: h.acquire, errorRef: h.acquireErr }) }));
vi.mock("../../../modules/vault/data/useReleaseLock", () => ({ useReleaseLock: () => ({ run: h.release, errorRef: { current: null } }) }));
vi.mock("../../../modules/vault/data/useRestoreVersion", () => ({ useRestoreVersion: () => ({ run: h.restore, errorRef: h.restoreErr }) }));
vi.mock("../../../modules/vault/data/useVaultBatchOps", () => ({ OPEN_HERE: "It is open here and may hold changes that are not saved.", SAVED_A_MOMENT_AGO: "It was saved here a moment ago.", TRANSFER_CONCURRENCY: 6, useVaultBatchOps: () => ({ run: h.batch, stop: h.stop, progress: null, stopping: false }) }));
vi.mock("../../../modules/vault/data/fs-readonly", () => ({ setReadonly: vi.fn(), flipSwReadonly: vi.fn(), NOT_PROTECTED: (n: string) => `${n} is not read-only` }));
vi.mock("../../../modules/vault/data/disk-guard", () => ({ onDisk: vi.fn(async () => false), bytesAre: h.bytesAre, holdStill: h.holdStill, sha256Of: h.sha }));
vi.mock("../../../modules/vault/data/sync-ledger", () => ({ loadLedger: async () => ({ entries: { ...h.led } }), ledgerRecord: vi.fn(async () => {}), ledgerRemove: vi.fn(async () => {}), ledgerShaFor: vi.fn() }));
vi.mock("../../../modules/vault/data/useSetRevision", () => ({ useSetRevision: () => ({ run: h.rev, errorRef: { current: null } }) }));
vi.mock("../../../modules/vault/data/useForceUnlock", () => ({ useForceUnlock: () => ({ run: vi.fn(), errorRef: { current: null } }) }));
vi.mock("../../../modules/vault/data/useDeleteFile", () => ({ useDeleteFile: () => ({ run: h.remove, errorRef: { current: null } }) }));
vi.mock("../../../modules/vault/data/useDeleteFolder", () => ({ useDeleteFolder: () => ({ run: vi.fn(), runReviewed: h.removeFolder, errorRef: { current: null } }) }));
vi.mock("../../../modules/vault/data/useRestoreFile", () => ({ useRestoreFile: () => ({ run: h.restoreFile, errorRef: { current: null } }) }));
vi.mock("../../../modules/vault/data/useRestoreFolder", () => ({ useRestoreFolder: () => ({ run: vi.fn(), runOnly: h.only, errorRef: { current: { message: "Only an admin can." } } }) }));
vi.mock("../../../modules/vault/data/useMoveFile", () => ({ useMoveFile: () => ({ run: h.move, errorRef: h.moveErr, leftRef: h.left }) }));
vi.mock("../../../modules/vault/data/useCreateFolder", () => ({ useCreateFolder: () => ({ run: vi.fn(), errorRef: { current: null } }) }));
vi.mock("../../../modules/vault/data/useCreateVault", () => ({ useCreateVault: () => ({ run: vi.fn(), errorRef: { current: null } }) }));
vi.mock("../../../modules/vault/data/useSetSpotlight", () => ({ useSetSpotlight: () => ({ run: vi.fn(), errorRef: { current: null } }) }));
vi.mock("../../../modules/vault/data/useAddLocalFile", () => ({ useAddLocalFile: () => ({ run: h.add }) }));

import { askedStore, useVerbs, type Verbs } from "../services/verbs";
import { backText } from "../menus";
import { movedNote } from "../Lines";
import { anyBusy, jobs, jobsStore } from "../services/jobs";
import { vaultStore, type VaultServices } from "../services/store";
import type { FileState } from "../state";
import type { Lock, VaultFile } from "../../../modules/vault/data/types";

const file: VaultFile = { id: "f", vault_id: "v", folder_id: null, name: "f.SLDPRT", latest_version_id: "v6", created_at: "x", published_at: "x", latest: { id: "v6", file_id: "f", version_num: 6, sha256: "six", size_bytes: 10, author_id: "d", comment: null, parent_version_id: null, revision: null, created_at: "2026-01-01" } };
const lockOf = (u: string): Lock => ({ id: "l", file_id: "f", user_id: u, acquired_at: "2026-11-29T21:10:00Z", released_at: null, force_released_by: null });
const local = { basename: "f.SLDPRT", relativePath: "f.SLDPRT", absolutePath: "/v/f.SLDPRT", sha256: "six", sizeBytes: 10, readonly: true };

function put(st: Partial<FileState>, locks: Lock[] | null = [], over: Partial<VaultServices> = {}) {
  const state: FileState = { here: "current", who: "nobody", lock: null, draft: false, saved: "saved", local, localNum: 6, baseNum: null, ...st };
  vaultStore.set({
    me: "me", vaultId: "v", vaultPath: "/v", rootMissing: false, localFiles: [local], folders: [], fileById: new Map([["f", file]]), states: new Map([["f", state]]),
    locks, lockByFile: locks === null ? null : new Map(locks.map((l) => [l.file_id, l])), rescan: () => {}, refresh: () => {}, freshScan: async () => true, nameOf: () => "Lena Fischer", ...over,
  } as unknown as VaultServices);
}
let verbs: Verbs;
const kept: string[] = [];
beforeEach(() => {
  for (const k of ["checkOut", "send", "undo", "toVault", "toPath", "acquire", "release", "restore", "batch", "remove", "read", "save", "bytesAre", "holdStill", "hold", "stop", "restoreFile", "sendSame", "sha"] as const) h[k].mockReset();
  for (const k of ["move", "rev", "add"] as const) h[k].mockReset();
  h.left.current = null;
  h.led["f.sldprt"] = { sha256: "six" };
  h.bytesAre.mockResolvedValue(true);
  h.sha.mockResolvedValue("not asked");
  h.hold.mockResolvedValue(true);
  h.holdStill.mockImplementation(async () => h.hold);
  h.acquireErr.current = null;
  h.restoreErr.current = null;
  h.read.mockResolvedValue({ bytes: new ArrayBuffer(10), path: "/v/f.SLDPRT", mtime: 1, fromWorkingCopy: true });
  kept.length = 0;
  jobs.reset();
  askedStore.set(new Map());
  put({});
  verbs = renderHook(() => useVerbs({ ctx: {} as never, refetchLocks: () => {}, refreshIds: () => {}, refetchFolders: () => {}, refetchAfterAdd: () => {}, refetchDeleted: () => {}, onKept: (id) => kept.push(id) })).result.current;
});

describe("check out", () => {
  it("says Asking until the list itself shows the lock, and sync keeps its hands off meanwhile", async () => {
    h.checkOut.mockResolvedValue({ ok: true, downloaded: false, lock: lockOf("me") });
    const p = verbs.checkOut("f");
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(jobsStore.get().files.get("f")?.phase).toBe("asking");
    expect(askedStore.get().has("f")).toBe(true);
    expect(vaultStore.get()!.states.get("f")!.who).toBe("nobody"); // nothing optimistic
    put({ who: "me" }, [lockOf("me")]);
    expect((await p).ok).toBe(true);
    expect(jobsStore.get().files.has("f")).toBe(false);
    expect(askedStore.get().size).toBe(0);
  });
  it("a race is a fact on the object, and clears Asking", async () => {
    h.checkOut.mockResolvedValue({ ok: false, stage: "lock", error: "This file is already checked out." });
    const r = await verbs.checkOut("f");
    expect(r).toMatchObject({ ok: false, race: true });
    expect(jobsStore.get().files.get("f")).toMatchObject({ phase: "failed", text: "This file is already checked out." });
    expect(askedStore.get().size).toBe(0);
    expect(anyBusy()).toBe(false);
  });
  it("does not ask at all while nobody has said who holds it, or the disk is unread", async () => {
    put({ who: "asking" }, null);
    expect((await verbs.checkOut("f")).ok).toBe(false);
    put({}, [], { localFiles: null });
    expect((await verbs.checkOut("f")).ok).toBe(false);
    expect(h.checkOut).not.toHaveBeenCalled();
  });
  it("remembers what was kept this session", async () => {
    h.checkOut.mockResolvedValue({ ok: true, downloaded: false, lock: lockOf("me") });
    put({}, [lockOf("me")]);
    await verbs.checkOut("f", "keep");
    expect(kept).toEqual(["f"]);
  });
});

describe("check out over an older copy", () => {
  const older = { ...local, sha256: "five", readonly: false };
  const behind = (over: Partial<VaultServices> = {}, st: Partial<FileState> = {}) => put({ here: "behind", local: older, localNum: 5, ...st }, [], over);
  it("looks at the disk first, and the hold is taken before the lock is asked for", async () => {
    const order: string[] = [];
    behind({ freshScan: async () => { order.push("scan"); return true; } });
    h.holdStill.mockImplementation(async () => { order.push("hold"); return h.hold; });
    h.checkOut.mockImplementation(async (t: { stillOk?: unknown }) => { order.push("lock"); expect(t.stillOk).toBe(h.hold); behind({ lockByFile: new Map([["f", lockOf("me")]]) } as never); return { ok: true, downloaded: true, lock: lockOf("me") }; });
    expect((await verbs.checkOut("f")).ok).toBe(true);
    expect(order).toEqual(["scan", "hold", "lock"]);
  });
  it("a save that landed since the last scan is kept, and nothing is locked", async () => {
    behind({ freshScan: async () => { put({ here: "edited", local: { ...older, sha256: "mine" } }); return true; } });
    expect(await verbs.checkOut("f")).toMatchObject({ ok: false, needs: "changed" });
    expect(h.checkOut).not.toHaveBeenCalled();
    expect(anyBusy()).toBe(false);
  });
  it("also one over a read only copy, which still reads as an older version", async () => {
    behind({ freshScan: async () => { put({ here: "behind", local: { ...older, readonly: true, sha256: "unknown" } }); return true; } });
    expect(await verbs.checkOut("f")).toMatchObject({ ok: false, needs: "changed" });
    behind({ freshScan: async () => { put({ here: "behind", local: { ...older, readonly: true, sha256: "unknown" } }); return true; } });
    expect((await verbs.checkOutMany(["f"]))!.outcomes[0]!.reason).toContain("a moment ago");
    expect(h.checkOut).not.toHaveBeenCalled();
    expect(h.batch).not.toHaveBeenCalled();
  });
  it("so is one the scan did not see", async () => {
    behind();
    h.bytesAre.mockResolvedValue(false);
    expect(await verbs.checkOut("f")).toMatchObject({ ok: false, needs: "changed" });
    expect(h.checkOut).not.toHaveBeenCalled();
  });
  it("and one that lands while the bytes are on their way", async () => {
    behind();
    h.checkOut.mockImplementation(async () => { h.hold.mockResolvedValue(false); return { ok: false, stage: "download", error: "x", rolledBack: true }; });
    expect(await verbs.checkOut("f")).toMatchObject({ ok: false, needs: "changed", text: expect.stringContaining("saved here a moment ago") });
  });
  it("never under a document that is open with unsaved changes; keeping is possible", async () => {
    behind({}, { saved: "unsaved" });
    expect(await verbs.checkOut("f")).toMatchObject({ ok: false, needs: "unsaved" });
    expect(h.checkOut).not.toHaveBeenCalled();
    h.checkOut.mockResolvedValue({ ok: true, downloaded: false, lock: lockOf("me") });
    behind({ lockByFile: new Map([["f", lockOf("me")]]) } as never, { saved: "unsaved" });
    expect((await verbs.checkOut("f", "keep")).ok).toBe(true);
  });
  it("a folder that could not be read is not written over", async () => {
    behind({ freshScan: async () => false });
    expect(await verbs.checkOut("f")).toMatchObject({ ok: false, needs: "unsaved" });
    expect(h.checkOut).not.toHaveBeenCalled();
  });
  it("busy from the press on, and nothing is done in another vault", async () => {
    let scan!: (v: boolean) => void;
    behind({ freshScan: () => new Promise((r) => { scan = r; }) });
    const p = verbs.checkOut("f");
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    expect(anyBusy()).toBe(true);
    behind({ vaultId: "other" });
    scan(true);
    expect((await p).text).toContain("vault was changed");
    expect(h.checkOut).not.toHaveBeenCalled();
    expect(anyBusy()).toBe(false);
  });
});

describe("check in", () => {
  const mine = () => put({ who: "me", here: "edited" }, [lockOf("me")]);
  it("refuses while it may be unsaved, unless that was ticked", async () => {
    put({ who: "me", here: "edited", saved: "unknown" }, [lockOf("me")]);
    expect(await verbs.checkIn("f", null)).toMatchObject({ ok: false, needs: "unsaved" });
    expect(h.read).not.toHaveBeenCalled();
    h.send.mockResolvedValue({ kind: "failed", message: "x" });
    await verbs.checkIn("f", null, { asSaved: true });
    expect(h.send).toHaveBeenCalled();
  });
  it("a scan that did not land is unknown too", async () => {
    put({ who: "me", here: "edited" }, [lockOf("me")], { freshScan: async () => false });
    expect(await verbs.checkIn("f", null)).toMatchObject({ needs: "unsaved" });
  });
  it("unchanged bytes are given back and no version is named", async () => {
    mine();
    h.send.mockImplementation(async () => { put({}, []); return { kind: "done", version: { id: "v6", version_num: 6, sha256: "six" }, savedAgain: false, unchanged: true }; });
    const r = await verbs.checkIn("f", "n");
    expect(r).toMatchObject({ ok: true, text: "Nothing changed. Given back." });
    expect(r.version).toBeUndefined();
  });
  it("saved again meanwhile is said, and cannot be taken back", async () => {
    mine();
    h.send.mockImplementation(async () => { put({}, []); return { kind: "done", version: { id: "v7", version_num: 7, sha256: "s" }, savedAgain: true, unchanged: false }; });
    const r = await verbs.checkIn("f", "n");
    expect(r.text).toContain("saved again");
    expect(r.version).toBeUndefined();
  });
  it("a stale base writes nothing and asks", async () => {
    mine();
    h.send.mockResolvedValue({ kind: "stale", message: "A newer version (v7) was checked in after your copy was made." });
    expect(await verbs.checkIn("f", "n")).toMatchObject({ ok: false, needs: "stale" });
    expect(jobsStore.get().files.has("f")).toBe(false);
  });
  it("an unreadable file says so and sends nothing", async () => {
    mine();
    h.read.mockRejectedValue(new Error("locked"));
    expect((await verbs.checkIn("f", null)).text).toContain("another program");
    expect(h.send).not.toHaveBeenCalled();
  });
  it("answering the newer version question does not answer what is saved", async () => {
    put({ who: "me", here: "twoVersions", saved: "unknown" }, [lockOf("me")]);
    expect(await verbs.checkIn("f", "n", { force: true })).toMatchObject({ ok: false, needs: "unsaved" });
    expect(h.send).not.toHaveBeenCalled();
    h.send.mockResolvedValue({ kind: "failed", message: "x" });
    await verbs.checkIn("f", "n", { force: true, asSaved: true });
    expect(h.send.mock.calls[0]![3]).toBe(true);
  });
  it("a line that promised no new version never makes one", async () => {
    put({ who: "me", here: "edited" }, [lockOf("me")]);
    expect(await verbs.checkIn("f", null, { expectUnchanged: true })).toMatchObject({ needs: "changed" });
    // Not in the scan yet, but in the bytes that were read.
    put({ who: "me", here: "current" }, [lockOf("me")]);
    expect(await verbs.checkIn("f", null, { expectUnchanged: true })).toMatchObject({ needs: "changed" });
    expect(h.send).not.toHaveBeenCalled();
  });
  it("says the outcome in words, keeps the machine's text apart, and never claims it did not go when nothing answered", async () => {
    mine();
    h.send.mockResolvedValue({ kind: "failed", message: "canceling statement due to statement timeout" });
    expect(await verbs.checkIn("f", "n")).toMatchObject({ text: "Not checked in. The server took too long. The lock is still yours and your note is kept.", raw: "canceling statement due to statement timeout" });
    h.send.mockResolvedValue({ kind: "failed", message: "TypeError: Failed to fetch" });
    expect((await verbs.checkIn("f", "n")).text).toContain("may or may not have gone");
  });
  it("many: what is open by now is left out, with its reason", async () => {
    put({ who: "me", here: "edited", saved: "unsaved" }, [lockOf("me")]);
    const r = await verbs.checkInMany(["f"], null);
    expect(h.batch).not.toHaveBeenCalled();
    expect(r!.outcomes[0]!.reason).toContain("may not be saved");
  });
});

describe("check in many", () => {
  it("what was promised to be given back is never sent as a version", async () => {
    put({ who: "me" }, [lockOf("me")], { freshScan: async () => { put({ who: "me", here: "edited" }, [lockOf("me")]); return true; } });
    const r = await verbs.checkInMany(["f"], null, { unchanged: new Set(["f"]) });
    expect(h.batch).not.toHaveBeenCalled();
    expect(r!.outcomes[0]!.reason).toContain("a moment ago");
    put({ who: "me" }, [lockOf("me")]);
    h.batch.mockResolvedValue({ op: "checkin", total: 1, ok: 1, aborted: false, stopped: false, status: "", failedCount: 0, outcomes: [], done: ["f"] });
    await verbs.checkInMany(["f"], "n", { unchanged: new Set(["f"]) });
    expect(h.batch.mock.calls[0]![2].expectUnchanged.has("f")).toBe(true);
  });
  it("is judged when its turn comes, not when it was pressed", async () => {
    let done!: (v: unknown) => void;
    put({ who: "me", here: "edited" }, [lockOf("me")]);
    h.batch.mockReturnValueOnce(new Promise((r) => { done = r; }));
    const a = verbs.deleteFiles(["f"]);
    const b = verbs.checkInMany(["f"], null);
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    put({ who: "me", here: "edited", saved: "unsaved" }, [lockOf("me")]);
    done({ op: "delete", total: 1, ok: 0, aborted: false, stopped: false, status: "", failedCount: 0, outcomes: [], done: [] });
    await a;
    expect((await b)!.outcomes[0]!.reason).toContain("may not be saved");
    expect(h.batch).toHaveBeenCalledTimes(1);
  });
});

describe("giving back", () => {
  it("is refused for edits and for anything that may be unsaved", async () => {
    put({ who: "me", here: "edited" }, [lockOf("me")]);
    expect(await verbs.giveBack("f")).toMatchObject({ needs: "changed" });
    put({ who: "me", saved: "unknown" }, [lockOf("me")]);
    expect(await verbs.giveBack("f")).toMatchObject({ needs: "unsaved" });
    expect(h.undo).not.toHaveBeenCalled();
  });
  it("is refused when the drive went away between the button and here", async () => {
    put({ who: "me" }, [lockOf("me")], { rootMissing: true });
    expect(await verbs.giveBack("f")).toMatchObject({ ok: false, needs: "unsaved" });
    expect(h.undo).not.toHaveBeenCalled();
  });
  it("is refused when the bytes moved since the scan", async () => {
    put({ who: "me" }, [lockOf("me")]);
    h.bytesAre.mockResolvedValue(false);
    expect(await verbs.giveBack("f")).toMatchObject({ needs: "changed" });
    expect(h.undo).not.toHaveBeenCalled();
  });
  it("a save in that very moment stays writable: it is an edit now", async () => {
    const ro = await import("../../../modules/vault/data/fs-readonly");
    vi.mocked(ro.setReadonly).mockClear();
    put({ who: "me" }, [lockOf("me")]);
    h.undo.mockImplementation(async () => { put({}, []); return { kind: "done" }; });
    h.hold.mockResolvedValue(false);
    expect((await verbs.giveBack("f")).ok).toBe(true);
    expect(ro.setReadonly).not.toHaveBeenCalled();
  });
  it("without a copy here only the lock goes: nothing is downloaded", async () => {
    put({ who: "me", here: "notHere", local: null }, [lockOf("me")]);
    h.undo.mockImplementation(async () => { put({ here: "notHere", local: null }, []); return { kind: "done" }; });
    expect((await verbs.giveBack("f")).ok).toBe(true);
    expect(h.undo.mock.calls[0]![0].vaultRoot).toBe(null);
  });
});

describe("unchanged files are quick", () => {
  const V6 = { ...file.latest! };
  it("a check in of the newest bytes reads and sends nothing", async () => {
    put({ who: "me" }, [lockOf("me")]);
    h.sha.mockResolvedValue("six");
    h.sendSame.mockImplementation(async () => { put({}, []); return { kind: "done", version: V6, savedAgain: false, unchanged: true }; });
    expect((await verbs.checkIn("f", null, { expectUnchanged: true })).text).toBe("Nothing changed. Given back.");
    expect(h.read).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
  });
  it("is asked of the disk, not of the scan: other bytes go the long way", async () => {
    put({ who: "me" }, [lockOf("me")]);
    h.sha.mockResolvedValue("saved just now");
    expect(await verbs.checkIn("f", null, { expectUnchanged: true })).toMatchObject({ needs: "changed" });
    expect(h.sendSame).not.toHaveBeenCalled();
  });
  it("many are looked at once and given back side by side; an edited one and a refused one stay", async () => {
    const ids = ["a", "b", "c", "d", "edited", "held"];
    const st = (id: string): FileState => ({ here: id === "edited" ? "edited" : "current", who: "me", lock: null, draft: false, saved: "saved", local: { ...local, absolutePath: `/v/${id}` }, localNum: 6, baseNum: null });
    let scans = 0;
    const gone = new Set<string>();
    const show = () => put({}, [], {
      fileById: new Map(ids.map((id) => [id, { ...file, id, name: `${id}.SLDPRT` }])), states: new Map(ids.map((id) => [id, st(id)])),
      lockByFile: new Map(ids.filter((id) => !gone.has(id)).map((id) => [id, { ...lockOf("me"), file_id: id }])), freshScan: async () => { scans++; return true; },
    });
    show();
    let now = 0, most = 0;
    h.release.mockImplementation(async (id: string, bad: (e: Error) => void) => {
      most = Math.max(most, ++now);
      await new Promise((r) => setTimeout(r, 5));
      now--;
      if (id === "held") { bad(new Error("no active lock")); return false; }
      gone.add(id);
      show();
      return true;
    });
    const r = await verbs.giveBackMany(ids);
    expect(r.ok).toBe(4);
    expect(r.text).toBeTruthy();
    expect(scans).toBe(1);
    expect(most).toBeGreaterThan(3);
    expect(h.release.mock.calls.map((c) => c[0])).not.toContain("edited");
    expect(jobsStore.get().files.get("held")?.phase).toBe("failed");
    expect(jobsStore.get().files.has("a")).toBe(false);
  });
});

describe("what must not be taken for nothing", () => {
  it("several are not given back while the folder cannot be reached", async () => {
    put({ who: "me" }, [lockOf("me")], { rootMissing: true });
    const r = await verbs.giveBackMany(["f"]);
    expect(r).toMatchObject({ ok: 0 });
    expect(r.text).toContain("cannot be reached");
    expect(h.release).not.toHaveBeenCalled();
    expect(jobsStore.get().files.has("f")).toBe(false);
  });
  it("the first check-in of a new file says it is one, though its bytes are the newest version", async () => {
    put({ who: "me", draft: true }, [lockOf("me")], { fileById: new Map([["f", { ...file, published_at: null } as VaultFile]]) });
    h.sha.mockResolvedValue("six");
    h.sendSame.mockImplementation(async () => { put({}, []); return { kind: "done", version: file.latest!, savedAgain: false, unchanged: true }; });
    await verbs.checkIn("f", null);
    expect(h.sendSame.mock.calls[0]![0]).toMatchObject({ draft: true });
  });
});

describe("throwing away", () => {
  it("after the lock is gone a retry only restores", async () => {
    put({ who: "me", here: "edited" }, [lockOf("me")]);
    h.undo.mockResolvedValueOnce({ kind: "not-restored", error: "disk full" });
    expect(await verbs.throwAway("f")).toMatchObject({ ok: false, restoreOnly: true });
    h.undo.mockImplementationOnce(async () => { put({}, []); return { kind: "done" }; });
    await verbs.throwAway("f", { restoreOnly: true });
    expect(h.undo.mock.calls[1]![1]).toMatchObject({ released: true });
  });
});

describe("putting a version back", () => {
  it("gives the lock it took back when the server refuses", async () => {
    h.acquire.mockResolvedValue(lockOf("me"));
    h.restore.mockResolvedValue(null);
    h.restoreErr.current = new Error("editor role required to check in");
    expect(await verbs.putVersionBack("f", "v2", 2)).toMatchObject({ ok: false, text: "editor role required to check in" });
    expect(h.release).toHaveBeenCalledWith("f");
  });
  it("does not release a lock that was already mine", async () => {
    put({ who: "me" }, [lockOf("me")]);
    h.restore.mockResolvedValue(null);
    await verbs.putVersionBack("f", "v2", 2);
    expect(h.acquire).not.toHaveBeenCalled();
    expect(h.release).not.toHaveBeenCalled();
  });
  it("says when nothing was written", async () => {
    put({ who: "me" }, [lockOf("me")]);
    h.restore.mockImplementation(async () => { put({}, []); return { id: "v6", version_num: 6, sha256: "six" }; });
    h.toVault.mockResolvedValue({ kind: "done", dest: "/v/f.SLDPRT" });
    expect((await verbs.putVersionBack("f", "v6", 6)).text).toContain("Nothing was written");
  });
  it("never over what is open, or may be, or could not be looked at", async () => {
    for (const st of [{ saved: "unsaved" }, { saved: "unknown" }] as const) {
      put({ who: "me", ...st }, [lockOf("me")]);
      expect(await verbs.putVersionBack("f", "v2", 2)).toMatchObject({ ok: false, needs: "unsaved" });
    }
    put({}, [], { freshScan: async () => false });
    expect(await verbs.putVersionBack("f", "v2", 2)).toMatchObject({ ok: false, needs: "unsaved" });
    put({}, [], { rootMissing: true });
    expect((await verbs.putVersionBack("f", "v2", 2)).ok).toBe(false);
    expect(h.acquire).not.toHaveBeenCalled();
    expect(h.restore).not.toHaveBeenCalled();
  });
  it("a save between the line and Enter stops it before anything is written", async () => {
    put({ who: "me" }, [lockOf("me")]);
    h.bytesAre.mockResolvedValue(false);
    expect(await verbs.putVersionBack("f", "v2", 2)).toMatchObject({ ok: false, needs: "changed" });
    expect(h.restore).not.toHaveBeenCalled();
  });
  it("a save while the server works is left as it is, and said", async () => {
    put({ who: "me" }, [lockOf("me")]);
    h.restore.mockImplementation(async () => { put({}, []); return { id: "v7", version_num: 7, sha256: "two" }; });
    h.toVault.mockImplementation(async (_t: unknown, _sha: string, still: () => Promise<boolean>) => { h.hold.mockResolvedValue(false); return (await still()) ? { kind: "done", dest: "/v/f.SLDPRT" } : { kind: "failed", error: "changed" }; });
    const r = await verbs.putVersionBack("f", "v2", 2);
    expect(r.ok).toBe(true);
    expect(r.text).toContain("left as it is");
  });
  it("never over an edit, never over somebody", async () => {
    put({ here: "edited" });
    expect((await verbs.putVersionBack("f", "v2", 2)).ok).toBe(false);
    put({ who: "other", lock: lockOf("lena") }, [lockOf("lena")]);
    expect((await verbs.putVersionBack("f", "v2", 2)).ok).toBe(false);
    expect(h.acquire).not.toHaveBeenCalled();
  });
});

describe("copies", () => {
  it("a copy inside the Helios folder is refused: it would be added", async () => {
    h.save.mockResolvedValue("/v/copy.SLDPRT");
    expect((await verbs.openCopy(file, { sha256: "two", version_num: 2 })).ok).toBe(false);
    expect(h.toPath).not.toHaveBeenCalled();
  });
  it("so is one in another vault under the same Helios folder", async () => {
    put({}, [], { root: "/h", vaultPath: "/h/SDM27" });
    h.save.mockResolvedValue("/h/SDM26/copy.SLDPRT");
    expect((await verbs.openCopy(file, { sha256: "two", version_num: 2 })).ok).toBe(false);
    expect(h.toPath).not.toHaveBeenCalled();
  });
  it("the vault's copy never goes over what SolidWorks may still hold", async () => {
    h.save.mockResolvedValue("/elsewhere/mine.SLDPRT");
    put({ here: "edited", saved: "unsaved" });
    expect(await verbs.getVersion("f", null, { mine: "keep" })).toMatchObject({ ok: false, needs: "unsaved" });
    put({ here: "edited" }, [], { freshScan: async () => false });
    expect((await verbs.getVersion("f", null, { mine: "keep" })).ok).toBe(false);
    expect(h.toVault).not.toHaveBeenCalled();
  });
  it("an open dialog holds no other Get up", async () => {
    let close!: (v: string | null) => void;
    h.save.mockReturnValue(new Promise((r) => { close = r; }));
    const waiting = verbs.openCopy(file, { sha256: "two", version_num: 2 });
    h.batch.mockResolvedValue({ op: "getLatest", total: 1, ok: 1, aborted: false, stopped: false, status: "", failedCount: 0, outcomes: [], done: ["f"] });
    expect((await verbs.get(["f"]))!.done).toEqual(["f"]);
    close(null);
    expect((await waiting).cancelled).toBe(true);
  });
  it("nothing is replaced when keeping the edited copy fails", async () => {
    const fs = await import("@tauri-apps/plugin-fs");
    vi.mocked(fs.writeFile).mockRejectedValueOnce(new Error("disk full"));
    put({ here: "edited" });
    h.save.mockResolvedValue("/elsewhere/mine.SLDPRT");
    expect((await verbs.getVersion("f", null, { mine: "keep" })).ok).toBe(false);
    expect(h.toVault).not.toHaveBeenCalled();
  });
});

describe("runs", () => {
  const res = (over: object) => ({ op: "checkout", total: 1, ok: 1, aborted: false, stopped: false, status: "", failedCount: 0, outcomes: [], done: ["f"], ...over });
  it("stopping one that waits its turn stops that one, and it never starts", async () => {
    let done!: (v: unknown) => void;
    put({ who: "me" }, [lockOf("me")]);
    h.batch.mockReturnValueOnce(new Promise((r) => { done = r; }));
    const a = verbs.checkOutMany(["f"]);
    const b = verbs.checkOutMany(["f"]);
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    const [first, second] = jobsStore.get().runs;
    verbs.stop(second!.id);
    expect(h.stop).not.toHaveBeenCalled();
    expect(jobsStore.get().runs.find((r) => r.id === second!.id)).toMatchObject({ phase: "done", stopping: false });
    verbs.stop(first!.id);
    expect(h.stop).toHaveBeenCalledTimes(1);
    done(res({ ok: 0, done: [], aborted: true, stopped: true }));
    await a;
    expect(await b).toMatchObject({ stopped: true, ok: 0 });
    expect(h.batch).toHaveBeenCalledTimes(1);
  });
  it("a stopped delete names what went", async () => {
    h.batch.mockResolvedValue(res({ op: "delete", total: 3, ok: 1, done: ["f"], aborted: true, stopped: true }));
    expect((await verbs.deleteFiles(["f", "g", "h"])).done).toEqual(["f"]);
  });
  it("putting back can be stopped too, and says how far it came", async () => {
    h.restoreFile.mockImplementation(async () => { verbs.stop(jobsStore.get().runs[0]!.id); return true; });
    expect(await verbs.restoreFiles(["a", "b", "c"])).toMatchObject({ done: ["a"], stopped: true });
  });
  it("Get and Check out of several leave an open document alone", async () => {
    put({ here: "behind", saved: "unsaved", local: { ...local, sha256: "five" } });
    for (const run of [() => verbs.get(["f"]), () => verbs.checkOutMany(["f"])]) {
      const r = await run();
      expect(r!.outcomes[0]!.reason).toContain("open here");
    }
    expect(h.batch).not.toHaveBeenCalled();
  });
  it("Get is not asked of a folder that is not read", async () => {
    put({ here: "notHere", local: null }, [], { localFiles: null });
    const r = await verbs.get(["f"]);
    expect(h.batch).not.toHaveBeenCalled();
    expect(r!.outcomes[0]).toMatchObject({ kind: "failed" });
  });
  it("Get leaves a file of mine alone when the folder could not be looked at again", async () => {
    put({ who: "me", here: "notHere", local: null }, [lockOf("me")], { freshScan: async () => false });
    const r = await verbs.get(["f"]);
    expect(h.batch).not.toHaveBeenCalled();
    expect(r!.failedCount).toBe(1);
  });
  it("live above the views and end with their result", async () => {
    let done!: (v: unknown) => void;
    h.batch.mockReturnValue(new Promise((r) => { done = r; }));
    const p = verbs.get(["f"]);
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    expect(anyBusy()).toBe(true);
    expect(jobsStore.get().files.get("f")?.verb).toBe("get");
    done({ op: "getLatest", total: 1, ok: 0, aborted: false, stopped: false, status: "", failedCount: 1, outcomes: [{ id: "f", name: "f", kind: "failed", reason: "Download failed" }] });
    await p;
    expect(anyBusy()).toBe(false);
    expect(jobsStore.get().files.get("f")).toMatchObject({ phase: "failed", text: "Download failed" });
  });
});

describe("a list that does not answer", () => {
  it("ten seconds later the file is still hands off", async () => {
    h.checkOut.mockResolvedValue({ ok: true, downloaded: false, lock: lockOf("me") });
    vi.useFakeTimers();
    try {
      const p = verbs.checkOut("f");
      await vi.advanceTimersByTimeAsync(10_000);
      expect((await p).ok).toBe(true);
      expect(jobsStore.get().files.has("f")).toBe(false);
      expect(askedStore.get().get("f")?.mark).not.toBeNull();
      expect(askedStore.get().has("f")).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
  it("nor is it dropped when nobody knows whether the lock was taken", async () => {
    h.checkOut.mockResolvedValue({ ok: false, stage: "lock", error: "TypeError: Failed to fetch" });
    await verbs.checkOut("f");
    expect(askedStore.get().has("f")).toBe(true);
    askedStore.set(new Map());
    h.checkOut.mockResolvedValue({ ok: false, stage: "download", error: "x", rolledBack: false });
    await verbs.checkOut("f");
    expect(askedStore.get().has("f")).toBe(true);
  });
  it("of several, only a plain no is let go", async () => {
    h.batch.mockResolvedValue({ op: "checkout", total: 1, ok: 0, aborted: false, stopped: false, status: "", failedCount: 1, outcomes: [{ id: "f", name: "f", kind: "failed", reason: "Couldn't take the checkout (someone may have just checked it out)" }], done: [] });
    await verbs.checkOutMany(["f"]);
    expect(askedStore.get().has("f")).toBe(true);
  }, 10_000);
});

describe("one thing at a time", () => {
  it("what is being sent is not thrown away, given back, deleted or moved meanwhile", async () => {
    put({ who: "me", here: "edited" }, [lockOf("me")]);
    let answer!: (v: unknown) => void;
    h.send.mockReturnValue(new Promise((r) => { answer = r; }));
    const p = verbs.checkIn("f", "n");
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    for (const r of [await verbs.throwAway("f"), await verbs.giveBack("f"), await verbs.checkIn("f", null), await verbs.putVersionBack("f", "v2", 2)]) expect(r).toMatchObject({ ok: false, text: expect.stringContaining("being checked in") });
    expect((await verbs.deleteFiles(["f"])).result!.outcomes[0]!.reason).toContain("being checked in");
    expect((await verbs.move(["f"], "x")).failed[0]!.why).toContain("being checked in");
    expect(h.undo).not.toHaveBeenCalled();
    expect(h.batch).not.toHaveBeenCalled();
    expect(jobsStore.get().files.get("f")?.verb).toBe("checkin");
    answer({ kind: "failed", message: "x" });
    await p;
  });
  it("throwing away is about the copy that was on screen", async () => {
    put({ who: "me", here: "edited" }, [lockOf("me")]);
    expect(await verbs.throwAway("f", { seen: "other" })).toMatchObject({ ok: false, needs: "changed" });
    put({ who: "nobody", here: "edited" });
    expect((await verbs.throwAway("f", { seen: "six" })).ok).toBe(false);
    put({ who: "me", here: "edited" }, [lockOf("me")], { freshScan: async () => false });
    expect((await verbs.throwAway("f", { seen: "six" })).ok).toBe(false);
    expect(h.undo).not.toHaveBeenCalled();
  });
});

describe("the first check in of a draft", () => {
  it("is a check in, not a give back: everyone sees it", async () => {
    const draft = { ...file, published_at: null, latest: { ...file.latest!, version_num: 1 } };
    put({ who: "me", draft: true }, [lockOf("me")], { fileById: new Map([["f", draft]]) });
    h.send.mockImplementation(async () => { put({}, []); return { kind: "done", version: { id: "v6", version_num: 1, sha256: "six" }, savedAgain: false, unchanged: true }; });
    expect(await verbs.checkIn("f", null)).toMatchObject({ ok: true, published: true, text: "Checked in as v1. Everyone sees it now." });
  });
});

describe("the undo of a move", () => {
  it("moves nothing that was moved on, or in another vault", async () => {
    expect((await verbs.move(["f"], "a", { onlyFrom: "b", vaultId: "v" })).failed[0]!.why).toContain("moved since");
    expect((await verbs.move(["f"], "a", { onlyFrom: null, vaultId: "w" })).failed[0]!.why).toContain("another vault");
    expect((await verbs.move(["gone"], "a")).failed).toHaveLength(1);
  });
});

describe("a base nobody knows", () => {
  it("is asked about, never sent without one", async () => {
    put({ who: "me", here: "edited", noBase: true }, [lockOf("me")]);
    delete h.led["f.sldprt"];
    expect(await verbs.checkIn("f", "n")).toMatchObject({ ok: false, needs: "stale", text: expect.stringContaining("which version") });
    expect(h.send).not.toHaveBeenCalled();
    h.send.mockResolvedValue({ kind: "failed", message: "x" });
    await verbs.checkIn("f", "n", { force: true, over: "six" });
    expect(h.send.mock.calls[0]!.slice(3)).toEqual([true, "six"]);
  });
});

describe("a move", () => {
  it("leaves what somebody else has, by name, and what nobody answered about", async () => {
    put({ who: "other", lock: lockOf("lena") }, [lockOf("lena")]);
    expect((await verbs.move(["f"], "x")).failed).toEqual([{ id: "f", why: "Lena Fischer has it checked out" }]);
    put({ who: "asking" }, null);
    expect((await verbs.move(["f"], "x")).failed).toHaveLength(1);
    expect(h.move).not.toHaveBeenCalled();
  });
  it("says when the copy here stayed behind", async () => {
    h.move.mockImplementation(async () => { h.left.current = "stayed"; return true; });
    expect(await verbs.move(["f"], "x")).toEqual({ moved: [{ id: "f", from: null }], failed: [], left: ["f"] });
  });
});

describe("a queued delete", () => {
  const ok = { op: "delete", total: 1, ok: 1, aborted: false, stopped: false, status: "", failedCount: 0, outcomes: [], done: ["f"] };
  const during = async (change: () => void) => {
    let done!: (v: unknown) => void;
    h.batch.mockReturnValueOnce(new Promise((r) => { done = r; })).mockResolvedValue(ok);
    const other = verbs.checkOutMany(["z"]);
    const p = verbs.deleteFiles(["f"]);
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    const before = h.batch.mock.calls.length;
    change();
    done({ ...ok, op: "checkout", done: [] });
    await other;
    const r = await p;
    return { r, sent: h.batch.mock.calls.slice(before).filter((c) => c[0] === "delete").length };
  };
  it("is looked at again when its turn comes", async () => {
    put({});
    const took = await during(() => put({ who: "other", lock: lockOf("lena") }, [lockOf("lena")]));
    expect(took.sent).toBe(0);
    expect(took.r.result!.outcomes[0]!.reason).toContain("Lena Fischer took it");
    put({});
    const saved = await during(() => put({ here: "edited", local: { ...local, sha256: "new" } }));
    expect(saved.sent).toBe(0);
    put({});
    const newer = await during(() => put({}, [], { fileById: new Map([["f", { ...file, latest_version_id: "v7" }]]) }));
    expect(newer.sent).toBe(0);
    put({});
    expect((await during(() => {})).sent).toBe(1);
  });
});

it("a revision is set on the version that was looked at", async () => {
  h.rev.mockResolvedValue({ revision: 2, version_num: 6 });
  expect(await verbs.setRevision("f", 2, "v5")).toMatchObject({ ok: false, needs: "changed" });
  expect(h.rev).not.toHaveBeenCalled();
  expect((await verbs.setRevision("f", 2, "v6")).ok).toBe(true);
});

describe("the last look before Throw away", () => {
  it("a save after the scan stops it before the lock goes, and one while the bytes come is kept", async () => {
    put({ who: "me", here: "edited" }, [lockOf("me")]);
    h.bytesAre.mockResolvedValue(false);
    expect(await verbs.throwAway("f", { seen: "six" })).toMatchObject({ ok: false, needs: "changed" });
    h.bytesAre.mockResolvedValue(true);
    h.holdStill.mockResolvedValue(null);
    expect((await verbs.throwAway("f", { seen: "six" })).ok).toBe(false);
    expect(h.undo).not.toHaveBeenCalled();
    h.holdStill.mockResolvedValue(h.hold);
    h.undo.mockImplementation(async (_t, o) => { h.hold.mockResolvedValue(false); return (await o.stillOk()) ? { kind: "done" } : { kind: "not-restored", error: "x" }; });
    expect((await verbs.throwAway("f", { seen: "six" })).text).toContain("newer edit was left");
  });
});

describe("adding what is in Deleted", () => {
  const l = { ...local, relativePath: "g.SLDPRT", basename: "g.SLDPRT" };
  it("is refused, also while that is not known, and said when it happened all the same", async () => {
    put({}, [], { deletedFiles: null, deletedFolders: null } as never);
    expect((await verbs.addLocal([l])).failed).toHaveLength(1);
    put({}, [], { deletedFiles: [{ ...file, id: "g", name: "G.sldprt", deleted_at: "x" }], deletedFolders: [] } as never);
    expect((await verbs.addLocal([l])).failed[0]!.why).toContain("Deleted");
    expect(h.add).not.toHaveBeenCalled();
    put({}, [], { deletedFiles: [], deletedFolders: [] } as never);
    h.add.mockResolvedValue({ ok: true, lockAcquired: true, alreadyExisted: true, existing: { versionNum: 4, same: false } });
    const r = await verbs.addLocal([l]);
    expect(r.added).toBe(0);
    expect(backText(r.back![0]!)).toBe("g.SLDPRT: It was in Deleted and is back for everyone, with v4. Your copy is an edit of it.");
  });
});

describe("what a move prints", () => {
  const go = async (o: { ok?: boolean; left?: boolean; why?: string; undo?: { ok?: boolean; left?: boolean } }) => {
    const set = (x: { ok?: boolean; left?: boolean }) => h.move.mockImplementationOnce(async () => {
      h.left.current = x.left ? "stayed" : null;
      h.moveErr.current = x.ok === false ? new Error("Only admins move files") : null;
      return x.ok !== false;
    });
    put({});
    set(o);
    const said: { text: string; tone?: string; action?: { run: () => void } }[] = [];
    const b = { v: vaultStore.get(), say: (n: never) => said.push(n), pickRows: () => {} } as never;
    const note = movedNote(b, await verbs.move(["f"], "x"), "x", "Brakes");
    if (!o.undo) return [note.text];
    put({}, [], { fileById: new Map([["f", { ...file, folder_id: "x" }]]), verbs } as never);
    set(o.undo);
    note.action!.run();
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    return [note.text, said[0]!.text];
  };
  it("says one thing: moved, left behind, or refused", async () => {
    expect(await go({})).toEqual(["f.SLDPRT is in Brakes."]);
    expect(await go({ left: true })).toEqual(["f.SLDPRT is in Brakes. The copy of f.SLDPRT on this computer stayed in the old folder."]);
    expect(await go({ ok: false })).toEqual(["Nothing was moved. f.SLDPRT stayed: Only admins move files."]);
    expect(await go({ undo: {} })).toEqual(["f.SLDPRT is in Brakes.", "f.SLDPRT is back where it was."]);
    expect((await go({ undo: { left: true } }))[1]).toBe("f.SLDPRT is back where it was. The copy of f.SLDPRT on this computer stayed in the old folder.");
    expect((await go({ undo: { ok: false } }))[1]).toBe("f.SLDPRT was not moved back: Only admins move files.");
  });
});

it("bytes nobody could look up are not called edited", async () => {
  put({ here: "behind", unproven: true });
  expect(await verbs.checkOut("f")).toMatchObject({ ok: false, needs: "unknown", text: expect.stringMatching(/which version/) });
  expect(h.checkOut).not.toHaveBeenCalled();
});

describe("get one version", () => {
  const old = { id: "v4", sha256: "four", version_num: 4 };
  const mineHere = { ...local, sha256: "mine", readonly: false };
  beforeEach(() => h.toVault.mockResolvedValue({ kind: "done", dest: "/v/f.SLDPRT" }));
  it("two versions: the newest, over the edits that were on screen, and the copy is kept first", async () => {
    put({ here: "twoVersions", local: mineHere, baseNum: 1 });
    h.save.mockResolvedValue("/elsewhere/mine.SLDPRT");
    const r = await verbs.getVersion("f", null, { mine: "keep", seen: "mine" });
    expect(r.ok).toBe(true);
    expect(r.text).toContain("Your copy is /elsewhere/mine.SLDPRT");
    expect(h.toVault).toHaveBeenCalledWith(expect.anything(), "six", h.hold);
    expect(anyBusy()).toBe(false);
  });
  it("edits are never let go without being asked for, nor others than were on screen", async () => {
    put({ here: "twoVersions", local: mineHere, baseNum: 1 });
    expect((await verbs.getVersion("f", null)).ok).toBe(false);
    expect(await verbs.getVersion("f", null, { mine: "discard", seen: "before" })).toMatchObject({ ok: false, needs: "changed" });
    h.bytesAre.mockResolvedValue(false);
    expect(await verbs.getVersion("f", null, { mine: "discard", seen: "mine" })).toMatchObject({ ok: false, needs: "changed" });
    expect(h.toVault).not.toHaveBeenCalled();
  });
  it("nothing is replaced when the copy cannot be kept, or the dialog is closed", async () => {
    put({ here: "edited", local: mineHere });
    h.save.mockResolvedValue(null);
    expect(await verbs.getVersion("f", null, { mine: "keep" })).toMatchObject({ ok: false, cancelled: true });
    h.save.mockResolvedValue("/elsewhere/mine.SLDPRT");
    const { writeFile } = await import("@tauri-apps/plugin-fs");
    vi.mocked(writeFile).mockRejectedValueOnce(new Error("disk full"));
    expect((await verbs.getVersion("f", null, { mine: "keep" })).ok).toBe(false);
    expect(h.toVault).not.toHaveBeenCalled();
  });
  it("an older one, also while somebody has it checked out", async () => {
    put({ who: "other", lock: lockOf("lena") }, [lockOf("lena")]);
    expect((await verbs.getVersion("f", old)).ok).toBe(true);
    expect(h.toVault).toHaveBeenCalledWith(expect.anything(), "four", h.hold);
    expect(h.acquire).not.toHaveBeenCalled();
  });
  it("says why it did not arrive: held open here is not the server's doing", async () => {
    for (const error of ["failed to rename path: Access is denied. (os error 5)", "The process cannot access the file because it is being used by another process. (os error 32)"]) {
      h.toVault.mockResolvedValueOnce({ kind: "failed", error });
      const r = await verbs.getVersion("f", old);
      expect(r).toMatchObject({ ok: false, raw: error });
      expect(r.text).toBe("v4 was not put here. f.SLDPRT is open in SolidWorks or another program, or an open assembly uses it. Close it there, then get v4. The copy here is as it was.");
    }
    h.toVault.mockResolvedValueOnce({ kind: "failed", error: "504 gateway timeout" });
    expect((await verbs.getVersion("f", old)).text).toBe("v4 did not arrive. The server took too long. The copy here is as it was.");
    h.toVault.mockResolvedValueOnce({ kind: "failed", error: null });
    expect((await verbs.getVersion("f", old)).text).toBe("v4 did not arrive. The copy here is as it was.");
  });
  it("a check out that could not replace the older copy says that it is open", async () => {
    put({ here: "behind", local: { ...local, sha256: "five" }, localNum: 5 });
    h.checkOut.mockResolvedValue({ ok: false, stage: "download", rolledBack: true, error: "Access is denied. (os error 5)" });
    expect((await verbs.checkOut("f")).text).toBe("It was not checked out: the older copy here could not be replaced. f.SLDPRT is open in SolidWorks or another program, or an open assembly uses it. Close it there, then check it out again.");
  });
  it("mine: the newest comes and stays writable, an older one is refused", async () => {
    put({ who: "me", here: "twoVersions", local: mineHere, baseNum: 1 }, [lockOf("me")]);
    expect((await verbs.getVersion("f", old, { mine: "discard", seen: "mine" })).ok).toBe(false);
    expect(h.toVault).not.toHaveBeenCalled();
    const { setReadonly } = await import("../../../modules/vault/data/fs-readonly");
    expect((await verbs.getVersion("f", null, { mine: "discard", seen: "mine" })).text).toContain("still checked out to you");
    expect(setReadonly).toHaveBeenLastCalledWith("/v/f.SLDPRT", false);
    expect(h.release).not.toHaveBeenCalled();
  });
  it("never over what is open", async () => {
    for (const saved of ["unsaved", "unknown"] as const) {
      put({ here: "twoVersions", local: mineHere, saved });
      expect(await verbs.getVersion("f", null, { mine: "discard", seen: "mine" })).toMatchObject({ ok: false, needs: "unsaved" });
    }
    expect(h.toVault).not.toHaveBeenCalled();
  });
});

describe("while nobody knows what SolidWorks holds, a tick is what lets go of it", () => {
  const mineHere = { ...local, sha256: "mine", readonly: false };
  const me = (o: Partial<FileState> = {}) => put({ who: "me", lock: lockOf("me"), saved: "unknown", ...o }, [lockOf("me")]);
  const given = () => h.undo.mockImplementation(async () => { put({}, []); return { kind: "done" }; });
  it("give back: refused without it, also never when it is open", async () => {
    given();
    me();
    expect(await verbs.giveBack("f")).toMatchObject({ ok: false, needs: "unsaved" });
    me({ saved: "unsaved" });
    expect(await verbs.giveBack("f", { asSaved: true })).toMatchObject({ ok: false, needs: "unsaved" });
    me({ here: "edited" });
    expect(await verbs.giveBack("f", { asSaved: true })).toMatchObject({ ok: false, needs: "changed" });
    me();
    h.bytesAre.mockResolvedValueOnce(false);
    expect(await verbs.giveBack("f", { asSaved: true })).toMatchObject({ ok: false, needs: "changed" });
    expect(h.undo).not.toHaveBeenCalled();
    expect((await verbs.giveBack("f", { asSaved: true })).ok).toBe(true);
    expect(h.undo).toHaveBeenCalledWith(expect.objectContaining({ vaultRoot: null }));
  });
  it("get a version over an edit, or over an older copy", async () => {
    h.toVault.mockResolvedValue({ kind: "done", dest: "/v/f.SLDPRT" });
    h.save.mockResolvedValue("/elsewhere/mine.SLDPRT");
    me({ here: "edited", local: mineHere });
    expect(await verbs.getVersion("f", null, { mine: "keep", seen: "mine" })).toMatchObject({ needs: "unsaved" });
    me({ here: "behind", local: mineHere, localNum: 5 });
    expect(await verbs.getVersion("f", null)).toMatchObject({ needs: "unsaved" });
    me({ here: "edited", local: mineHere, saved: "unsaved" });
    expect(await verbs.getVersion("f", null, { mine: "keep", seen: "mine", asSaved: true })).toMatchObject({ needs: "unsaved" });
    expect(h.toVault).not.toHaveBeenCalled();
    me({ here: "edited", local: mineHere });
    expect((await verbs.getVersion("f", null, { mine: "keep", seen: "mine", asSaved: true })).ok).toBe(true);
    me({ here: "behind", local: mineHere, localNum: 5 });
    expect((await verbs.getVersion("f", null, { asSaved: true })).ok).toBe(true);
  });
  it("many: the ticked ones that make no version go back, the open ones stay", async () => {
    h.batch.mockResolvedValue({ op: "checkin", total: 1, ok: 1, aborted: false, stopped: false, status: "", failedCount: 0, outcomes: [], done: ["f"] });
    const o = { asSaved: new Set(["f"]), unchanged: new Set(["f"]) };
    me({ saved: "unsaved" });
    expect((await verbs.checkInMany(["f"], null, o))!.outcomes).toHaveLength(1);
    me();
    expect((await verbs.checkInMany(["f"], null, { unchanged: new Set(["f"]) }))!.outcomes).toHaveLength(1);
    put({ who: "me", saved: "unknown" }, [lockOf("me")], { freshScan: async () => false });
    expect((await verbs.checkInMany(["f"], null, o))!.outcomes).toHaveLength(1);
    expect(h.batch).not.toHaveBeenCalled();
    me();
    expect((await verbs.checkInMany(["f"], null, o))!.done).toEqual(["f"]);
  });
});

describe("folders", () => {
  const gone = (id: string, folder: string, o = {}) => ({ ...file, id, folder_id: folder, name: `${id}.SLDPRT`, deleted_at: "x", delete_batch: "b", ...o });
  const dir = (id: string, parent: string | null) => ({ id, vault_id: "v", parent_id: parent, name: id, created_at: "x", deleted_at: "x", delete_batch: "b" });
  const deleted = { deletedFolders: [dir("top", null), dir("left", "top"), dir("deep", "left"), dir("empty", "top")], deletedFiles: [gone("t", "top"), gone("l", "left"), gone("d", "deep"), gone("old", "left", { delete_batch: null })] };
  beforeEach(() => { h.only.mockReset().mockResolvedValue("done"); h.removeFolder.mockReset().mockResolvedValue("done"); put({}, [], deleted as never); });

  it("puts one folder of a delete back", async () => {
    expect(await verbs.restoreFolderOnly("left")).toMatchObject({ ok: true });
    expect(h.restoreFile).not.toHaveBeenCalled();
  });
  it("on an older server it brings its files back one by one, and says how many", async () => {
    h.only.mockResolvedValue("missing");
    h.restoreFile.mockResolvedValue(true);
    expect(await verbs.restoreFolderOnly("left")).toMatchObject({ ok: true, say: "Put the 2 files of left back, not checked out." });
    expect(h.restoreFile.mock.calls.map(([id]) => id)).toEqual(["l", "d"]);
    h.restoreFile.mockResolvedValueOnce(false);
    expect(await verbs.restoreFolderOnly("left")).toMatchObject({ ok: false, say: expect.stringContaining("Put 1 of the 2 files of left back.") });
  });
  it("an empty folder cannot come back alone there", async () => {
    h.only.mockResolvedValue("missing");
    const r = await verbs.restoreFolderOnly("empty");
    expect(r.ok).toBe(false);
    expect(r.say).toContain("whole delete");
  });
  it("a refusal is not taken for an older server", async () => {
    h.only.mockResolvedValue("failed");
    expect(await verbs.restoreFolderOnly("left")).toEqual({ ok: false, text: "Only an admin can." });
    expect(h.restoreFile).not.toHaveBeenCalled();
  });
  it("a folder delete hands over what is there now when that is more", async () => {
    const seen = { files: ["f"], held: [] };
    expect(await verbs.deleteFolder("x", seen)).toMatchObject({ ok: true });
    expect(h.removeFolder).toHaveBeenCalledWith("x", { ...seen, me: "me" });
    const now = { files: [{ id: "f", name: "f" }, { id: "g", name: "g" }], held: [] };
    h.removeFolder.mockResolvedValue(now);
    expect(await verbs.deleteFolder("x", seen)).toMatchObject({ ok: false, now });
  });
});
