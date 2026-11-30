import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";

let answer: () => Promise<{ data: unknown; error: unknown }>;
const client = { schema: () => ({ rpc: (fn: string) => (fn === "is_org_member" ? answer() : Promise.resolve({ data: [], error: null })) }) };
const user = { id: "u1" };
vi.mock("@helios/auth", () => ({ useSupabaseClientOrNull: () => client, useUser: () => user }));

import { useOrgAccess } from "../useOrgAccess";

afterEach(cleanup);

describe("useOrgAccess", () => {
  it("a recheck keeps the last answer: waiting is never briefly allowed", async () => {
    answer = () => Promise.resolve({ data: false, error: null });
    const { result } = renderHook(() => useOrgAccess());
    await waitFor(() => expect(result.current.member).toBe(false));
    const seen: (boolean | null)[] = [];
    let settle!: (v: { data: unknown; error: unknown }) => void;
    answer = () => new Promise((r) => (settle = r));
    act(() => result.current.recheck());
    seen.push(result.current.member);
    expect(result.current.checking).toBe(true);
    await act(async () => settle({ data: null, error: { message: "offline" } }));
    seen.push(result.current.member);
    expect(seen).toEqual([false, false]);
    expect(result.current.checking).toBe(false);
  });
});
