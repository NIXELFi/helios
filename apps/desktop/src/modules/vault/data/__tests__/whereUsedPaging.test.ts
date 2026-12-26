import { renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { fetchWhereUsed, useContains, useWhereUsed } from "../useReferences";

const client = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock("@helios/auth", () => ({ useSupabaseClient: () => client }));

it("clears assembly children and distinguishes a failed lookup from missing parts", async () => {
  const refs = [{ child_path_hint: "part", child_file_id: "p", child_version_id: "v" }];
  let fail = false;
  client.from.mockImplementation(() => ({
    select: () => ({
      eq: () => ({ data: refs, order() { return this; }, range: (start: number) => ({ data: refs.slice(start) }) }),
      in: () => ({ is() { return this; }, ...(fail ? { error: { message: "offline" } } : { data: [{ id: "p", name: "Part" }] }) }),
    }),
  }));
  const hook = renderHook((id: string) => useContains(id), { initialProps: "first" });
  await waitFor(() => expect(hook.result.current.data?.[0]?.resolved).toBe(true));
  fail = true;
  hook.rerender("second");
  expect(hook.result.current.data).toBeNull();
  await waitFor(() => expect(hook.result.current.error?.message).toBe("offline"));
  expect(hook.result.current.data).toBeNull();
  hook.unmount();
});

function install(count: number, fail = false) {
  const refs = Array.from({ length: count }, (_, i) => ({ parent_version_id: String(i).padStart(5, "0") }));
  const latest = refs[count - 1]!.parent_version_id;
  client.from.mockImplementation((table: string) => ({
    select: () => ({
      eq: (_: string, id: string) => ({
        data: refs.slice(0, 1000),
        order() { return this; },
        range(start: number, end: number) {
          if (id === "slow") return new Promise(() => {});
          if (fail && start) return { error: { message: "offline" } };
          return { data: refs.slice(start, end + 1) };
        },
      }),
      in: (_: string, ids: string[]) => ({ data: table === "versions"
        ? ids.map((id) => ({ id, file_id: "a" }))
        : [{ id: "a", name: "Frame", latest_version_id: latest, deleted_at: null }] }),
    }),
  }));
}

it("finds a live assembly beyond the first 1,000 historical references", async () => {
  install(1001);
  expect(await fetchWhereUsed(client as never, "part")).toMatchObject([{ parentName: "Frame" }]);
});

it("does not report unused when a later page fails", async () => {
  install(1001, true);
  await expect(fetchWhereUsed(client as never, "part")).rejects.toThrow("offline");
});

it("hides the previous part's assemblies while the next lookup is pending", async () => {
  install(1);
  const hook = renderHook((id: string) => useWhereUsed(id), { initialProps: "part" });
  await waitFor(() => expect(hook.result.current.data).toHaveLength(1));
  hook.rerender("slow");
  expect(hook.result.current.data).toBeNull();
  expect(hook.result.current.loading).toBe(true);
  hook.unmount();
});
