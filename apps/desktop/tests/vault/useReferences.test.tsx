import { describe, it, expect, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { SupabaseAuthProvider } from "@helios/auth";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ReactNode } from "react";
import { useContains, useWhereUsed } from "../../src/modules/vault/data/useReferences";

function mockClient(opts: { refs?: any[]; files?: any[]; versions?: any[] } = {}): SupabaseClient {
  const { refs = [], files = [], versions = [] } = opts;
  return {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: { user: { id: "u1" } } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
    from: (table: string) => ({
      select: () => ({
        eq: (_c: string, _v: string) => {
          // refs are read page by page: .order(...).range(from, to)
          const rows = table === "refs" ? refs : [];
          const q: any = {
            order: () => q,
            range: (from: number, to: number) => Promise.resolve({ data: rows.slice(from, to + 1), error: null }),
          };
          return q;
        },
        in: (_c: string, ids: string[]) => {
          const rows = (table === "files" ? files : versions).filter((r: any) => ids.includes(r.id));
          // The files lookup chains .is("deleted_at", null) to exclude
          // soft-deleted rows; the versions lookup awaits the .in() directly.
          const result = Promise.resolve({ data: rows, error: null }) as any;
          result.is = (col: string, val: any) =>
            Promise.resolve({ data: rows.filter((r: any) => (r[col] ?? null) === val), error: null });
          return result;
        },
      }),
    }),
  } as any;
}
const wrap = (client: SupabaseClient) => ({ children }: { children: ReactNode }) => (
  <SupabaseAuthProvider client={client}>{children}</SupabaseAuthProvider>
);

describe("useContains", () => {
  it("lists child refs of a version, resolving file names", async () => {
    const refs = [{ parent_version_id: "pv", child_path_hint: "..\\frame.sldprt", child_file_id: "cf1", child_version_id: "cv1" }];
    const files = [{ id: "cf1", name: "frame.sldprt" }];
    const { result } = renderHook(() => useContains("pv" as any), { wrapper: wrap(mockClient({ refs, files })) });
    await waitFor(() => expect(result.current.data?.length).toBe(1));
    expect(result.current.data?.[0].childName).toBe("frame.sldprt");
    expect(result.current.data?.[0].resolved).toBe(true);
  });

  it("marks an unresolved hint and falls back to its basename", async () => {
    const refs = [{ parent_version_id: "pv", child_path_hint: "..\\ghost.sldprt", child_file_id: null, child_version_id: null }];
    const { result } = renderHook(() => useContains("pv" as any), { wrapper: wrap(mockClient({ refs })) });
    await waitFor(() => expect(result.current.data?.length).toBe(1));
    expect(result.current.data?.[0].resolved).toBe(false);
    expect(result.current.data?.[0].childName).toBe("ghost.sldprt");
  });

  it("returns null when no version is selected", () => {
    const { result } = renderHook(() => useContains(null), { wrapper: wrap(mockClient()) });
    expect(result.current.data).toBeNull();
  });

  it("renders a soft-deleted child as a BROKEN (unresolved) reference, not a healthy link", async () => {
    const refs = [{ parent_version_id: "pv", child_path_hint: "..\\frame.sldprt", child_file_id: "cf1", child_version_id: "cv1" }];
    const files = [{ id: "cf1", name: "frame.sldprt", deleted_at: "2026-06-09T00:00:00Z" }];
    const { result } = renderHook(() => useContains("pv" as any), { wrapper: wrap(mockClient({ refs, files })) });
    await waitFor(() => expect(result.current.data?.length).toBe(1));
    expect(result.current.data?.[0].resolved).toBe(false);
    expect(result.current.data?.[0].childName).toBe("frame.sldprt");
  });
});

describe("useWhereUsed", () => {
  it("lists parent files that reference a file (at their current/head version)", async () => {
    const refs = [{ parent_version_id: "pv1", child_file_id: "cf1" }];
    const versions = [{ id: "pv1", file_id: "pf1" }];
    // pf1's latest_version_id IS the referencing version → it's a current user.
    const files = [{ id: "pf1", name: "asm.sldasm", latest_version_id: "pv1" }];
    const { result } = renderHook(() => useWhereUsed("cf1" as any), { wrapper: wrap(mockClient({ refs, versions, files })) });
    await waitFor(() => expect(result.current.data?.length).toBe(1));
    expect(result.current.data?.[0].parentName).toBe("asm.sldasm");
  });

  it("excludes a parent that referenced the file only in an OLD (non-head) version", async () => {
    // The ref points at pv-old, but the assembly's latest version is pv-new
    // (re-checked-in without the part) → it is NOT a current user of cf1.
    const refs = [{ parent_version_id: "pv-old", child_file_id: "cf1" }];
    const versions = [{ id: "pv-old", file_id: "pf1" }];
    const files = [{ id: "pf1", name: "asm.sldasm", latest_version_id: "pv-new" }];
    const { result } = renderHook(() => useWhereUsed("cf1" as any), { wrapper: wrap(mockClient({ refs, versions, files })) });
    await waitFor(() => expect(result.current.data).toEqual([]));
  });

  it("returns an empty list when nothing references the file", async () => {
    const { result } = renderHook(() => useWhereUsed("cf1" as any), { wrapper: wrap(mockClient({ refs: [] })) });
    await waitFor(() => expect(result.current.data).toEqual([]));
  });

  it("excludes soft-deleted parent assemblies from Where-Used", async () => {
    const refs = [
      { parent_version_id: "pv1", child_file_id: "cf1" },
      { parent_version_id: "pv2", child_file_id: "cf1" },
    ];
    const versions = [
      { id: "pv1", file_id: "pf1" },
      { id: "pv2", file_id: "pf2" },
    ];
    const files = [
      { id: "pf1", name: "live.sldasm", latest_version_id: "pv1" },
      { id: "pf2", name: "deleted.sldasm", latest_version_id: "pv2", deleted_at: "2026-06-09T00:00:00Z" },
    ];
    const { result } = renderHook(() => useWhereUsed("cf1" as any), { wrapper: wrap(mockClient({ refs, versions, files })) });
    await waitFor(() => expect(result.current.data?.length).toBe(1));
    expect(result.current.data?.[0].parentName).toBe("live.sldasm");
  });
});
