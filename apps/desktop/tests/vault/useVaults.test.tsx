import { describe, it, expect, vi } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { SupabaseAuthProvider } from "@helios/auth";
import { useVaults, notifyVaultsChanged, FOCUS_MIN_MS, RETRY_MS } from "../../src/modules/vault/data/useVaults";
import type { ReactNode } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

function mockClient(rows: any[], error: any = null): SupabaseClient {
  return {
    auth: {
      getSession: vi.fn().mockResolvedValue({
        data: { session: { user: { id: "u1" } } },
        error: null,
      }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
    from: (table: string) => ({
      select: () => Promise.resolve({ data: rows, error }),
    }),
  } as any;
}

function makeWrapper(client: SupabaseClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <SupabaseAuthProvider client={client}>{children}</SupabaseAuthProvider>;
  };
}

describe("useVaults", () => {
  it("returns vaults after the query resolves", async () => {
    const rows = [{ id: "v1", name: "sdm26", created_at: "2026-01-01", created_by: "u1" }];
    const { result } = renderHook(() => useVaults(), {
      wrapper: makeWrapper(mockClient(rows)),
    });
    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data).toEqual(rows);
    expect(result.current.error).toBeNull();
  });

  it("surfaces errors", async () => {
    const { result } = renderHook(() => useVaults(), {
      wrapper: makeWrapper(mockClient([], new Error("RLS blocked"))),
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data).toBeNull();
    expect(result.current.error?.message).toBe("RLS blocked");
  });

  // One list per window. Each caller used to fetch for itself on every focus:
  // about five requests per alt-tab back from SOLIDWORKS, 14,000 a day.
  describe("shared by every caller", () => {
    const ROWS = [{ id: "v1", name: "sdm27", created_at: "2026-01-01", created_by: "u1", archived: false }];
    function counting(answer: () => { data: any; error: any }) {
      const c = mockClient([]);
      const selects = vi.fn(() => Promise.resolve(answer()));
      (c as any).from = () => ({ select: selects });
      return { c, selects };
    }
    const useFive = () => [useVaults(), useVaults(), useVaults(), useVaults(), useVaults()];

    it("five callers and a focus are one request, and focus asks at most once a minute", async () => {
      const { c, selects } = counting(() => ({ data: ROWS.map((r) => ({ ...r })), error: null }));
      const { result } = renderHook(useFive, { wrapper: makeWrapper(c) });
      await waitFor(() => expect(result.current.every((r) => r.data?.length === 1)).toBe(true));
      const afterLoad = selects.mock.calls.length;
      const now = vi.spyOn(Date, "now");
      try {
        const t0 = 1_800_000_000_000;
        now.mockReturnValue(t0);
        await act(async () => { window.dispatchEvent(new Event("focus")); });
        expect(selects.mock.calls.length).toBe(afterLoad + 1);
        // Alt-tabbing back and forth inside the minute asks nothing.
        now.mockReturnValue(t0 + FOCUS_MIN_MS - 1);
        await act(async () => { window.dispatchEvent(new Event("focus")); window.dispatchEvent(new Event("focus")); });
        expect(selects.mock.calls.length).toBe(afterLoad + 1);
        now.mockReturnValue(t0 + FOCUS_MIN_MS);
        await act(async () => { window.dispatchEvent(new Event("focus")); });
        expect(selects.mock.calls.length).toBe(afterLoad + 2);
        // A vault changed in this window: asked at once, whatever the focus throttle says.
        await act(async () => { notifyVaultsChanged(); });
        expect(selects.mock.calls.length).toBe(afterLoad + 3);
      } finally {
        now.mockRestore();
      }
    });

    it("an answer with the same rows keeps the same array, so nobody re-renders", async () => {
      const { c } = counting(() => ({ data: ROWS.map((r) => ({ ...r })), error: null }));
      let renders = 0;
      const { result } = renderHook(() => { renders++; return useVaults(); }, { wrapper: makeWrapper(c) });
      await waitFor(() => expect(result.current.data?.length).toBe(1));
      const first = result.current.data;
      const before = renders;
      await act(async () => { result.current.refetch(); });
      await act(async () => { await Promise.resolve(); });
      expect(result.current.data).toBe(first);
      expect(result.current.loading).toBe(false);
      expect(renders).toBe(before);
    });

    it("a request that hangs is not waited for for ever", async () => {
      const c = mockClient([]);
      let n = 0;
      (c as any).from = () => ({ select: () => (++n === 1 ? new Promise(() => {}) : Promise.resolve({ data: ROWS, error: null })) });
      const { result } = renderHook(() => useVaults(), { wrapper: makeWrapper(c) });
      const now = vi.spyOn(Date, "now");
      try {
        now.mockReturnValue(new Date().getTime() + RETRY_MS + 1);
        await act(async () => { window.dispatchEvent(new Event("online")); });
        expect(result.current.data?.length).toBe(1);
      } finally {
        now.mockRestore();
      }
    });

    it("a failed read keeps the last list and is asked again on its own", async () => {
      let fail = false;
      const { c, selects } = counting(() => (fail ? { data: null, error: new Error("offline") } : { data: ROWS, error: null }));
      const { result } = renderHook(() => useVaults(), { wrapper: makeWrapper(c) });
      await waitFor(() => expect(result.current.data?.length).toBe(1));
      vi.useFakeTimers();
      try {
        fail = true;
        await act(async () => { result.current.refetch(); await Promise.resolve(); });
        expect(result.current.error?.message).toBe("offline");
        expect(result.current.data?.length).toBe(1);
        const n = selects.mock.calls.length;
        fail = false;
        await act(async () => { vi.advanceTimersByTime(RETRY_MS); await Promise.resolve(); });
        expect(selects.mock.calls.length).toBe(n + 1);
        expect(result.current.error).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it("another person signing in never sees the last person's list, not even while theirs loads", async () => {
      let who = "u1";
      let announce: (event: string, session: unknown) => void = () => {};
      const lists: Record<string, any[]> = { u1: ROWS, u2: [{ ...ROWS[0], id: "v9", name: "other" }] };
      let release: (() => void) | null = null;
      const c = {
        auth: {
          getSession: vi.fn().mockResolvedValue({ data: { session: { user: { id: "u1" } } }, error: null }),
          onAuthStateChange: (cb: (event: string, session: unknown) => void) => { announce = cb; return { data: { subscription: { unsubscribe: () => {} } } }; },
        },
        from: () => ({
          select: () => {
            const rows = lists[who];
            if (who === "u1") return Promise.resolve({ data: rows, error: null });
            return new Promise((resolve) => { release = () => resolve({ data: rows, error: null }); });
          },
        }),
      } as any;
      const { result } = renderHook(() => useVaults(), { wrapper: makeWrapper(c) });
      await waitFor(() => expect(result.current.data?.[0]?.id).toBe("v1"));
      who = "u2";
      await act(async () => { announce("SIGNED_IN", { user: { id: "u2" } }); });
      // u2's list is still on its way: u1's is gone already.
      expect(result.current.data).toBeNull();
      expect(result.current.loading).toBe(true);
      await act(async () => { release!(); });
      expect(result.current.data?.[0]?.id).toBe("v9");
    });
  });
});
