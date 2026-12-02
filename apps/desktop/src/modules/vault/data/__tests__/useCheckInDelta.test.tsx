import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { DELTA_CAP, readDelta, useCheckInDelta, type DeltaRow } from "../useCheckInDelta";
import type { VaultFile } from "../types";

// A check-in that realtime already put into the catalog used to make every open
// vault window pull the whole catalog again at the next probe (the delta read
// asked for versions newer than the one realtime had just applied, got none,
// and "none" meant "pull everything"). The same read had no vault filter, no
// order and no limit.

const T = (n: number) => `2026-11-30T10:00:${String(n).padStart(2, "0")}.000000+00:00`;
const file = (id: string, versionId: string | null, at?: string): VaultFile => ({
  id, vault_id: "v1", folder_id: null, name: `${id}.sldprt`, latest_version_id: versionId, created_at: "x",
  latest: versionId && at ? { id: versionId, file_id: id, version_num: 1, sha256: "s", size_bytes: 1, author_id: null, comment: null, parent_version_id: null, revision: null, created_at: at } : null,
} as unknown as VaultFile);
const row = (id: string, fileId: string, at: string): DeltaRow => ({ id, file_id: fileId, created_at: at });

describe("readDelta", () => {
  const mark = T(10);
  it("a version realtime already applied: nothing to do, and the mark moves on", () => {
    const catalog = [file("a", "a1", T(10)), file("b", "b2", T(20))];
    expect(readDelta([row("b2", "b", T(20)), row("a1", "a", T(10))], mark, 1, catalog)).toEqual({ full: false, ids: [], mark: T(20) });
  });
  it("a version realtime missed: only that file is re-read", () => {
    const catalog = [file("a", "a1", T(10)), file("b", "b1", T(5))];
    expect(readDelta([row("b2", "b", T(20)), row("a1", "a", T(10))], mark, 1, catalog)).toEqual({ full: false, ids: ["b"], mark: T(20) });
  });
  it("two new versions of one file: the newest row decides", () => {
    const catalog = [file("a", "a1", T(10)), file("b", "b3", T(30))];
    expect(readDelta([row("b3", "b", T(30)), row("b2", "b", T(20)), row("a1", "a", T(10))], mark, 2, catalog)).toEqual({ full: false, ids: [], mark: T(30) });
  });
  it("the count moved by more than the read shows (an import with an old date): pull everything", () => {
    const catalog = [file("a", "a1", T(10))];
    expect(readDelta([row("a1", "a", T(10))], mark, 1, catalog)).toEqual({ full: true });
    expect(readDelta([row("b2", "b", T(20)), row("a1", "a", T(10))], mark, 2, catalog)).toEqual({ full: true });
  });
  it("a failed, empty or full read, or a count that went down: pull everything", () => {
    const catalog = [file("a", "a1", T(10))];
    expect(readDelta(null, mark, 1, catalog)).toEqual({ full: true });
    expect(readDelta([], mark, 1, catalog)).toEqual({ full: true });
    expect(readDelta(Array.from({ length: DELTA_CAP }, (_, i) => row(`x${i}`, `f${i}`, T(20))), mark, 1, catalog)).toEqual({ full: true });
    expect(readDelta([row("a1", "a", T(10))], mark, -1, catalog)).toEqual({ full: true });
  });
});

describe("useCheckInDelta", () => {
  let answer: { data: DeltaRow[] | null; error: unknown };
  const asked: Array<{ m: string; args: unknown[] }> = [];
  const client = {
    from: (table: string) => {
      const node: any = { then: (ok: (v: unknown) => unknown) => Promise.resolve(answer).then(ok) };
      asked.push({ m: "from", args: [table] });
      for (const m of ["select", "eq", "gte", "gt", "order", "limit"]) node[m] = (...args: unknown[]) => { asked.push({ m, args }); return node; };
      return node;
    },
  };
  const refetchAll = vi.fn();
  const refreshIds = vi.fn();
  beforeEach(() => { asked.length = 0; refetchAll.mockReset(); refreshIds.mockReset(); answer = { data: [], error: null }; });
  const mount = (files: VaultFile[]) =>
    renderHook((p: { files: VaultFile[] }) => useCheckInDelta({ client, vaultId: "v1", files: p.files, refetchAll, refreshIds }), { initialProps: { files } });

  it("after realtime applied a check-in, the next probe does NOT pull the catalog again", async () => {
    const first = [file("a", "a1", T(10)), file("b", "b1", T(5))];
    const { result, rerender } = mount(first);
    // Realtime patches b to b2: a new catalog array with a newer newest version.
    rerender({ files: [first[0]!, file("b", "b2", T(20))] });
    answer = { data: [row("b2", "b", T(20)), row("a1", "a", T(10))], error: null };
    await act(async () => { await result.current.run(1); });
    expect(refetchAll).not.toHaveBeenCalled();
    expect(refreshIds).not.toHaveBeenCalled();
    // The read starts at the version accounted for BEFORE the patch, inclusive,
    // scoped to this vault, newest first, and bounded.
    expect(asked).toContainEqual({ m: "from", args: ["versions"] });
    expect(asked).toContainEqual({ m: "gte", args: ["created_at", T(10)] });
    expect(asked).toContainEqual({ m: "eq", args: ["files.vault_id", "v1"] });
    expect(asked).toContainEqual({ m: "order", args: ["created_at", { ascending: false }] });
    expect(asked).toContainEqual({ m: "limit", args: [DELTA_CAP] });
    expect(String(asked.find((c) => c.m === "select")!.args[0])).toContain("files!versions_file_id_fkey!inner(vault_id)");

    // The next check-in is read from where this one ended.
    asked.length = 0;
    rerender({ files: [file("a", "a2", T(30)), file("b", "b2", T(20))] });
    answer = { data: [row("a2", "a", T(30)), row("b2", "b", T(20))], error: null };
    await act(async () => { await result.current.run(1); });
    expect(asked).toContainEqual({ m: "gte", args: ["created_at", T(20)] });
    expect(refetchAll).not.toHaveBeenCalled();
  });

  it("a check-in realtime missed re-reads that one file, not the catalog", async () => {
    const { result } = mount([file("a", "a1", T(10)), file("b", "b1", T(5))]);
    answer = { data: [row("b2", "b", T(20)), row("a1", "a", T(10))], error: null };
    await act(async () => { await result.current.run(1); });
    expect(refreshIds).toHaveBeenCalledWith(["b"]);
    expect(refetchAll).not.toHaveBeenCalled();
  });

  it("a count the read does not explain, or a failed read, still pulls the catalog", async () => {
    const { result } = mount([file("a", "a1", T(10))]);
    answer = { data: [row("a1", "a", T(10))], error: null };
    await act(async () => { await result.current.run(1); });
    expect(refetchAll).toHaveBeenCalledTimes(1);
    answer = { data: null, error: { message: "boom" } };
    await act(async () => { await result.current.run(1); });
    expect(refetchAll).toHaveBeenCalledTimes(2);
    expect(refreshIds).not.toHaveBeenCalled();
  });

  it("with no version known yet there is nothing to read from: pull the catalog", async () => {
    const { result } = mount([file("a", null)]);
    await act(async () => { await result.current.run(1); });
    expect(refetchAll).toHaveBeenCalledTimes(1);
    expect(asked).toEqual([]);
  });
});
