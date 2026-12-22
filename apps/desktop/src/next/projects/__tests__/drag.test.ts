import { beforeEach, describe, expect, test, vi } from "vitest";
import type { SupabaseClient } from "@helios/auth";
import type { TaskRow, User } from "@helios/pm-ui";
import { usePmStore } from "@pm/lib/pmStore";
import { setDates, setRights, setStatus, undoPm } from "../actions";
import { resetProjectsUi, useUi } from "../state";
import { dropWhy } from "../views/CalendarChips";
import { boardDropWhy } from "../views/Board";

const SUS = { id: "sus", name: "Suspension", code: "SUS", slug: "sus", color: null };
const U = (id: string): User => ({ id, name: `${id} Person`, email: null });
const T = (id: string, owner: string | null, over: Partial<TaskRow> = {}): TaskRow => ({
  id, project_id: "p", subteam_id: "sus", subsystem_id: null, parent_task_id: null, title: `Task ${id}`, description: null, type: "general", status: "not_started", priority: "medium",
  owner_id: owner, start_date: "2026-12-01", due_date: "2026-12-04", estimate_days: null, mrl: null, on_critical_path: false, created_by: null, subteam: SUS, subteams: [SUS], subsystem: null,
  owner: owner ? U(owner) : null, owners: owner ? [U(owner)] : [], ...over,
});
interface Write { table: string; op: string; payload?: unknown }
function client(fail: string | null = null) {
  const writes: Write[] = [];
  const tbl = (table: string) => {
    const start = (op: string, payload?: unknown) => {
      let ids: unknown[] | null = null;
      const chain: Record<string, unknown> = {
        eq: () => chain, in: (_c: string, v: unknown[]) => ((ids = v), chain), select: () => chain,
        then: (f: (v: unknown) => unknown) => {
          writes.push({ table, op, payload });
          return Promise.resolve(fail ? { data: null, error: { message: fail } } : { data: (ids ?? [1]).map(() => ({ id: "x" })), error: null }).then(f);
        },
      };
      return chain;
    };
    return { insert: (p: unknown) => start("insert", p), update: (p: unknown) => start("update", p), delete: () => start("delete") };
  };
  return { c: { schema: () => ({ from: tbl, rpc: () => Promise.resolve({ data: null, error: null }) }) } as unknown as SupabaseClient, writes };
}
function hydrate(c: SupabaseClient, tasks: TaskRow[]) {
  const data = { tasks, subteams: [SUS], subsystems: [], users: ["me", "luca", "wren"].map(U), dependencies: [], milestones: [], pages: [], blocks: [], activity: [], vendors: [], comments: [], links: [], buildRecords: [], events: [], hiddenSubteams: [] };
  usePmStore.getState().clearWorkspace();
  usePmStore.getState().hydrate({ projects: [{ id: "p", name: "SDM27", description: null }], projectData: { p: data }, activeProjectId: "p", currentUserId: "me", baselineOrg: { subteams: [SUS], subsystems: [], users: data.users }, client: c, roles: { p: "engineer" } });
}
const task = (id: string) => usePmStore.getState().tasks.find((t) => t.id === id)!;
const flush = () => new Promise((r) => setTimeout(r, 0));
beforeEach(() => {
  resetProjectsUi();
  vi.restoreAllMocks();
  setRights({ me: "me", role: "engineer", can: () => false, canAnywhere: () => false, checking: false });
});

describe("calendar chip drag rules", () => {
  const t = { start_date: "2026-12-02", due_date: "2026-12-09" };
  test("a start cannot pass its due day, a due day cannot go before its start", () => {
    expect(dropWhy(t, "start", "2026-12-10", false)).toMatch(/after it is due/);
    expect(dropWhy(t, "start", "2026-12-09", false)).toBeNull();
    expect(dropWhy(t, "due", "2026-12-01", false)).toMatch(/before it starts/);
    expect(dropWhy(t, "due", "2026-12-02", false)).toBeNull();
  });
  test("another subteam's task does not move, whatever the day", () => {
    expect(dropWhy(t, "due", "2026-12-20", true)).toMatch(/another subteam/);
  });
  test("a task with only one date can go anywhere with it", () => {
    expect(dropWhy({ start_date: null, due_date: "2026-12-09" }, "due", "2026-11-01", false)).toBeNull();
    expect(dropWhy({ start_date: "2026-12-02", due_date: null }, "start", "2027-02-01", false)).toBeNull();
  });
});

describe("board drop rules", () => {
  test("a column with nothing to set takes no drop, and says why", () => {
    expect(boardDropWhy({ set: undefined }, ["a"], "milestone", new Set())).toMatch(/due date/);
    expect(boardDropWhy({ set: undefined }, ["a"], "person", new Set())).toMatch(/cannot be dropped/);
  });
  test("another subteam's card moves by status only", () => {
    expect(boardDropWhy({ set: { status: "done" } }, ["a"], "status", new Set(["a"]))).toBeNull();
    expect(boardDropWhy({ set: { owner_id: "me" } }, ["a"], "person", new Set(["a"]))).toMatch(/another subteam/);
  });
  test("a card goes to a subsystem of its own subteam, or one shared with it, and to none", () => {
    const fits = (_id: string, sub: string) => sub === "own" || sub === "shared";
    const why = (sub: string | null) => boardDropWhy({ set: { subsystem_id: sub } }, ["a"], "subsystem", new Set(), fits);
    expect([why("own"), why("shared"), why(null)]).toEqual([null, null, null]);
    expect(why("foreign")).toBe("That subsystem belongs to another subteam.");
  });
});

describe("a drop is a change like any other", () => {
  test("a chip dropped on a day of my own task is saved with Undo, and Undo puts it back", async () => {
    const { c, writes } = client();
    hydrate(c, [T("a", "me")]);
    setDates(task("a"), "2026-12-01", "2026-12-08");
    await flush();
    expect(writes.map((w) => w.payload)).toEqual([{ due_date: "2026-12-08" }]);
    expect(task("a").due_date).toBe("2026-12-08");
    undoPm();
    await flush();
    expect(task("a").due_date).toBe("2026-12-04");
  });
  test("dropped on someone else's task it waits for a yes: nothing is written, Cancel puts it back", async () => {
    const { c, writes } = client();
    hydrate(c, [T("a", "luca")]);
    setDates(task("a"), "2026-12-01", "2026-12-08");
    await flush();
    expect(writes).toEqual([]);
    expect(useUi.getState().reach).not.toBeNull();
    expect(task("a").due_date).toBe("2026-12-04");
    useUi.getState().closeReach();
    expect(writes).toEqual([]);
    expect(useUi.getState().trial).toBeNull();
  });
  test("a card dropped on another status: mine at once, someone else's asks first", async () => {
    const { c, writes } = client();
    hydrate(c, [T("a", "me"), T("b", "luca")]);
    setStatus([task("a")], "in_progress");
    await flush();
    expect(writes.map((w) => w.payload)).toEqual([{ status: "in_progress" }]);
    setStatus([task("b")], "done");
    await flush();
    expect(writes).toHaveLength(1);
    expect(useUi.getState().reach?.commit).toMatch(/done/i);
  });
  test("a viewer's drop is refused in words, with nothing written", async () => {
    const { c, writes } = client();
    hydrate(c, [T("a", "me")]);
    setRights({ me: "me", role: "viewer", can: () => false, canAnywhere: () => false, checking: false });
    setDates(task("a"), "2026-12-01", "2026-12-08");
    setStatus([task("a")], "done");
    await flush();
    expect(writes).toEqual([]);
    expect(useUi.getState().note?.tone).toBe("error");
  });
});
