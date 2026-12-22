import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NxScope } from "../../kit";
import { DeleteDialog, NewTaskSheet } from "../parts/Sheets";
import type { SupabaseClient } from "@helios/auth";
import type { TaskRow, User } from "@helios/pm-ui";
import { usePmStore } from "@pm/lib/pmStore";
import { addWaiting, askDelete, change, duplicateTask, remember, setDates, setField, setOwner, setRights, setStatus, toggleDone, undoPm } from "../actions";
import { resetProjectsUi, useUi } from "../state";

const SUS = { id: "sus", name: "Suspension", code: "SUS", slug: "sus", color: null };
const U = (id: string): User => ({ id, name: `${id} Person`, email: null });
const T = (id: string, owner: string | null, over: Partial<TaskRow> = {}): TaskRow => ({
  id, project_id: "p", subteam_id: "sus", subsystem_id: null, parent_task_id: null, title: `Task ${id}`, description: null, type: "general", status: "not_started", priority: "medium",
  owner_id: owner, start_date: "2026-12-01", due_date: "2026-12-04", estimate_days: null, mrl: null, on_critical_path: false, created_by: null, subteam: SUS, subteams: [SUS], subsystem: null,
  owner: owner ? U(owner) : null, owners: owner ? [U(owner)] : [], ...over,
});
interface Write { table: string; op: string; payload?: unknown }
function client(fail: string | null = null, failTable?: string) {
  const writes: Write[] = [];
  const tbl = (table: string) => {
    const start = (op: string, payload?: unknown) => {
      let ids: unknown[] | null = null;
      const chain: Record<string, unknown> = {
        eq: () => chain, in: (_c: string, v: unknown[]) => ((ids = v), chain), select: () => chain,
        then: (f: (v: unknown) => unknown) => {
          writes.push({ table, op, payload });
          return Promise.resolve(fail && (!failTable || table === failTable) ? { data: null, error: { message: fail } } : { data: (ids ?? [1]).map(() => ({ id: "x" })), error: null }).then(f);
        },
      };
      return chain;
    };
    return { insert: (p: unknown) => start("insert", p), update: (p: unknown) => start("update", p), delete: () => start("delete") };
  };
  const rpc = async (name: string, payload: unknown) => {
    if (name === "delete_reviewed_task") writes.push({ table: "tasks", op: "delete", payload });
    return { data: true, error: null };
  };
  return { c: { schema: () => ({ from: tbl, rpc }) } as unknown as SupabaseClient, writes };
}
function hydrate(c: SupabaseClient, tasks: TaskRow[]) {
  const data = { tasks, subteams: [SUS], subsystems: [], users: ["me", "luca", "wren"].map(U), dependencies: [], milestones: [], pages: [], blocks: [], activity: [], vendors: [], comments: [], links: [], buildRecords: [], events: [], hiddenSubteams: [] };
  usePmStore.getState().clearWorkspace();
  usePmStore.getState().hydrate({ projects: [{ id: "p", name: "SDM27", description: null }], projectData: { p: data }, activeProjectId: "p", currentUserId: "me", baselineOrg: { subteams: [SUS], subsystems: [], users: data.users }, client: c, roles: { p: "engineer" } });
}
const task = (id: string) => usePmStore.getState().tasks.find((t) => t.id === id)!;
const flush = () => new Promise((r) => setTimeout(r, 0));
const commit = () => useUi.getState().reach!.run("");

beforeEach(() => {
  resetProjectsUi();
  vi.restoreAllMocks();
  setRights({ me: "me", role: "engineer", can: () => false, canAnywhere: () => false, checking: false });
});

test("Duplicate counts a committed task when saving its co-owner fails and protects later dependencies", async () => {
  const { c, writes } = client("owner failed", "task_owners");
  hydrate(c, [T("a", "me", { owners: [U("me"), U("luca")] }), T("b", "me", { parent_task_id: "a" })]);
  await duplicateTask(task("a"));
  const note = useUi.getState().note!;
  expect(note.text).toMatch(/Copied 1 of 2/);
  expect(note.tone).toBe("error");
  expect(note.text).toMatch(/created/);
  const copy = usePmStore.getState().tasks.find((t) => t.id !== "a" && t.id !== "b")!;
  usePmStore.setState({
    tasks: usePmStore.getState().tasks.map((t) => t === copy ? { ...t, owners: [U("me")] } : t),
    dependencies: [{ predecessor_id: copy.id, successor_id: "a", dep_type: "FS", lag_days: 0 }],
  });
  note.action!.run();
  expect(useUi.getState().note!.text).toMatch(/dependency/);
  expect(writes.some((w) => w.op === "delete")).toBe(false);
});

test("the last partial copy still shows an error and can be undone after refresh", async () => {
  const { c, writes } = client("owner failed", "task_owners");
  hydrate(c, [T("a", "me", { owners: [U("me"), U("luca")], subteams: [SUS, { ...SUS, id: "extra" }] })]);
  await duplicateTask(task("a"));
  const note = useUi.getState().note!;
  expect(note.tone).toBe("error");
  expect(note.text).toMatch(/created/);
  usePmStore.setState({
    tasks: usePmStore.getState().tasks.map((t) => t.id === "a" ? t : { ...t, owners: [U("me")] }),
  });
  note.action!.run();
  await flush();
  expect(writes.filter((w) => w.op === "delete")).toHaveLength(1);
  expect(usePmStore.getState().tasks.map((t) => t.id)).toEqual(["a"]);
});

describe("reviewing the current task before deletion", () => {
  afterEach(cleanup);
  const show = (ids: string[]) => render(<NxScope host={false}><DeleteDialog spec={{ ids }} /></NxScope>);
  const press = async (name: string) => {
    fireEvent.click(screen.getByRole("button", { name }));
    await act(flush);
  };
  test.each(["notes", "dependency", "team"])("review again when a %s change arrives before confirmation", async (change) => {
    const { c, writes } = client();
    hydrate(c, [T("a", null), T("b", null)]);
    show(["a"]);
    act(() => {
      if (change === "dependency") usePmStore.setState({ dependencies: [{ predecessor_id: "a", successor_id: "b", dep_type: "FS", lag_days: 0 }] });
      else usePmStore.setState({ tasks: [change === "notes" ? { ...task("a"), description: "new" } : { ...task("a"), subteams: [SUS, { ...SUS, id: "shared" }] }, task("b")] });
    });
    await press("Delete");
    expect(writes).toEqual([]);
    expect(screen.getByText(/changed/i)).toBeTruthy();
  });
  test("New task Undo asks before removing a task someone has changed", async () => {
    const { c, writes } = client();
    hydrate(c, [T("a", "me")]);
    render(<NxScope host={false}><NewTaskSheet defaults={{}} mySubteamId="sus" rights={{ me: "me", role: "engineer", can: () => false, canAnywhere: () => false, checking: false }} /></NxScope>);
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Mount" } });
    await press("Add task");
    const id = usePmStore.getState().tasks.find((t) => t.title === "Mount")!.id;
    act(() => usePmStore.setState({ dependencies: [{ predecessor_id: id, successor_id: "a", dep_type: "FS", lag_days: 0 }] }));
    act(() => useUi.getState().note!.action!.run());
    expect(useUi.getState().deleting?.ids).toEqual([id]);
    expect(writes.some((w) => w.op === "delete")).toBe(false);
  });
  test("a task moved under the second root while the dialog is open prevents the whole delete", async () => {
    const { c, writes } = client();
    hydrate(c, [T("a", null), T("b", null), T("c", null)]);
    show(["a", "b"]);
    act(() => usePmStore.setState({ tasks: [task("a"), task("b"), { ...task("c"), parent_task_id: "b" }] }));
    await press("Delete");
    expect(writes).toEqual([]);
    expect(screen.getByText(/changed/i)).toBeTruthy();
  });
  test("rechecks the next root after waiting for the first delete", async () => {
    const { c, writes } = client();
    hydrate(c, [T("a", null), T("b", null)]);
    const remove = usePmStore.getState().deleteTaskTree;
    usePmStore.setState({ deleteTaskTree: async (id, opts) => {
      const ok = await remove(id, opts);
      if (id === "a") usePmStore.setState({ tasks: [task("b"), T("c", null, { parent_task_id: "b" })] });
      return ok;
    } });
    try {
      show(["a", "b"]);
      await press("Delete");
      expect(writes).toHaveLength(1);
      expect(screen.getByText(/Deleted 1 of 2/)).toBeTruthy();
      expect(task("c")).toBeDefined();
    } finally {
      usePmStore.setState({ deleteTaskTree: remove });
    }
  });
  test.each([["a", "b"], ["b", "a"]])("overlapping selection %s then %s succeeds", async (first, second) => {
    const { c } = client();
    hydrate(c, [T("a", null), T("b", null, { parent_task_id: "a" })]);
    show([first, second]);
    await press("Delete");
    expect(usePmStore.getState().tasks).toEqual([]);
    expect(useUi.getState().note?.text).toMatch(/2 tasks deleted/);
  });
});

describe("the reach rule", () => {
  test("mine and nobody's are saved at once, with Undo", async () => {
    const { c, writes } = client();
    hydrate(c, [T("a", "me"), T("b", null)]);
    toggleDone([task("a")]);
    setStatus([task("b")], "in_progress");
    await flush();
    expect(writes.map((w) => w.payload)).toEqual([{ status: "done" }, { status: "in_progress" }]);
    expect(useUi.getState().reach).toBeNull();
    expect(useUi.getState().note!.action!.label).toBe("Undo");
  });
  test("someone else's waits for a yes, and no write happens before it", async () => {
    const { c, writes } = client();
    hydrate(c, [T("a", "luca")]);
    for (let i = 0; i < 50; i++) toggleDone([task("a")]);
    await flush();
    expect(writes).toEqual([]);
    expect(task("a").status).toBe("not_started");
    await commit();
    await flush();
    expect(writes).toHaveLength(1);
  });
  test("giving my task away asks, taking a free one does not", async () => {
    const { c, writes } = client();
    hydrate(c, [T("a", "me"), T("b", null)]);
    setOwner([task("a")], "wren");
    expect(useUi.getState().reach!.commit).toBe("Give to wren");
    expect(writes).toEqual([]);
    useUi.getState().closeReach();
    setOwner([task("b")], "me");
    await flush();
    expect(writes).toHaveLength(1);
  });
  test("a drop on another's task leaves the dates alone until the line is answered, and Cancel puts the bar back", async () => {
    const { c, writes } = client();
    hydrate(c, [T("a", "luca")]);
    setDates(task("a"), "2026-12-01", "2026-12-11");
    expect(useUi.getState().trial?.due).toBe("2026-12-11");
    expect(task("a").due_date).toBe("2026-12-04");
    useUi.getState().closeReach();
    expect(useUi.getState().trial).toBeNull();
    expect(writes).toEqual([]);
  });
  test("asking about a second task takes down the first one's ghosts, not its own", async () => {
    const { c } = client();
    hydrate(c, [T("a", "luca"), T("b", "luca")]);
    setDates(task("a"), "2026-12-01", "2026-12-08");
    setDates(task("b"), "2026-12-01", "2026-12-09");
    expect(useUi.getState().reach!.id).toContain("b");
    expect(useUi.getState().trial).toMatchObject({ id: "b", due: "2026-12-09" });
    useUi.getState().closeReach();
    expect(useUi.getState().trial).toBeNull();
  });

  test("what starts too early after another person's task moved is still drawn after the yes", async () => {
    const { c } = client();
    hydrate(c, [T("a", "luca"), T("b", "me", { start_date: "2026-12-05", due_date: "2026-12-07" })]);
    usePmStore.setState({ dependencies: [{ predecessor_id: "a", successor_id: "b", dep_type: "FS", lag_days: 0 }] });
    setDates(task("a"), "2026-12-01", "2026-12-09");
    await commit();
    expect(useUi.getState().reach!.id).toBe("early:a");
    expect(useUi.getState().trial?.ghosts.map((g) => g.id)).toEqual(["b"]);
    useUi.getState().closeReach();
    expect(useUi.getState().trial).toBeNull();
  });

  test("the value it already has is not a change", async () => {
    const { c, writes } = client();
    hydrate(c, [T("a", "luca")]);
    setField([task("a")], { priority: "medium" }, { commit: "Set", done: "Set." });
    await flush();
    expect(useUi.getState().reach).toBeNull();
    expect(useUi.getState().note).toBeNull();
    expect(writes).toEqual([]);
  });
  test("a refused write is taken back and said", async () => {
    const { c } = client("new row violates row-level security");
    hydrate(c, [T("a", "me")]);
    setStatus([task("a")], "done");
    expect(task("a").status).toBe("done");
    await flush();
    await flush();
    expect(task("a").status).toBe("not_started");
    expect(useUi.getState().note!.text).toContain("Not saved.");
    expect(usePmStore.getState().failedWrites.a).toContain("permission");
    expect(usePmStore.getState().undoStack).toEqual([]);
  });
  test("offline nothing is written", async () => {
    const { c, writes } = client();
    hydrate(c, [T("a", "me")]);
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    setStatus([task("a")], "done");
    await flush();
    expect(writes).toEqual([]);
    expect(task("a").status).toBe("not_started");
    expect(String(useUi.getState().note!.text)).toContain("cannot be reached");
  });
  test("a viewer changes nothing", async () => {
    const { c, writes } = client();
    hydrate(c, [T("a", "me"), T("b", null)]);
    setRights({ me: "me", role: "viewer", can: () => false, canAnywhere: () => false, checking: false });
    setStatus([task("a")], "done");
    setOwner([task("b")], "me");
    addWaiting("a", "b");
    askDelete([task("a")]);
    await flush();
    expect(writes).toEqual([]);
    expect(useUi.getState().deleting).toBeNull();
  });
  test("deleting always asks in the dialog, for those who may", () => {
    const { c, writes } = client();
    hydrate(c, [T("a", "me")]);
    askDelete([task("a")]);
    expect(useUi.getState().deleting).toBeNull(); // an engineer may not
    setRights({ me: "me", role: "lead", can: () => false, canAnywhere: () => false, checking: false });
    askDelete([task("a")]);
    expect(useUi.getState().deleting!.ids).toEqual(["a"]);
    expect(writes).toEqual([]);
  });
});

describe("undo", () => {
  test("Mod Z on another's task asks first", async () => {
    const { c, writes } = client();
    hydrate(c, [T("a", "luca")]);
    setStatus([task("a")], "in_progress");
    await commit();
    useUi.setState({ reach: null });
    await flush();
    undoPm();
    expect(writes).toHaveLength(1);
    expect(useUi.getState().reach!.commit).toBe("Change back");
  });
  test("the line takes back the change it names, not a newer one", async () => {
    const { c, writes } = client();
    hydrate(c, [T("a", "luca"), T("b", "me")]);
    setStatus([task("a")], "in_progress");
    await commit();
    useUi.setState({ reach: null });
    await flush();
    undoPm();
    const line = useUi.getState().reach!;
    // My own task changes while the question is open.
    setStatus([task("b")], "done");
    await flush();
    void line.run("");
    await flush();
    expect(task("a").status).toBe("not_started");
    expect(task("b").status).toBe("done");
    expect(writes).toHaveLength(3);
  });
  test("reassigned while the line is open: nothing goes, the line takes the new name and asks again", async () => {
    const { c, writes } = client();
    hydrate(c, [T("a", "luca")]);
    setStatus([task("a")], "in_progress");
    const first = useUi.getState().reach!;
    usePmStore.setState({ tasks: [T("a", "wren")] });
    expect(String(await commit())).toContain("Look at the names again");
    expect(writes).toEqual([]);
    expect(useUi.getState().reach!.id).toBe(first.id);
    await commit();
    expect(writes).toHaveLength(1);
    expect(String(useUi.getState().note!.text)).toContain("wren Person is told");
    useUi.setState({ reach: null });
    // The undo of it names who has it when it is asked for, and again when it is answered.
    undoPm();
    usePmStore.setState({ tasks: [{ ...task("a"), owner_id: "luca", owner: U("luca"), owners: [U("luca")] }] });
    expect(String(await commit())).toContain("Look at the names again");
    expect(writes).toHaveLength(1);
    await commit();
    expect(writes).toHaveLength(2);
  });
  test("a task that became mine while the line was open still asks once more", async () => {
    const { c, writes } = client();
    hydrate(c, [T("a", "luca")]);
    setStatus([task("a")], "in_progress");
    usePmStore.setState({ tasks: [T("a", "me")] });
    expect(String(await commit())).toContain("Look at the names again");
    await commit();
    expect(writes).toHaveLength(1);
    expect(String(useUi.getState().note!.text)).not.toContain("told");
  });
  test("Undone is said after the server answered, and a refusal says Not undone in its place", async () => {
    const ok = client();
    hydrate(ok.c, [T("a", "me")]);
    setStatus([task("a")], "done");
    await flush();
    undoPm();
    expect(String(useUi.getState().note!.text)).toBe("Changing back.");
    expect(useUi.getState().note!.action).toBeUndefined();
    await flush();
    expect(String(useUi.getState().note!.text)).toBe("Undone.");
    const bad = client();
    hydrate(bad.c, [T("a", "me")]);
    setStatus([task("a")], "done");
    await flush();
    const press = useUi.getState().note!.action!.run;
    usePmStore.setState({ client: client("new row violates row-level security").c });
    press();
    await flush();
    await flush();
    expect(String(useUi.getState().note!.text)).toContain("Not undone.");
    expect(task("a").status).toBe("done");
  });
  test("the line says no when what it names is no longer there to take back", async () => {
    const { c, writes } = client();
    hydrate(c, [T("a", "luca"), T("b", "me")]);
    setStatus([task("b")], "in_progress");
    await flush();
    setStatus([task("a")], "in_progress");
    await commit();
    useUi.setState({ reach: null });
    await flush();
    undoPm();
    const line = useUi.getState().reach!;
    usePmStore.setState((s) => ({ undoStack: s.undoStack.slice(0, -1) }));
    void line.run("");
    await flush();
    expect(task("b").status).toBe("in_progress");
    expect(writes).toHaveLength(2);
    expect(String(useUi.getState().note!.text)).toContain("Something else changed since");
  });
  test("a value changed since is left alone and named", async () => {
    const { c, writes } = client();
    hydrate(c, [T("a", "me")]);
    setStatus([task("a")], "in_progress");
    await flush();
    usePmStore.setState({ tasks: [{ ...task("a"), status: "needs_review" }] });
    undoPm();
    await flush();
    expect(writes).toHaveLength(1);
    expect(task("a").status).toBe("needs_review");
    expect(String(useUi.getState().note!.text)).toContain("changed since");
  });
});

describe("after the answer", () => {
  test("settled says whether it was saved, and not before", async () => {
    const bad = client("new row violates row-level security");
    hydrate(bad.c, [T("a", "me")]);
    const seen: boolean[] = [];
    const set = (title: string) => setField([task("a")], { title }, { commit: "Rename it", done: "Renamed." }, { settled: (ok) => seen.push(ok) });
    set("New name");
    expect(seen).toEqual([]);
    await flush();
    await flush();
    expect(seen).toEqual([false]);
    usePmStore.setState({ client: client().c });
    set("New name");
    await flush();
    expect(seen).toEqual([false, true]);
  });
  test("one task moved to another subteam loses its subsystem on the server too", async () => {
    const { c, writes } = client();
    hydrate(c, [T("a", "me", { subsystem_id: "hub" })]);
    change([{ id: "a", patch: { subteam_id: "aero" } }], { commit: "Move", done: "Moved." });
    await flush();
    expect(writes.map((w) => w.payload)).toEqual([{ subteam_id: "aero", subsystem_id: null }]);
  });
  test("undoing an owner change puts the co-owner back beside the old owner", async () => {
    const { c, writes } = client();
    hydrate(c, [T("a", "luca", { owners: [U("luca"), U("wren")] })]);
    setOwner([task("a")], "wren");
    await commit();
    useUi.setState({ reach: null });
    await flush();
    expect(task("a").owners!.map((o) => o.id)).toEqual(["wren"]);
    undoPm();
    await commit();
    await flush();
    expect(task("a").owner_id).toBe("luca");
    expect(task("a").owners!.map((o) => o.id)).toEqual(["luca", "wren"]);
    expect(writes.at(-1)).toMatchObject({ table: "task_owners", op: "insert", payload: { owner_id: "wren", is_primary: false } });
  });
});

describe("undoing a move to a subteam that shared the task", () => {
  const AERO = { ...SUS, id: "aer", name: "Aero", code: "AER", slug: "aer" };
  const org = () => usePmStore.setState((s) => ({ subteams: [SUS, AERO], baselineOrg: { ...s.baselineOrg, subteams: [SUS, AERO] } }));
  const teams = (id: string) => (task(id).subteams ?? []).map((s) => s.id);
  const move = (ids: string[]) => change(ids.map((id) => ({ id, patch: { subteam_id: "aer" } })), { commit: "Move", done: "Moved." });

  test("it shares it again, also after a redo; a task that was not shared stays not shared", async () => {
    const { c, writes } = client();
    hydrate(c, [T("a", "me", { subteams: [SUS, AERO] }), T("b", "me")]);
    org();
    move(["a", "b"]);
    await flush();
    expect(teams("a")).toEqual(["aer"]);
    useUi.getState().note!.action!.run();
    await flush();
    expect(teams("a")).toEqual(["sus", "aer"]);
    expect(teams("b")).toEqual(["sus"]);
    expect(writes.filter((w) => w.table === "task_subteams" && w.op === "insert")).toHaveLength(1);
    undoPm("redo");
    await flush();
    expect(teams("a")).toEqual(["aer"]);
    undoPm("undo");
    await flush();
    expect(teams("a")).toEqual(["sus", "aer"]);
    expect(teams("b")).toEqual(["sus"]);
  });

  test("also when the change is not on the stack any more, and when Today asks", async () => {
    const { c } = client();
    hydrate(c, [T("a", "me", { subteams: [SUS, AERO] }), T("b", "me", { subteams: [SUS, AERO] })]);
    org();
    move(["a"]);
    await flush();
    usePmStore.setState({ undoStack: [] });
    useUi.getState().note!.action!.run();
    await flush();
    expect(teams("a")).toEqual(["sus", "aer"]);
    const patch = { subteam_id: "aer", subsystem_id: null };
    const kept = remember([{ id: "b", patch }]);
    const run = usePmStore.getState().updateTask("b", patch);
    kept.wrote();
    await run;
    expect(teams("b")).toEqual(["aer"]);
    expect(await kept.undo()).toBeNull();
    expect(teams("b")).toEqual(["sus", "aer"]);
  });

  test("sharing that did not come back is said", async () => {
    const { c } = client("no", "task_subteams");
    hydrate(c, [T("a", "me", { subteams: [SUS, AERO] })]);
    org();
    move(["a"]);
    await flush();
    useUi.getState().note!.action!.run();
    await flush();
    expect(useUi.getState().note!.text).toMatch(/Aero no longer shares Task a/);
    expect(useUi.getState().note!.tone).toBe("error");
  });
});

test("a circle is refused in words", async () => {
  const { c, writes } = client();
  hydrate(c, [T("a", "me"), T("b", "me"), T("x", "me")]);
  addWaiting("a", "b");
  addWaiting("b", "x");
  await flush();
  addWaiting("x", "a");
  await flush();
  expect(writes).toHaveLength(2);
  expect(String(useUi.getState().note!.text)).toContain("circle");
});

test("several tasks are one change and one undo", async () => {
  const { c } = client();
  hydrate(c, [T("a", "me"), T("b", "me")]);
  change([{ id: "a", patch: { due_date: "2026-12-09" } }, { id: "b", patch: { due_date: "2026-12-10" } }], { commit: "Move", done: "Moved." });
  await flush();
  expect(usePmStore.getState().undoStack).toHaveLength(1);
  undoPm();
  await flush();
  expect([task("a").due_date, task("b").due_date]).toEqual(["2026-12-04", "2026-12-04"]);
});

test("Projects has no filled button, no window.confirm, and nothing outside ASCII", () => {
  const root = join(__dirname, "..");
  const files = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? (f === "__tests__" ? [] : files(join(d, f))) : [join(d, f)]));
  for (const f of files(root)) {
    const t = readFileSync(f, "utf8");
    expect(t, f).not.toMatch(/kind="filled"|window\.(confirm|prompt|alert)|[^\w.]confirm\(/);
    // eslint-disable-next-line no-control-regex
    expect(t, f).toMatch(/^[\x00-\x7F]*$/);
  }
});
