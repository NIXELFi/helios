import { describe, it, expect, vi } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { SupabaseAuthProvider } from "@helios/auth";
import { useVaultUsers } from "../../src/modules/vault/data/useVaultUsers";
import type { ReactNode } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

// The RPC returns a different payload on each call (call 0, call 1, …) so we
// can tell the initial load from a refetch.
function mockClient(responses: Array<{ data: any; error: any }>): SupabaseClient {
  let call = 0;
  return {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: { user: { id: "u1" } } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
    rpc: vi.fn().mockImplementation(() => {
      const r = responses[Math.min(call, responses.length - 1)];
      call += 1;
      return Promise.resolve(r);
    }),
  } as any;
}

const wrap = (c: SupabaseClient) =>
  ({ children }: { children: ReactNode }) =>
    <SupabaseAuthProvider client={c}>{children}</SupabaseAuthProvider>;

const row = (id: string, role: string) => ({
  user_id: id,
  email: `${id}@x.com`,
  display_name: id,
  subteam: null,
  role,
  granted_at: null,
  created_at: "x",
});

describe("useVaultUsers", () => {
  it("loads users via the admin RPC", async () => {
    const c = mockClient([{ data: [row("a", "admin")], error: null }]);
    const { result } = renderHook(() => useVaultUsers(), { wrapper: wrap(c) });
    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data).toHaveLength(1);
    expect(result.current.error).toBeNull();
  });

  it("surfaces RPC errors (non-admin caller)", async () => {
    const c = mockClient([{ data: null, error: { message: "not an admin" } }]);
    const { result } = renderHook(() => useVaultUsers(), { wrapper: wrap(c) });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error?.message).toBe("not an admin");
    expect(result.current.data).toBeNull();
  });

  it("keeps prior data visible during a background refetch — no loading flash (H4)", async () => {
    // Repro of the 2026-05-29 audit H4: refetch() set loading=true and blanked
    // the whole table after every mutation. A background refetch (data already
    // present) must keep loading=false and keep showing the old rows until the
    // new ones arrive. Only the initial load (data===null) presents as loading.
    let resolveRefetch: (v: any) => void = () => {};
    const c = {
      auth: {
        getSession: vi.fn().mockResolvedValue({ data: { session: { user: { id: "u1" } } }, error: null }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      },
      rpc: vi
        .fn()
        // initial load resolves immediately
        .mockResolvedValueOnce({ data: [row("a", "admin")], error: null })
        // refetch is held open so we can observe the in-between state
        .mockImplementationOnce(() => new Promise((res) => { resolveRefetch = res; })),
    } as any as SupabaseClient;

    const { result } = renderHook(() => useVaultUsers(), { wrapper: wrap(c) });
    await waitFor(() => expect(result.current.data).toHaveLength(1));
    expect(result.current.loading).toBe(false);

    // Trigger a background refetch.
    act(() => { result.current.refetch(); });

    // While the refetch is in flight, the prior rows must remain and loading
    // must stay false (no blank-table flash).
    expect(result.current.loading).toBe(false);
    expect(result.current.data).toHaveLength(1);
    expect(result.current.data?.[0]?.user_id).toBe("a");

    // Let the refetch land with new rows.
    await act(async () => {
      resolveRefetch({ data: [row("a", "admin"), row("b", "editor")], error: null });
    });
    await waitFor(() => expect(result.current.data).toHaveLength(2));
    expect(result.current.loading).toBe(false);
  });
});

// Every member's Vault used to ask for two admin-only lists on each open and be
// refused: nearly all of the 'not authorized' errors in the database log.
describe("useVaultUsers: only an admin asks", () => {
  function client(adminHere: boolean) {
    const asked: string[] = [];
    const c = {
      auth: {
        getSession: vi.fn().mockResolvedValue({ data: { session: { user: { id: "u1" } } }, error: null }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      },
      rpc: (name: string) => {
        asked.push(name);
        if (name === "pdm_is_admin_in") return Promise.resolve({ data: adminHere, error: null });
        if (name === "pdm_list_vault_roles") {
          return adminHere
            ? Promise.resolve({ data: [row("a", "editor")], error: null })
            : Promise.resolve({ data: null, error: { code: "42501", message: "not authorized" } });
        }
        return Promise.resolve({ data: null, error: { code: "42501", message: "not authorized" } });
      },
    } as any;
    return { c, asked };
  }
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });

  it("null (the vault is not known yet) asks nothing: it used to ask for the GLOBAL list", async () => {
    const { c, asked } = client(false);
    const { result } = renderHook(() => useVaultUsers(null), { wrapper: wrap(c) });
    await settle();
    expect(asked).toEqual([]);
    expect(result.current.data).toBeNull();
    expect(result.current.loading).toBe(false);
  });

  it("a member who is not an admin of the vault never asks for its list", async () => {
    const { c, asked } = client(false);
    const { result } = renderHook(() => useVaultUsers("v1"), { wrapper: wrap(c) });
    await settle();
    expect(asked).not.toContain("pdm_list_vault_roles");
    expect(asked).not.toContain("pdm_admin_list_users");
    expect(result.current.data).toBeNull();
    expect(result.current.error).toBeNull();
  });

  it("an admin of the vault still gets the list", async () => {
    const { c, asked } = client(true);
    const { result } = renderHook(() => useVaultUsers("v1"), { wrapper: wrap(c) });
    await waitFor(() => expect(result.current.data).toHaveLength(1));
    expect(asked.filter((n) => n === "pdm_list_vault_roles")).toHaveLength(1);
  });

  it("a caller that already knows passes it, and no second question is asked", async () => {
    const { c, asked } = client(true);
    const { result, rerender } = renderHook((p: { on: boolean }) => useVaultUsers("v1", { enabled: p.on }), { wrapper: wrap(c), initialProps: { on: false } });
    await settle();
    expect(asked).toEqual([]);
    rerender({ on: true });
    await waitFor(() => expect(result.current.data).toHaveLength(1));
    expect(asked).toEqual(["pdm_list_vault_roles"]);
  });

  it("the same permission asked by several callers at once is one request", async () => {
    const { c, asked } = client(true);
    renderHook(() => [useVaultUsers("v1"), useVaultUsers("v1"), useVaultUsers("v1")], { wrapper: wrap(c) });
    await settle();
    expect(asked.filter((n) => n === "pdm_is_admin_in")).toHaveLength(1);
  });
});
