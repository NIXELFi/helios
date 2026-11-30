import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const s = vi.hoisted(() => ({ answer: {} as Record<string, unknown>, version: null as Record<string, unknown> | null }));
vi.mock("@helios/auth", () => ({ useUser: () => ({ id: "me" }), useSupabaseClient: () => ({
  rpc: async (n: string) => ({ data: n === "pdm_object_exists" ? true : n === "pdm_add_and_lock" ? s.answer : null, error: null }),
  from: () => { const q: Record<string, unknown> = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: s.version, error: null }) }; return q; },
}) }));
vi.mock("@tauri-apps/plugin-fs", () => ({ BaseDirectory: { AppLocalData: 15 }, mkdir: vi.fn(async () => {}), readTextFile: vi.fn(async () => { throw new Error("none"); }), writeTextFile: vi.fn(async () => {}), exists: vi.fn(async () => false), rename: vi.fn(), readFile: vi.fn() }));

import { useAddLocalFile } from "../useAddLocalFile";
import { ledgerRecord, loadLedger } from "../sync-ledger";
import { computeStates } from "../../../../next/vault/state";
import { planCheckIn, planGet } from "../../../../next/vault/plan";
import type { Lock, VaultFile } from "../types";

const local = { basename: "f.SLDPRT", relativePath: "f.SLDPRT", absolutePath: "/v/f.SLDPRT", sha256: "newwork", sizeBytes: 5, readonly: false };
let n = 0, vault = "";
const add = async () => {
  const { result } = renderHook(() => useAddLocalFile());
  let r: Awaited<ReturnType<typeof result.current.run>>;
  await act(async () => { r = await result.current.run(vault, local); });
  await new Promise((x) => setTimeout(x, 10));
  return r!;
};
const led = async () => (await loadLedger(vault)).entries["f.sldprt"]?.sha256;
beforeEach(() => { vault = `v${n++}`; s.version = { version_num: 4, sha256: "four" }; });

describe("an add that brought an old row back, or met one that was there", () => {
  it("a new file is in the ledger", async () => {
    s.answer = { lock_id: "l", version_id: "v1", created: true };
    expect(await add()).toMatchObject({ ok: true, alreadyExisted: false });
    expect(await led()).toBe("newwork");
  });
  it("a Deleted row that came back with its old version: never recorded as what this computer got", async () => {
    s.answer = { lock_id: "l", version_id: "v4", created: false };
    expect(await add()).toMatchObject({ ok: true, lockAcquired: true, alreadyExisted: true, existing: { versionNum: 4, same: false } });
    expect(await led()).toBeUndefined();
    const f = { id: "f", vault_id: vault, folder_id: null, name: "f.SLDPRT", published_at: "x", created_at: "x", latest_version_id: "v4", latest: { id: "v4", file_id: "f", version_num: 4, sha256: "four", size_bytes: 1, created_at: "2026-11-01" } } as unknown as VaultFile;
    const ledger = (await loadLedger(vault)).entries;
    for (const l of [null, { id: "l", file_id: "f", user_id: "me", acquired_at: "2026-11-20", released_at: null } as Lock]) {
      const st = computeStates({ files: [f], folders: [], localFiles: [local], vaultPath: "/v", rootMissing: false, openInSw: new Set(), lockByFile: new Map(l ? [["f", l]] : []), me: "me", ledger, versionNums: new Map(), versionsAnswered: new Set(["f:newwork"]), cadRunning: false, kept: new Set() }).get("f")!;
      expect(st.here).toBe("edited");
      expect(planGet([{ file: f, st }]).will).toEqual([]);
      // Nobody knows what it was made from: one of many does not send it.
      expect(planCheckIn([{ file: f, st }], () => "x").will).toEqual([]);
    }
  });
  it("an entry that claimed the same bytes is taken out", async () => {
    await ledgerRecord(vault, "f.SLDPRT", "newwork");
    s.answer = { lock_id: "l", version_id: "v4", created: false };
    await add();
    expect(await led()).toBeUndefined();
  });
  it("one that was there with the same bytes is not recorded either, and says so", async () => {
    s.version = { version_num: 2, sha256: "NEWWORK" };
    s.answer = { lock_id: null, version_id: "v2", created: false };
    expect(await add()).toMatchObject({ ok: true, lockAcquired: false, alreadyExisted: true, existing: { versionNum: 2, same: true } });
    expect(await led()).toBeUndefined();
  });
  it("an answer that cannot be looked up is unknown, not the same", async () => {
    s.version = null;
    s.answer = { lock_id: "l", version_id: "v4", created: false };
    expect(await add()).toMatchObject({ existing: { versionNum: null, same: null } });
    expect(await led()).toBeUndefined();
  });
});
