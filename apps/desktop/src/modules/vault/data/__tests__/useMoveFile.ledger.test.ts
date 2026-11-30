// A move changes a copy's path, never which version it was made from.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";

const disk = vi.hoisted(() => ({ files: new Set<string>(), sha: "" }));
vi.mock("@helios/auth", () => ({
  useSupabaseClient: () => ({ from: () => { const q: any = { update: () => q, eq: () => q, select: () => q, then: (ok: (v: unknown) => void) => ok({ error: null, data: [{ id: "f" }] }) }; return q; } }),
}));
vi.mock("@tauri-apps/plugin-fs", () => ({
  BaseDirectory: { AppLocalData: 15 },
  mkdir: vi.fn(async () => {}), readTextFile: vi.fn(async () => { throw new Error("none"); }), writeTextFile: vi.fn(async () => {}),
  exists: vi.fn(async (p: string) => disk.files.has(p)),
  rename: vi.fn(async (a: string, b: string) => { disk.files.delete(a); disk.files.add(b); }),
}));
vi.mock("../disk-guard", () => ({ onDisk: vi.fn(async (p: string) => disk.files.has(p)), bytesAre: vi.fn(async (_p: string, sha: string) => sha === disk.sha) }));

import { useMoveFile } from "../useMoveFile";
import { ledgerRecord, ledgerShaFor, __resetLedgerCacheForTests } from "../sync-ledger";
import type { Folder, VaultFile } from "../types";

const folders = [{ id: "a", vault_id: "v", parent_id: null, name: "A" }, { id: "b", vault_id: "v", parent_id: null, name: "B" }] as unknown as Folder[];
const file = (folder: string) => ({ id: "f", vault_id: "v", folder_id: folder, name: "hub.SLDPRT", latest: { sha256: "seven" } }) as unknown as VaultFile;
const ctx = { vaultRoot: "/r", folders, vaultId: "v" };
const run = async (from: string, to: string) => {
  const { result } = renderHook(() => useMoveFile());
  expect(await result.current.run(file(from), to, ctx)).toBe(true);
};
beforeEach(() => {
  __resetLedgerCacheForTests();
  disk.files = new Set(["/r/A/hub.SLDPRT"]);
  disk.sha = "mine";
});

describe("moving a file", () => {
  it("a fork stays a fork, there and back: its base is still v6", async () => {
    await ledgerRecord("v", "A/hub.SLDPRT", "six");
    await run("a", "b");
    expect(await ledgerShaFor("v", "B/hub.SLDPRT")).toBe("six");
    expect(await ledgerShaFor("v", "A/hub.SLDPRT")).toBeUndefined();
    await run("b", "a");
    expect(await ledgerShaFor("v", "A/hub.SLDPRT")).toBe("six");
  });
  it("so does an untouched older copy", async () => {
    await ledgerRecord("v", "A/hub.SLDPRT", "five");
    disk.sha = "five";
    await run("a", "b");
    expect(await ledgerShaFor("v", "B/hub.SLDPRT")).toBe("five");
  });
  it("with no entry nothing is claimed, unless the bytes are the newest", async () => {
    await run("a", "b");
    expect(await ledgerShaFor("v", "B/hub.SLDPRT")).toBeUndefined();
    __resetLedgerCacheForTests();
    disk.files = new Set(["/r/A/hub.SLDPRT"]);
    disk.sha = "seven";
    await run("a", "b");
    expect(await ledgerShaFor("v", "B/hub.SLDPRT")).toBe("seven");
  });
});
