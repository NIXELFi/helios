// A read under way is never thrown away for a newer request: one trailing read
// follows it, and a read that hangs holds nobody up.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

type Page = { data: unknown[]; error: null | { message: string } };
let pending: ((v: Page) => void)[] = [];
const client = {
  from: () => {
    const q: any = { select: () => q, is: () => q, order: () => q, range: (from: number) => (from > 0 ? Promise.resolve({ data: [], error: null }) : new Promise<Page>((r) => pending.push(r))) };
    return q;
  },
};
vi.mock("@helios/auth", () => ({ useSupabaseClient: () => client }));

import { useLocks, lockReadsBegun, LOCKS_COALESCE_MS, LOCKS_HUNG_MS } from "../useLocks";

const row = (id: string) => ({ id, file_id: id, user_id: "u", acquired_at: "t", released_at: null, force_released_by: null });
beforeEach(() => { vi.useFakeTimers(); pending = []; });
afterEach(() => vi.useRealTimers());
const tick = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe("useLocks under a stream of events", () => {
  it("lands the read it began and then reads once more", async () => {
    const { result } = renderHook(() => useLocks({ overlay: false }));
    await tick();
    expect(pending).toHaveLength(1);
    for (let i = 0; i < 12; i++) {
      act(() => result.current.refetch());
      await tick(LOCKS_COALESCE_MS);
    }
    expect(pending).toHaveLength(1); // still the first one
    const mark = lockReadsBegun();
    await act(async () => { pending[0]!({ data: [row("a")], error: null }); await Promise.resolve(); });
    await tick();
    expect(result.current.data).toHaveLength(1);
    expect(result.current.asOf).toBe(mark);
    expect(pending).toHaveLength(2); // the trailing one
    await act(async () => { pending[1]!({ data: [row("a"), row("b")], error: null }); await Promise.resolve(); });
    await tick();
    expect(result.current.data).toHaveLength(2);
    expect(result.current.asOf).toBe(mark + 1);
    expect(result.current.loading).toBe(false);
  });
  it("goes around one that hangs, and its late answer replaces nothing", async () => {
    const { result } = renderHook(() => useLocks({ overlay: false }));
    await tick();
    act(() => result.current.refetch());
    await tick(LOCKS_HUNG_MS + 50);
    expect(pending).toHaveLength(2);
    await act(async () => { pending[1]!({ data: [row("a"), row("b")], error: null }); await Promise.resolve(); });
    await tick();
    expect(result.current.data).toHaveLength(2);
    await act(async () => { pending[0]!({ data: [], error: null }); await Promise.resolve(); });
    await tick();
    expect(result.current.data).toHaveLength(2);
    expect(result.current.loading).toBe(false);
  });
});
