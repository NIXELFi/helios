/** One folder of a delete put back, and a folder delete checked against what was agreed to. */
import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { useDeleteFolder } from "../useDeleteFolder";
import { useRestoreFolder } from "../useRestoreFolder";

const h = vi.hoisted(() => ({ rpc: vi.fn(), tables: {} as Record<string, Record<string, unknown>[]> }));
vi.mock("@helios/auth", () => ({ useSupabaseClient: () => ({
  rpc: h.rpc,
  from: (name: string) => {
    let rows = h.tables[name] ?? [];
    const q = {
      select: () => q, order: () => q,
      is: (col: string) => { rows = rows.filter((r) => !r[col]); return q; },
      neq: (col: string, x: unknown) => { rows = rows.filter((r) => r[col] !== x); return q; },
      in: (col: string, ids: string[]) => { rows = rows.filter((r) => ids.includes(r[col] as string)); return q; },
      range: async (a: number, b: number) => ({ data: rows.slice(a, b + 1), error: null }),
    };
    return q;
  },
}) }));
const MISSING = { code: "PGRST202", message: "Could not find the function" };
const seen = { files: ["a"], held: [] as string[], me: "me" };
beforeEach(() => {
  h.rpc.mockReset().mockResolvedValue({ error: null });
  h.tables = {
    folders: [{ id: "top", parent_id: null }, { id: "in", parent_id: "top" }, { id: "gone", parent_id: "top", deleted_at: "x" }],
    files: [{ id: "a", name: "a.SLDPRT", folder_id: "top" }, { id: "b", name: "b.SLDPRT", folder_id: "in" }, { id: "c", name: "c.SLDPRT", folder_id: "gone" }],
    locks: [{ file_id: "a", user_id: "me" }, { file_id: "b", user_id: "lena" }],
  };
});

it("restores only the folder asked for, and says when the server does not know how", async () => {
  const { result } = renderHook(() => useRestoreFolder());
  await act(async () => expect(await result.current.runOnly("in" as never)).toBe("done"));
  expect(h.rpc).toHaveBeenCalledWith("pdm_restore_folder_only", { p_folder_id: "in" });
  h.rpc.mockResolvedValue({ error: MISSING });
  await act(async () => expect(await result.current.runOnly("in" as never)).toBe("missing"));
  h.rpc.mockResolvedValue({ error: { code: "P0001", message: "only the person who deleted it, or an admin, can restore it" } });
  await act(async () => expect(await result.current.runOnly("in" as never)).toBe("failed"));
  expect(result.current.errorRef.current?.message).toContain("only the person who deleted it");
});

it("sends what was agreed to, and answers with what is there now when that is more", async () => {
  const { result } = renderHook(() => useDeleteFolder());
  await act(async () => expect(await result.current.runReviewed("top" as never, seen)).toBe("done"));
  expect(h.rpc).toHaveBeenCalledWith("pdm_delete_reviewed_folder", { p_folder_id: "top", p_file_ids: ["a"], p_held_file_ids: [] });
  h.rpc.mockResolvedValue({ error: { code: "PT409", message: "The folder changed" } });
  await act(async () => expect(await result.current.runReviewed("top" as never, seen)).toEqual({
    files: [{ id: "a", name: "a.SLDPRT" }, { id: "b", name: "b.SLDPRT" }], held: [{ id: "b", name: "b.SLDPRT", user: "lena" }],
  }));
});

it("a server without the check: looked at here just before, and deleted the old way only when nothing came in", async () => {
  h.rpc.mockImplementation(async (name: string) => ({ error: name === "pdm_delete_reviewed_folder" ? MISSING : null }));
  const { result } = renderHook(() => useDeleteFolder());
  await act(async () => expect(await result.current.runReviewed("top" as never, seen)).toMatchObject({ held: [{ id: "b" }] }));
  await act(async () => expect(await result.current.runReviewed("top" as never, { ...seen, files: ["a", "b"] })).toMatchObject({ held: [{ id: "b" }] }));
  expect(h.rpc.mock.calls.some(([name]) => name === "pdm_delete_folder")).toBe(false);
  await act(async () => expect(await result.current.runReviewed("top" as never, { ...seen, files: ["a", "b", "went away"], held: ["b"] })).toBe("done"));
  expect(h.rpc).toHaveBeenLastCalledWith("pdm_delete_folder", { p_folder_id: "top" });
});

it("any other refusal is a refusal", async () => {
  h.rpc.mockResolvedValue({ error: { code: "P0001", message: "folder contains 2 file(s)" } });
  const { result } = renderHook(() => useDeleteFolder());
  await act(async () => expect(await result.current.runReviewed("top" as never, seen)).toBe("failed"));
  expect(h.rpc).toHaveBeenCalledTimes(1);
  expect(result.current.errorRef.current?.message).toContain("folder contains 2");
});
