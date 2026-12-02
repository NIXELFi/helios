import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const d = vi.hoisted(() => ({ files: new Map<string, string>(), rows: 1, updates: 0, probe: "ok" as "ok" | "throw", late: null as null | (() => void) }));
vi.mock("@helios/auth", () => ({ useSupabaseClient: () => ({ from: () => { const q: Record<string, unknown> = { update: () => (d.updates++, q), eq: () => q, select: () => q, then: (ok: (v: unknown) => unknown) => { d.late?.(); return ok({ error: null, data: Array.from({ length: d.rows }, () => ({ id: "f" })) }); } }; return q; } }) }));
// A disk that does not tell upper from lower case, like macOS and Windows.
const key = (p: string) => [...d.files.keys()].find((k) => k.toLowerCase() === p.toLowerCase());
const enc = (t: string) => new TextEncoder().encode(t);
vi.mock("@tauri-apps/plugin-fs", () => ({
  BaseDirectory: { AppLocalData: 15 }, mkdir: vi.fn(async () => {}), readTextFile: vi.fn(async () => { throw new Error("none"); }), writeTextFile: vi.fn(async () => {}),
  exists: vi.fn(async (p: string) => { if (d.probe === "throw" && p.includes("/B/")) throw new Error("denied"); return !!key(p); }),
  stat: vi.fn(async (p: string) => ({ size: d.files.get(key(p)!)!.length, mtime: new Date(0) })), readFile: vi.fn(async (p: string) => enc(d.files.get(key(p)!)!)),
  // std::fs::rename replaces what is there
  rename: vi.fn(async (a: string, b: string) => { const v = d.files.get(key(a)!)!; d.files.delete(key(a)!); const t = key(b); if (t) d.files.delete(t); d.files.set(b, v); }),
}));
import { useMoveFile } from "../useMoveFile";
import { ledgerRecord, loadLedger } from "../sync-ledger";
import { sha256Hex } from "../useAddLocalFile";

const folders = [{ id: "a", vault_id: "v", parent_id: null, name: "A" }, { id: "b", vault_id: "v", parent_id: null, name: "B" }, { id: "c", vault_id: "v", parent_id: null, name: "a" }] as never;
let n = 0, vault = "", sha = "";
const move = async (to: string) => {
  const { result } = renderHook(() => useMoveFile());
  let ok = false;
  await act(async () => { ok = await result.current.run({ id: "f", vault_id: vault, folder_id: "a", name: "hub.SLDPRT", latest: { sha256: sha } } as never, to, { vaultRoot: "/r", folders, vaultId: vault }); });
  await new Promise((x) => setTimeout(x, 5));
  return { ok, why: result.current.errorRef.current?.message ?? "", left: result.current.leftRef?.current ?? null };
};
beforeEach(async () => { vault = `m${n++}`; d.rows = 1; d.updates = 0; d.probe = "ok"; d.late = null; sha = await sha256Hex(enc("vault bytes")); d.files = new Map([["/r/A/hub.SLDPRT", "vault bytes"]]); });

describe("a move", () => {
  it("renames the copy and carries its ledger entry", async () => {
    await ledgerRecord(vault, "A/hub.SLDPRT", "base");
    expect(await move("b")).toMatchObject({ ok: true, left: null });
    expect([...d.files.keys()]).toEqual(["/r/B/hub.SLDPRT"]);
    expect((await loadLedger(vault)).entries["b/hub.sldprt"]!.sha256).toBe("base");
  });
  it("never over a file that is at the target: nothing is asked of the server, both stay", async () => {
    d.files.set("/r/B/hub.SLDPRT", "MY UNADDED WORK");
    const r = await move("b");
    expect(r.ok).toBe(false);
    expect(r.why).toMatch(/already.*on this computer/i);
    expect(d.updates).toBe(0);
    expect([...d.files]).toEqual([["/r/A/hub.SLDPRT", "vault bytes"], ["/r/B/hub.SLDPRT", "MY UNADDED WORK"]]);
  });
  it("a check that fails counts as occupied", async () => {
    d.probe = "throw";
    expect((await move("b")).ok).toBe(false);
    expect(d.updates).toBe(0);
  });
  it("one that appears while the server answers is left alone, and the copy stays and is said", async () => {
    await ledgerRecord(vault, "B/hub.SLDPRT", "older");
    d.late = () => { d.files.set("/r/B/hub.SLDPRT", "MY UNADDED WORK"); };
    const r = await move("b");
    expect(r.ok).toBe(true);
    expect(r.left).toMatch(/stayed/);
    expect(d.files.get("/r/B/hub.SLDPRT")).toBe("MY UNADDED WORK");
    expect(d.files.get("/r/A/hub.SLDPRT")).toBe("vault bytes");
    // What is at the target now is not what this computer once got there.
    expect((await loadLedger(vault)).entries["b/hub.sldprt"]).toBeUndefined();
  });
  it("into a folder that differs only in case is the same place on such a disk: nothing is lost", async () => {
    await ledgerRecord(vault, "A/hub.SLDPRT", "base");
    expect(await move("c")).toMatchObject({ ok: true, left: null });
    expect([...d.files.values()]).toEqual(["vault bytes"]);
    expect((await loadLedger(vault)).entries["a/hub.sldprt"]!.sha256).toBe("base");
  });
  it("already carried over by hand, byte for byte: goes", async () => {
    d.files = new Map([["/r/B/hub.SLDPRT", "vault bytes"]]);
    expect(await move("b")).toMatchObject({ ok: true, left: null });
    expect(d.files.get("/r/B/hub.SLDPRT")).toBe("vault bytes");
  });
  it("no row came back: not moved, and the copy stays", async () => {
    d.rows = 0;
    const r = await move("b");
    expect(r.ok).toBe(false);
    expect([...d.files.keys()]).toEqual(["/r/A/hub.SLDPRT"]);
  });
});
