import { beforeEach, describe, expect, test } from "vitest";
import type { SupabaseClient } from "@helios/auth";
import type { TaskComment, TaskRow } from "@helios/pm-ui";
import { usePmStore } from "@pm/lib/pmStore";
import { MAYBE_SENT, comment, removeComment, setRights } from "../actions";
import { resetProjectsUi, useUi } from "../state";

/** The server: what is in the table, and what the next inserts do. `lost`: it lands, the answer does not. */
let rows: { id: string; body: string }[] = [];
let inserts: { id: string; body: string }[] = [];
let mode: ("ok" | "lost" | "down" | "refuse")[] = [];
let reads = true;
const client = { schema: () => ({
  rpc: () => Promise.resolve({ data: null, error: null }),
  from: () => {
    let id = "", del = false;
    const chain: Record<string, unknown> = {
      select: () => chain, eq: (_: string, v: string) => ((id = v), chain), delete: () => ((del = true), chain),
      maybeSingle: async () => (reads ? { data: rows.find((r) => r.id === id) ?? null, error: null } : { data: null, error: { message: "Failed to fetch" } }),
      then: (f: (v: unknown) => unknown) => { if (del) rows = rows.filter((r) => r.id !== id); return Promise.resolve({ data: [{ id }], error: null }).then(f); },
      insert: async (c: { id: string; body: string }) => {
        inserts.push({ id: c.id, body: c.body });
        const m = mode.shift() ?? "ok";
        if (m === "down") return { error: { message: "Failed to fetch" } };
        if (m === "refuse") return { error: { message: "violates row-level security" } };
        if (rows.some((r) => r.id === c.id)) return { error: { message: "duplicate key value violates unique constraint" } };
        rows.push({ id: c.id, body: c.body });
        return m === "lost" ? { error: { message: "Failed to fetch" } } : { error: null };
      },
    };
    return chain;
  },
}) } as unknown as SupabaseClient;
const task = { id: "t", project_id: "p", subteam_id: "s", title: "Upright", status: "not_started", owners: [], subteams: [], owner_id: null } as unknown as TaskRow;
const C = { id: "c1", task_id: "t", author_id: "me", body: "Old", kind: "general", created_at: "2026-11-29T10:00:00Z" } as TaskComment;
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); };

beforeEach(() => {
  rows = [{ id: "c1", body: "Old" }]; inserts = []; mode = []; reads = true;
  localStorage.clear();
  resetProjectsUi();
  setRights({ me: "me", role: "engineer", can: () => false, canAnywhere: () => false, checking: false });
  const data = { tasks: [task], subteams: [], subsystems: [], users: [], dependencies: [], milestones: [], pages: [], blocks: [], activity: [], vendors: [], comments: [C], links: [], buildRecords: [], events: [], hiddenSubteams: [] };
  usePmStore.getState().clearWorkspace();
  usePmStore.getState().hydrate({ projects: [{ id: "p", name: "SDM27", description: null }], projectData: { p: data }, activeProjectId: "p", currentUserId: "me", baselineOrg: { subteams: [], subsystems: [], users: [] }, client, roles: { p: "engineer" } } as never);
});

describe("a comment with no answer", () => {
  test("that landed is not posted twice", async () => {
    mode = ["lost"];
    expect(await comment("t", "Ship it")).toBe(MAYBE_SENT);
    expect(await comment("t", "Ship it")).toBeNull();
    expect(inserts).toHaveLength(1);
    expect(rows.filter((r) => r.body === "Ship it")).toHaveLength(1);
  });
  test("that did not land goes again under the same id, also when it lands in between", async () => {
    mode = ["down", "ok"];
    expect(await comment("t", "Ship it")).toBe(MAYBE_SENT);
    const id = inserts[0]!.id;
    expect(await comment("t", "Ship it")).toBeNull();
    expect(inserts.map((x) => x.id)).toEqual([id, id]);
    // the key answers when the look said nothing yet
    mode = ["lost"];
    await comment("t", "More");
    reads = false;
    expect(await comment("t", "More")).toBe(MAYBE_SENT);
    reads = true;
    expect(await comment("t", "More")).toBeNull();
    expect(rows.filter((r) => r.body === "More")).toHaveLength(1);
  });
  test("words changed after a try that landed are kept, not called posted", async () => {
    mode = ["lost"];
    await comment("t", "Ship it");
    expect(await comment("t", "Ship it today")).toMatch(/first try did arrive/);
    expect(inserts).toHaveLength(1);
    // now it is a new one
    expect(await comment("t", "Ship it today")).toBeNull();
    expect(inserts).toHaveLength(2);
  });
  test("a refusal is final: the next one is a new comment", async () => {
    mode = ["refuse"];
    expect(await comment("t", "a")).toMatch(/permission/);
    await comment("t", "a");
    expect(inserts[0]!.id).not.toBe(inserts[1]!.id);
  });
});

test("a removed comment comes back only after the line that says who is told", async () => {
  removeComment("c1");
  await flush();
  expect(useUi.getState().note!.action!.label).toBe("Put it back...");
  useUi.getState().note!.action!.run();
  await flush();
  expect(inserts).toEqual([]);
  expect(useUi.getState().reach!.commit).toBe("Put it back");
  await useUi.getState().reach!.run("");
  expect(inserts.map((x) => x.id)).toEqual(["c1"]);
  expect(String(useUi.getState().note!.text)).toBe("The comment is back.");
});
