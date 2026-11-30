import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];
const h = vi.hoisted(() => ({ lock: { id: "l" } as unknown, download: true, release: true, error: null as Error | null }));
vi.mock("../useAcquireLock", () => ({ useAcquireLock: () => ({ run: async () => { calls.push("lock"); return h.lock; }, loading: false, error: null, errorRef: { current: h.error } }) }));
vi.mock("../useReleaseLock", () => ({ useReleaseLock: () => ({ run: async () => { calls.push("release"); return h.release; }, loading: false, error: null }) }));
vi.mock("../useDownloadVersion", () => ({ useDownloadVersion: () => ({ run: async () => { calls.push("download"); return h.download; }, loading: false, error: null }) }));
vi.mock("../fs-readonly", () => ({ setReadonly: async (_p: string, ro: boolean) => void calls.push(`readonly:${ro}`), flipSwReadonly: () => calls.push("flip") }));
vi.mock("../sync-ledger", () => ({ ledgerRemove: async () => void calls.push("ledger-remove"), ledgerMarkAway: async () => void calls.push("ledger-away"), ledgerRecord: async () => void calls.push("ledger-record") }));

import { useCheckOutFile, type CheckOutTarget } from "../useCheckOutFile";

const local = (sha: string) => ({ basename: "a", relativePath: "a", absolutePath: "/v/a", sha256: sha, sizeBytes: 1, readonly: true });
const base: CheckOutTarget = { fileId: "f", fileName: "a", folderId: null, folders: [], vaultRoot: "/v", vaultId: "v", latestSha: "new" };
const run = async (t: CheckOutTarget, mode?: "keep" | "replace") => {
  const { result } = renderHook(() => useCheckOutFile());
  let r!: Awaited<ReturnType<typeof result.current.run>>;
  await act(async () => { r = await result.current.run(t, mode); });
  return r;
};
beforeEach(() => {
  calls.length = 0;
  Object.assign(h, { lock: { id: "l" }, download: true, release: true, error: null });
});

describe("useCheckOutFile", () => {
  it("marks a copy that is gone BEFORE it takes the lock, and keeps which version it was", async () => {
    await run(base);
    expect(calls.indexOf("ledger-away")).toBeGreaterThanOrEqual(0);
    expect(calls.indexOf("ledger-away")).toBeLessThan(calls.indexOf("lock"));
    expect(calls).not.toContain("ledger-remove");
  });
  it("does not touch the ledger first when there is a copy, or when nobody has looked yet", async () => {
    await run({ ...base, localFile: local("old") });
    expect(calls[0]).toBe("lock");
    calls.length = 0;
    await run({ ...base, scanReady: false });
    expect(calls[0]).toBe("lock");
  });
  it("an equal copy is recorded, so the next check-in is not called stale", async () => {
    await run({ ...base, localFile: local("NEW") });
    expect(calls).toEqual(["lock", "ledger-record", "readonly:false", "flip"]);
  });
  it("keep: the bytes and the ledger are left alone", async () => {
    await run({ ...base, localFile: { ...local("edited"), readonly: false } }, "keep");
    expect(calls).toEqual(["lock", "readonly:false", "flip"]);
  });
  it("a download that fails gives the lock back and never makes the old copy writable", async () => {
    h.download = false;
    const r = await run({ ...base, localFile: local("old") });
    expect(r).toMatchObject({ ok: false, stage: "download", rolledBack: true });
    expect(calls).toEqual(["lock", "download", "release"]);
    h.release = false;
    expect(await run({ ...base, localFile: local("old") })).toMatchObject({ rolledBack: false });
  });
  it("a refusal carries the server's sentence and writes nothing", async () => {
    h.lock = null;
    h.error = new Error("This file is already checked out.");
    expect(await run({ ...base, localFile: local("old") })).toEqual({ ok: false, stage: "lock", error: "This file is already checked out." });
    expect(calls).toEqual(["lock"]);
  });
});
