import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { SupabaseAuthProvider } from "@helios/auth";
import type { SupabaseClient } from "@helios/auth";
import type { ReactNode } from "react";
import { useFileProperties } from "../../src/modules/vault/data/useFileProperties";

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...(a as [])) }));

let rpcCalls: any[] = [];
function mockClient(): SupabaseClient {
  return {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: { user: { id: "u1" } } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
    rpc: (name: string, args: any) => { rpcCalls.push({ name, args }); return Promise.resolve({ data: null, error: null }); },
  } as any;
}
const wrap = ({ children }: { children: ReactNode }) => <SupabaseAuthProvider client={mockClient()}>{children}</SupabaseAuthProvider>;

const ver = (over: any = {}) => ({
  id: "v1", file_id: "f1", version_num: 1, sha256: "sha1", size_bytes: 1, author_id: null,
  comment: null, parent_version_id: null, revision: null, properties: null, created_at: "x", ...over,
});

/** A copy on disk with one property and this hash (null: hashing it fails). */
const onDisk = (sha: string | null) => invokeMock.mockImplementation(async (cmd: string) => {
  if (cmd !== "file_sha256") return [{ name: "Material", value: "Steel" }];
  if (sha === null) throw new Error("read failed");
  return sha;
});

describe("useFileProperties", () => {
  beforeEach(() => { invokeMock.mockReset(); rpcCalls = []; });

  it("uses the version's stored (Supabase-cached) properties without parsing", async () => {
    const cached = [{ name: "PartNo", value: "X" }];
    const { result } = renderHook(() => useFileProperties(ver({ properties: cached }) as any, "/v/p.sldprt", "p.sldprt"), { wrapper: wrap });
    await waitFor(() => expect(result.current.props).toEqual(cached));
    expect(invokeMock).not.toHaveBeenCalled();
    expect(result.current.notDownloaded).toBe(false);
  });

  it("parses the LOCAL copy when present and best-effort caches", async () => {
    onDisk("SHA1");
    const { result } = renderHook(() => useFileProperties(ver() as any, "/v/p.sldprt", "p.sldprt"), { wrapper: wrap });
    await waitFor(() => expect(result.current.props).toEqual([{ name: "Material", value: "Steel" }]));
    expect(invokeMock).toHaveBeenCalledWith("parse_sw_properties", { path: "/v/p.sldprt" });
    await waitFor(() => expect(rpcCalls.some((c) => c.name === "pdm_set_version_properties")).toBe(true));
  });

  it.each([["has edits not checked in", "sha2"], ["cannot be read again", null]])("shows but does not store the properties of a copy that %s", async (_why, sha) => {
    onDisk(sha);
    const { result } = renderHook(() => useFileProperties(ver() as any, "/v/p.sldprt", "p.sldprt"), { wrapper: wrap });
    await waitFor(() => expect(result.current.props).toEqual([{ name: "Material", value: "Steel" }]));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("file_sha256", { path: "/v/p.sldprt" }));
    await new Promise((r) => setTimeout(r, 20));
    expect(rpcCalls).toHaveLength(0);
  });

  it("reports notDownloaded (NO download) when the file isn't on disk and nothing is cached", async () => {
    invokeMock.mockRejectedValue(new Error("read failed: no such file")); // local parse → file missing
    const { result } = renderHook(() => useFileProperties(ver() as any, "/v/missing.sldprt", "missing.sldprt"), { wrapper: wrap });
    await waitFor(() => expect(result.current.notDownloaded).toBe(true));
    expect(result.current.props).toBeNull();
    // crucially, never tried to store / download anything
    expect(rpcCalls).toHaveLength(0);
  });

  it("reports notDownloaded when there's no local vault folder configured", async () => {
    const { result } = renderHook(() => useFileProperties(ver() as any, null, "p.sldprt"), { wrapper: wrap });
    await waitFor(() => expect(result.current.notDownloaded).toBe(true));
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("reads the file once its copy arrives, with the same version selected", async () => {
    invokeMock.mockRejectedValueOnce(new Error("read failed: no such file"));
    const { result, rerender } = renderHook((p: { path: string | null; sha: string | null }) => useFileProperties(ver() as any, p.path, "p.sldprt", p.sha), { wrapper: wrap, initialProps: { path: "/v/p.sldprt", sha: null } as { path: string | null; sha: string | null } });
    await waitFor(() => expect(result.current.notDownloaded).toBe(true));
    invokeMock.mockResolvedValue([{ name: "Material", value: "Steel" }]);
    rerender({ path: "/v/p.sldprt", sha: "sha1" });
    await waitFor(() => expect(result.current.props).toEqual([{ name: "Material", value: "Steel" }]));
    expect(result.current.notDownloaded).toBe(false);
  });

  it("reads the copy again when Get Latest replaces it", async () => {
    invokeMock.mockResolvedValue([{ name: "Mass", value: "old" }]);
    const { result, rerender } = renderHook((p: { sha: string }) => useFileProperties(ver() as any, "/v/p.sldprt", "p.sldprt", p.sha), { wrapper: wrap, initialProps: { sha: "sha0" } });
    await waitFor(() => expect(result.current.props).toEqual([{ name: "Mass", value: "old" }]));
    invokeMock.mockResolvedValue([{ name: "Mass", value: "new" }]);
    rerender({ sha: "sha1" });
    await waitFor(() => expect(result.current.props).toEqual([{ name: "Mass", value: "new" }]));
  });

  it("the same when there was no path before", async () => {
    const { result, rerender } = renderHook((p: { path: string | null }) => useFileProperties(ver() as any, p.path, "p.sldprt"), { wrapper: wrap, initialProps: { path: null } as { path: string | null } });
    await waitFor(() => expect(result.current.notDownloaded).toBe(true));
    invokeMock.mockResolvedValue([{ name: "Material", value: "Steel" }]);
    rerender({ path: "/v/p.sldprt" });
    await waitFor(() => expect(result.current.props).toEqual([{ name: "Material", value: "Steel" }]));
  });

  it("skips non-SolidWorks files (no parse)", async () => {
    const { result } = renderHook(() => useFileProperties(ver() as any, "/v/log.csv", "log.csv"), { wrapper: wrap });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(invokeMock).not.toHaveBeenCalled();
    expect(result.current.notDownloaded).toBe(false);
  });
});
