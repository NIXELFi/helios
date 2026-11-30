import { beforeEach, describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { SupabaseAuthProvider } from "@helios/auth";
import type { Vault } from "../types";
import { NO_TEAM_RULES, useMyLeaveOut, useSetTeamLeaveOut, useTeamLeaveOut } from "../useLeaveOut";

const VAULT: Vault = { id: "v1", name: "V", created_at: "x", created_by: "u1" };

/** One vault row; `write` says what an UPDATE answers. */
function client(row: Record<string, unknown>, write: "ok" | "filtered" = "ok", readError: { code: string; message: string } | null = null) {
  const updates: unknown[] = [];
  const c = {
    auth: { getSession: async () => ({ data: { session: null }, error: null }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
    from: () => ({
      select: () => ({ eq: async () => ({ data: readError ? null : [row], error: readError }) }),
      update: (patch: Record<string, unknown>) => {
        updates.push(patch);
        return { eq: () => ({ select: async () => (write === "ok" ? { data: [{ ...row, ...patch }], error: null } : { data: [], error: null }) }) };
      },
    }),
  } as unknown as ComponentProps<typeof SupabaseAuthProvider>["client"];
  return { updates, wrapper: ({ children }: { children: ReactNode }) => <SupabaseAuthProvider client={c}>{children}</SupabaseAuthProvider> };
}

beforeEach(() => localStorage.clear());

describe("useMyLeaveOut", () => {
  it("keeps one vault's rules apart from another's and tells every reader", () => {
    const a = renderHook(() => useMyLeaveOut("v1"));
    const b = renderHook(() => useMyLeaveOut("v1"));
    const other = renderHook(() => useMyLeaveOut("v2"));
    act(() => a.result.current.setMine("ext", "csv", true));
    expect(b.result.current.mine.exts).toEqual(["csv"]);
    expect(other.result.current.mine.exts).toEqual([]);
    act(() => b.result.current.setMine("ext", "csv", false));
    expect(a.result.current.mine.exts).toEqual([]);
  });
  it("broken storage is no rule, not a crash", () => {
    localStorage.setItem("helios.vault.leaveOut", "{nope");
    expect(renderHook(() => useMyLeaveOut("v1")).result.current.mine).toEqual({ folders: [], exts: [] });
  });
});

describe("useTeamLeaveOut", () => {
  it("a refetched vault with the same rules is the same value (a new one would restart a running sync)", () => {
    const { result, rerender } = renderHook(({ v }) => useTeamLeaveOut(v), { initialProps: { v: { ...VAULT, leave_out: { folders: [], exts: ["csv"] } } } });
    const first = result.current.team;
    rerender({ v: { ...VAULT, leave_out: { folders: [], exts: ["csv"] } } });
    expect(result.current.team).toBe(first);
  });
  it("a server without the column is not known", () => {
    expect(renderHook(() => useTeamLeaveOut(VAULT)).result.current.known).toBe(false);
    expect(renderHook(() => useTeamLeaveOut({ ...VAULT, leave_out: {} })).result.current.known).toBe(true);
  });
});

describe("useSetTeamLeaveOut", () => {
  const set = async (c: ReturnType<typeof client>) => {
    const h = renderHook(() => useSetTeamLeaveOut(), { wrapper: c.wrapper });
    let ok = true;
    await act(async () => { ok = await h.result.current.run("v1", "ext", "csv", true); });
    return { ok, error: h.result.current.error };
  };
  it("adds its one rule to what the server has now", async () => {
    const c = client({ id: "v1", leave_out: { folders: ["f1"], exts: ["bin"] } });
    expect((await set(c)).ok).toBe(true);
    expect(c.updates).toEqual([{ leave_out: { folders: ["f1"], exts: ["bin", "csv"] } }]);
  });
  it("a write the server filtered out is an error, never a success", async () => {
    const r = await set(client({ id: "v1", leave_out: {} }, "filtered"));
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/permission/);
  });
  it("without the column it writes nothing and says so", async () => {
    const c = client({}, "ok", { code: "42703", message: "column vaults.leave_out does not exist" });
    expect(await set(c)).toEqual({ ok: false, error: NO_TEAM_RULES });
    expect(c.updates).toEqual([]);
  });
});
