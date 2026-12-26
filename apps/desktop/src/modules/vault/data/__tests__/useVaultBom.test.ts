import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useVaultBom } from "../useVaultBom";
import { REFS_SETTLE_MS, notifyRefsWritten } from "../refs-events";

const client = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock("@helios/auth", () => ({ useSupabaseClient: () => client }));

const PARENTS = 300, CHILDREN = 5;
/** Whole reads begun. */
let asked = 0;
let counted: "yes" | "no" | "offline" = "yes";
const selects: string[] = [];
/** A server that never answers with more than 1,000 rows, whoever asks. */
beforeEach(() => {
  asked = 0;
  counted = "yes";
  selects.length = 0;
  const files = Array.from({ length: PARENTS }, (_, i) => ({ id: `f${i}`, name: `Sub ${i}.SLDASM`, latest_version_id: `v${i}` }));
  const refs = files.flatMap((f) => Array.from({ length: CHILDREN }, (_, c) => ({ parent_version_id: f.latest_version_id, child_file_id: `c${c}`, child_path_hint: `c${c}.SLDPRT`, quantity: c === 4 ? null : c })));
  const table: Record<string, { rows: Record<string, unknown>[]; key: string }> = {
    files: { rows: files, key: "id" }, ref_reads: { rows: [{ version_id: "v0", virtual_parts: 2 }, { version_id: "v1", virtual_parts: 0 }], key: "version_id" }, versions: { rows: files.map((f) => ({ id: f.latest_version_id, file_id: f.id, properties: null })), key: "id" }, refs: { rows: refs, key: "parent_version_id" },
  };
  client.from.mockImplementation((name: string) => {
    let rows = table[name]!.rows;
    let bad: { code?: string; message: string } | null = null;
    const q = {
      select: (s: string) => {
        if (name === "refs") selects.push(s);
        if (name === "refs" && !s.includes("quantity")) rows = rows.map(({ quantity: _, ...r }) => r);
        if (s.includes("quantity") && counted === "no") bad = { code: "42703", message: "column refs.quantity does not exist" };
        if (s.includes("quantity") && counted === "offline") bad = { message: "offline" };
        if (s.includes("virtual_parts") && counted !== "yes") throw new Error("not asked for");
        return q;
      }, eq: () => q, is: () => q, order: () => q,
      in: (col: string, ids: string[]) => { rows = rows.filter((r) => ids.includes(r[col] as string)); return q; },
      range: async (a: number, b: number) => (name === "files" && a === 0 && asked++, bad ? { data: null, error: bad } : { data: rows.slice(a, b + 1).slice(0, 1000), error: null }),
      then: (ok: (r: unknown) => unknown) => Promise.resolve({ data: rows.slice(0, 1000), error: null }).then(ok),
    };
    return q;
  });
});
afterEach(() => vi.useRealTimers());

it("reads every reference of 300 assemblies, past the 1,000 rows one answer holds", async () => {
  const { result } = renderHook(() => useVaultBom("vault" as never));
  await waitFor(() => expect(result.current.data).not.toBeNull());
  const refs = [...result.current.data!.refs.values()];
  expect(refs.flat()).toHaveLength(PARENTS * CHILDREN);
  expect(refs.every((r) => r.length === CHILDREN)).toBe(true);
});

it("reads again once a check-in's references are written, once for several", async () => {
  vi.useFakeTimers();
  const { result, unmount } = renderHook(() => useVaultBom("vault" as never));
  await act(async () => { await vi.advanceTimersByTimeAsync(10); });
  expect(result.current.data).not.toBeNull();
  expect(asked).toBe(1);
  act(() => { notifyRefsWritten(); notifyRefsWritten(); });
  await act(async () => { await vi.advanceTimersByTimeAsync(REFS_SETTLE_MS + 10); });
  expect(asked).toBe(2);
  unmount();
  notifyRefsWritten();
  await vi.advanceTimersByTimeAsync(REFS_SETTLE_MS * 20);
  expect(asked).toBe(2);
});

it("carries the counts: 0 is 0, and not known is not one", async () => {
  const { result } = renderHook(() => useVaultBom("vault" as never));
  await waitFor(() => expect(result.current.data).not.toBeNull());
  expect(result.current.data!.refs.get("f0")!.map((r) => r.quantity)).toEqual([0, 1, 2, 3, null]);
  expect([...result.current.data!.virtualParts!]).toEqual([["f0", 2]]);
});

it("a database without counts still says what is in it, with no count known", async () => {
  counted = "no";
  const { result } = renderHook(() => useVaultBom("vault" as never));
  await waitFor(() => expect(result.current.data).not.toBeNull());
  expect(result.current.data!.refs.get("f0")!.map((r) => r.quantity)).toEqual([null, null, null, null, null]);
  expect(selects.at(-1)).not.toContain("quantity");
});

it("any other failure is a failure", async () => {
  counted = "offline";
  const { result } = renderHook(() => useVaultBom("vault" as never));
  await waitFor(() => expect(result.current.error?.message).toBe("offline"));
  expect(selects).toHaveLength(1);
});
