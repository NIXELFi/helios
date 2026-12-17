import { beforeEach, describe, expect, test, vi } from "vitest";
import type { SupabaseClient } from "@helios/auth";
import type { TaskRow } from "@helios/pm-ui";
import { usePmStore, withoutStep } from "../pmStore";

// BUGS-pm B2, B7, B8, B9, B13: what a failed or undone write may and may not take back.
const ST = { id: "st", name: "Aero", code: "AE", slug: "aero", color: null };
const T = (id: string, over: Partial<TaskRow> = {}): TaskRow => ({
  id, project_id: "p", subteam_id: "st", subsystem_id: null, parent_task_id: null, title: `task ${id}`, description: null, type: "general", status: "not_started", priority: "medium", owner_id: null,
  start_date: null, due_date: null, estimate_days: null, mrl: null, on_critical_path: false, created_by: null, subteam: ST, subteams: [ST], subsystem: null, owner: null, owners: [], ...over,
});
type Answer = { ok: true } | { error: string };
function scripted(answers: Promise<Answer>[]) {
  const writes: { table: string; op: string; payload?: unknown }[] = [];
  const tbl = (table: string) => {
    const start = (op: string, payload?: unknown) => {
      let ids: unknown[] = [1];
      const chain: Record<string, unknown> = {
        eq: () => chain, in: (_: string, v: unknown[]) => ((ids = v), chain), select: () => chain,
        then: (f: (v: unknown) => unknown, r: (e: unknown) => unknown) => {
          writes.push({ table, op, payload });
          return (answers.shift() ?? Promise.resolve<Answer>({ ok: true })).then((a) => ("ok" in a ? { data: ids.map(() => ({ id: 1 })), error: null } : { data: null, error: { message: a.error } })).then(f, r);
        },
      };
      return chain;
    };
    return { insert: (p: unknown) => start("insert", p), update: (p: unknown) => start("update", p), delete: () => start("delete") };
  };
  const rpc = async (name: string, payload: unknown) => {
    writes.push({ table: name, op: "rpc", payload });
    const answer = await answers.shift();
    return answer && "error" in answer ? { error: { message: answer.error } } : { data: true, error: null };
  };
  return { c: { schema: () => ({ from: tbl, rpc }) } as unknown as SupabaseClient, writes };
}
function hydrate(c: SupabaseClient, tasks: TaskRow[]) {
  usePmStore.getState().clearWorkspace();
  const d = { tasks, subteams: [ST], subsystems: [], users: [], dependencies: [], milestones: [], pages: [], blocks: [], activity: [], vendors: [], comments: [], links: [], buildRecords: [], events: [], hiddenSubteams: [] };
  usePmStore.getState().hydrate({ projects: [{ id: "p", name: "P", description: null }], projectData: { p: d }, activeProjectId: "p", currentUserId: "me", baselineOrg: { subteams: [ST], subsystems: [], users: [] }, client: c, roles: { p: "admin" } });
}
const S = () => usePmStore.getState();
const t = (id: string) => S().tasks.find((x) => x.id === id);
const later = () => {
  let done!: (a: Answer) => void;
  return { p: new Promise<Answer>((r) => (done = r)), done: (a: Answer) => done(a) };
};
const flush = () => new Promise((r) => setTimeout(r, 0));
beforeEach(() => S().clearWorkspace());

describe("a second try of something new", () => {
  const dup = Promise.resolve<Answer>({ error: "duplicate key value violates unique constraint" });
  test("the first one landed after all: the row gets what is in the form now, and what goes with it", async () => {
    const { c, writes } = scripted([dup]);
    hydrate(c, [T("1")]);
    expect(await S().addTask(T("new", { title: "Newer words" }), { prerequisiteIds: ["1"], again: true })).toBe(true);
    expect(writes.map((w) => [w.table, w.op])).toEqual([["tasks", "insert"], ["tasks", "update"], ["task_dependencies", "insert"]]);
    expect(writes[1]!.payload).toMatchObject({ id: "new", title: "Newer words" });
    expect(S().tasks.filter((x) => x.id === "new")).toHaveLength(1);
  });
  test("realtime brought it already: it is not on screen twice", async () => {
    const { c } = scripted([dup]);
    hydrate(c, [T("new")]);
    expect(await S().addTask(T("new"), { again: true })).toBe(true);
    expect(S().tasks).toHaveLength(1);
  });
  test("on a first try a duplicate is still refused", async () => {
    const { c } = scripted([dup]);
    hydrate(c, []);
    expect(await S().addTask(T("new"))).toBe(false);
    expect(S().tasks).toEqual([]);
  });
  test("a milestone and an event too", async () => {
    const { c, writes } = scripted([dup, Promise.resolve<Answer>({ ok: true }), dup]);
    hydrate(c, []);
    expect(await S().addMilestone({ id: "m", project_id: "p", name: "Review", target_date: "2026-12-15", type: "gate", description: null } as never, true)).toBe(true);
    expect(await S().addEvent({ id: "e", project_id: "p", title: "Meeting", date: "2026-12-01" } as never, true)).toBe(true);
    expect(writes.map((w) => w.op)).toEqual(["insert", "update", "insert", "update"]);
  });
});

describe("rollback", () => {
  test("takes back only its own row and column", async () => {
    const a = later();
    const { c } = scripted([a.p]);
    hydrate(c, [T("1"), T("2")]);
    const first = S().updateTask("1", { status: "done" });
    const second = S().updateTask("2", { status: "done" });
    await second;
    usePmStore.setState((s) => ({ tasks: s.tasks.map((x) => (x.id === "1" ? { ...x, title: "renamed by Luca" } : x)) }));
    a.done({ error: "nope" });
    expect(await first).toBe(false);
    expect([t("1")!.status, t("1")!.title, t("2")!.status]).toEqual(["not_started", "renamed by Luca", "done"]);
    expect(S().failedWrites["1"]).toContain("nope");
    expect(S().undoStack.map((x) => x.entries[0]!.id)).toEqual(["2"]);
  });
  test("a column someone changed since keeps their value", async () => {
    const a = later();
    const { c } = scripted([a.p]);
    hydrate(c, [T("1")]);
    const w = S().updateTask("1", { status: "done" });
    usePmStore.setState((s) => ({ tasks: s.tasks.map((x) => ({ ...x, status: "blocked" as const })) }));
    a.done({ error: "nope" });
    await w;
    expect(t("1")!.status).toBe("blocked");
  });
  test("the next write that saves clears the mark", async () => {
    const { c } = scripted([Promise.resolve({ error: "x" }), Promise.resolve({ ok: true })]);
    hydrate(c, [T("1")]);
    await S().updateTask("1", { priority: "high" });
    expect(S().failedWrites["1"]).toBeTruthy();
    expect(await S().updateTask("1", { priority: "high" })).toBe(true);
    expect(S().failedWrites).toEqual({});
  });
  test("three way: added, removed and changed rows", () => {
    const prev = [{ id: "a", v: 1 }, { id: "b", v: 1 }];
    const next = [{ id: "a", v: 2 }, { id: "c", v: 9 }];
    const cur = [{ id: "a", v: 2 }, { id: "c", v: 9 }, { id: "d", v: 5 }];
    expect(withoutStep(cur, prev, next)).toEqual([{ id: "a", v: 1 }, { id: "b", v: 1 }, { id: "d", v: 5 }]);
  });
});

describe("several statements", () => {
  test("an undo that half saves reloads instead of pretending", async () => {
    const { c } = scripted([Promise.resolve({ ok: true }), Promise.resolve({ ok: true }), Promise.resolve({ ok: true }), Promise.resolve({ error: "denied" })]);
    hydrate(c, [T("1", { status: "blocked" }), T("2")]);
    let reloads = 0;
    S().registerReloadWorkspace(async () => void reloads++);
    await S().applyTaskPatches([{ id: "1", patch: { status: "done" } }, { id: "2", patch: { status: "done", priority: "high" } }]);
    S().undo();
    await flush();
    await flush();
    expect(S().lastWriteError?.needsReload).toBe(true);
    expect(reloads).toBe(1);
  });
  test("different values, one command, one undo", async () => {
    const { c, writes } = scripted([]);
    hydrate(c, [T("1", { due_date: "2026-12-01" }), T("2", { due_date: "2026-12-02" })]);
    expect(await S().applyTaskPatches([{ id: "1", patch: { due_date: "2026-12-08" } }, { id: "2", patch: { due_date: "2026-12-09" } }])).toBe(true);
    expect(writes).toHaveLength(2);
    expect(S().undoStack).toHaveLength(1);
    expect(S().undo()).toEqual({ applied: 2, skipped: [] });
    await flush();
    expect([t("1")!.due_date, t("2")!.due_date]).toEqual(["2026-12-01", "2026-12-02"]);
  });
});

test("undo leaves a newer value alone and names it", async () => {
  const { c, writes } = scripted([]);
  hydrate(c, [T("1")]);
  await S().updateTask("1", { status: "done" });
  usePmStore.setState((s) => ({ tasks: s.tasks.map((x) => ({ ...x, status: "blocked" as const })) }));
  expect(S().undo()).toEqual({ applied: 0, skipped: [{ id: "1", title: "task 1" }] });
  expect(writes).toHaveLength(1);
  expect(S().redoStack).toEqual([]);
});

describe("delete", () => {
  test("takes the subtree, its comments and links with it on screen, and brings all of it back when refused", async () => {
    const a = later();
    const { c } = scripted([a.p]);
    hydrate(c, [T("1"), T("2", { parent_task_id: "1" }), T("3", { parent_task_id: "2" }), T("4")]);
    usePmStore.setState({ comments: [{ id: "c", task_id: "3", author_id: null, body: "x", created_at: "", kind: "general" }] });
    const w = S().deleteTask("1");
    expect(S().tasks.map((x) => x.id)).toEqual(["4"]);
    expect(S().comments).toEqual([]);
    a.done({ error: "no" });
    expect(await w).toBe(false);
    expect(S().tasks.map((x) => x.id).sort()).toEqual(["1", "2", "3", "4"]);
    expect(S().comments).toHaveLength(1);
  });
  test("can keep the subtasks", async () => {
    const { c, writes } = scripted([]);
    hydrate(c, [T("1"), T("2", { parent_task_id: "1" })]);
    await S().deleteTaskTree("1", { keepChildren: true });
    expect(writes).toMatchObject([{ table: "delete_reviewed_task", op: "rpc", payload: {
      p_id: "1", p_keep_children: true, p_expected: { tasks: [{ id: "1" }, { id: "2" }] },
    } }]);
    expect(t("2")!.parent_task_id).toBeNull();
  });
  test("a stale tree refusal restores the parent and children without retrying a plain delete", async () => {
    const { c, writes } = scripted([Promise.resolve({ error: "The tasks changed." })]);
    hydrate(c, [T("1"), T("2", { parent_task_id: "1" }), T("3")]);
    expect(await S().deleteTaskTree("1", { keepChildren: true })).toBe(false);
    expect(t("2")!.parent_task_id).toBe("1");
    expect(t("1")).toBeDefined();
    expect(writes).toMatchObject([{ op: "rpc", payload: { p_expected: { tasks: [{ id: "1" }, { id: "2" }] } } }]);
  });
  test("a refused delete pulls the workspace again and keeps the error on screen", async () => {
    // Let the pulls asked for by the refusals above go first.
    await new Promise((r) => setTimeout(r, 5));
    const { c } = scripted([Promise.resolve({ error: "The tasks changed." })]);
    hydrate(c, [T("1")]);
    const reload = vi.fn(async () => usePmStore.setState({ lastWriteError: null }));
    usePmStore.setState({ reloadWorkspace: reload });
    try {
      expect(await S().deleteTask("1")).toBe(false);
      await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
      await vi.waitFor(() => expect(S().lastWriteError?.message).toContain("The tasks changed."));
    } finally {
      usePmStore.setState({ reloadWorkspace: null });
    }
  });
});

test("a loop of three is refused before it reaches the server", async () => {
  const { c, writes } = scripted([]);
  hydrate(c, [T("1"), T("2"), T("3")]);
  const dep = (a: string, b: string) => ({ predecessor_id: a, successor_id: b, dep_type: "FS" as const, lag_days: 0 });
  await S().addDependency(dep("1", "2"));
  await S().addDependency(dep("2", "3"));
  expect(await S().addDependency(dep("3", "1"))).toBe(false);
  expect(writes).toHaveLength(2);
  expect(S().lastWriteError!.message).toContain("circle");
});
