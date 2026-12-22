import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { SupabaseAuthProvider } from "@helios/auth";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ReactNode } from "react";
import { recordable, useRecordRefs } from "../../src/modules/vault/data/useRecordRefs";
import { REFS_SETTLE_MS, subscribeRefsWritten } from "../../src/modules/vault/data/refs-events";

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...(a as [])) }));

let rpcError: { message: string; code?: string } | null = null;
/** A server from before the counts. */
let oldServer = false;
const names: string[] = [];
const counts = (...refs: [string, number | null][]) => ({ refs: refs.map(([path, quantity]) => ({ path, quantity })), virtualParts: null });
let rpcArgs: { name: string; args: any } | null = null;
function mockClient(): SupabaseClient {
  return {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: { user: { id: "u1" } } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
    rpc: (name: string, args: any) => { rpcArgs = { name, args }; names.push(name); if (oldServer && name === "pdm_record_refs_v2") return Promise.resolve({ data: null, error: { code: "PGRST202", message: "Could not find the function" } }); return Promise.resolve({ data: 1, error: rpcError }); },
  } as any;
}
const wrap = ({ children }: { children: ReactNode }) => (
  <SupabaseAuthProvider client={mockClient()}>{children}</SupabaseAuthProvider>
);

describe("useRecordRefs", () => {
  beforeEach(() => { rpcArgs = null; rpcError = null; oldServer = false; names.length = 0; invokeMock.mockReset(); });

  it("parses a SW file then records the names with their counts", async () => {
    invokeMock.mockResolvedValue({ ...counts(["..\\parts\\frame.sldprt", 4], ["..\\parts\\cover.sldprt", 0], ["..\\old\\Frame.sldprt", 1], ["asm.sldasm", 1]), virtualParts: 2 });
    const { result } = renderHook(() => useRecordRefs(), { wrapper: wrap });
    await result.current.run("ver-1", "/v/asm.sldasm", "asm.sldasm");
    expect(invokeMock).toHaveBeenCalledWith("parse_sw_ref_counts", { path: "/v/asm.sldasm" });
    expect(names).toEqual(["pdm_record_refs_v2"]);
    expect(rpcArgs?.args).toEqual({ p_parent_version_id: "ver-1", p_children: [{ name: "frame.sldprt", quantity: 4 }, { name: "cover.sldprt", quantity: 0 }, { counted: true, virtual_parts: 2 }] });
  });

  it("records names only on a server that does not know counts, and not after a refusal", async () => {
    oldServer = true;
    invokeMock.mockResolvedValue(counts(["..\\parts\\frame.sldprt", 4]));
    const { result } = renderHook(() => useRecordRefs(), { wrapper: wrap });
    await result.current.run("ver-1", "/v/asm.sldasm", "asm.sldasm");
    expect(names).toEqual(["pdm_record_refs_v2", "pdm_record_refs"]);
    expect(rpcArgs?.args).toEqual({ p_parent_version_id: "ver-1", p_child_hints: ["frame.sldprt"] });
    oldServer = false; names.length = 0;
    rpcError = { code: "P0001", message: "not authorized" };
    await result.current.run("ver-1", "/v/asm.sldasm", "asm.sldasm");
    expect(names).toEqual(["pdm_record_refs_v2"]);
  });

  it("says when an assembly's references are written, and nothing for a part or a refusal", async () => {
    vi.useFakeTimers();
    const heard = vi.fn();
    const off = subscribeRefsWritten(heard);
    try {
      invokeMock.mockResolvedValue(counts(["frame.sldprt", 1]));
      const { result } = renderHook(() => useRecordRefs(), { wrapper: wrap });
      await result.current.run("ver-1", "/v/frame.sldprt", "frame.sldprt");
      await vi.advanceTimersByTimeAsync(REFS_SETTLE_MS + 10);
      expect(heard).not.toHaveBeenCalled();
      await result.current.run("ver-1", "/v/asm.sldasm", "asm.sldasm");
      await vi.advanceTimersByTimeAsync(REFS_SETTLE_MS + 10);
      expect(heard).toHaveBeenCalledTimes(1);
      rpcError = { message: "no" };
      await result.current.run("ver-1", "/v/asm.sldasm", "asm.sldasm");
      await vi.advanceTimersByTimeAsync(REFS_SETTLE_MS + 10);
      expect(heard).toHaveBeenCalledTimes(1);
    } finally { off(); vi.useRealTimers(); }
  });

  it("skips non-SolidWorks files entirely (no parse, no rpc)", async () => {
    const { result } = renderHook(() => useRecordRefs(), { wrapper: wrap });
    await result.current.run("ver-1", "/v/log.csv", "log.csv");
    expect(invokeMock).not.toHaveBeenCalled();
    expect(rpcArgs).toBeNull();
  });

  it("is best-effort: a parse failure does not throw and does not call the rpc", async () => {
    invokeMock.mockRejectedValue(new Error("read fail"));
    const { result } = renderHook(() => useRecordRefs(), { wrapper: wrap });
    await expect(result.current.run("ver-1", "/v/asm.sldasm", "asm.sldasm")).resolves.toBeUndefined();
    expect(rpcArgs).toBeNull();
  });

  it("keeps names only, once each, and not the assembly a part was made in", () => {
    expect(recordable("Corner.SLDASM", ["C:\\Users\\someone\\Hub.SLDPRT", "D:/x/hub.sldprt", "C:\\a\\Sub.SLDASM", "Corner.SLDASM"])).toEqual(["Hub.SLDPRT", "Sub.SLDASM"]);
    expect(recordable("Tab.SLDPRT", ["C:\\a\\Master.SLDASM", "C:\\a\\Tab-L.SLDPRT"])).toEqual(["Tab-L.SLDPRT"]);
    expect(recordable("Tab.SLDDRW", ["C:\\a\\Master.SLDASM"])).toEqual(["Master.SLDASM"]);
  });
});
