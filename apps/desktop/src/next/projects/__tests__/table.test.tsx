import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { SupabaseClient } from "@helios/auth";
import type { TaskRow, User } from "@helios/pm-ui";
import { usePmStore } from "@pm/lib/pmStore";
import { NxScope } from "../../kit";
import { setRights } from "../actions";
import { CellPick } from "../parts/cellPick";
import { daysWord } from "../views/Table";
import { resetProjectsUi, useUi } from "../state";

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
const row = { selected: false, lead: false, focused: false, cold: false };

function cell(field: "status" | "priority" | "type" | "owner" | "subsystem" | "subteam", id: string) {
  render(<NxScope><CellPick direct field={field} task={task(id)} row={row}><span>value</span></CellPick></NxScope>);
  const el = screen.getByRole("button", { name: new RegExp(`^${field[0]!.toUpperCase() + field.slice(1)},`) });
  fireEvent.pointerDown(el);
  fireEvent.click(el);
  return el;
}
const items = () => [...document.querySelectorAll("[role^=menuitem]")].map((e) => e.textContent ?? "");
const pick = (name: RegExp) => fireEvent.click([...document.querySelectorAll("[role^=menuitem]")].find((e) => name.test(e.textContent ?? ""))!);

beforeEach(() => {
  resetProjectsUi();
  vi.restoreAllMocks();
  setRights({ me: "me", role: "engineer", can: () => false, canAnywhere: () => false, checking: false });
});
afterEach(cleanup);

describe("a table cell changes its value on a click", () => {
  test("my own task: pick a priority, the right field goes to the store with Undo", async () => {
    const { c, writes } = client();
    hydrate(c, [T("a", "me")]);
    cell("priority", "a");
    expect(items().join()).toMatch(/Critical/);
    act(() => { pick(/Critical/); });
    await act(flush);
    expect(writes.map((w) => w.payload)).toEqual([{ priority: "critical" }]);
    expect(task("a").priority).toBe("critical");
    expect(useUi.getState().note!.action!.label).toBe("Undo");
  });
  test("status goes through the same store action as the ring", async () => {
    const { c, writes } = client();
    hydrate(c, [T("a", null)]);
    cell("status", "a");
    act(() => { pick(/Blocked/); });
    await act(flush);
    expect(writes.map((w) => w.payload)).toEqual([{ status: "blocked" }]);
  });
  test("someone else's task waits for a yes, nothing is written before it", async () => {
    const { c, writes } = client();
    hydrate(c, [T("a", "luca")]);
    cell("type", "a");
    act(() => { pick(/Drawing/); });
    await act(flush);
    expect(writes).toEqual([]);
    expect(useUi.getState().reach).not.toBeNull();
    expect(task("a").type).toBe("general");
  });
  test("a viewer gets no picker and no write", async () => {
    const { c, writes } = client();
    hydrate(c, [T("a", "me")]);
    setRights({ me: "me", role: "viewer", can: () => false, canAnywhere: () => false, checking: false });
    let pressed = 0;
    render(<NxScope><div onPointerDown={(e) => { if (!(e.target as Element).closest("[data-control]")) pressed += 1; }}><CellPick direct field="priority" task={task("a")} row={row}><span>value</span></CellPick></div></NxScope>);
    expect(screen.queryByRole("button")).toBeNull();
    fireEvent.pointerDown(screen.getByText("value"));
    fireEvent.click(screen.getByText("value"));
    // The press is the row's: it picks the task, as on its title.
    expect(pressed).toBe(1);
    expect(items()).toEqual([]);
    await act(flush);
    expect(writes).toEqual([]);
  });
  test("the press on a cell does not pick the row: nothing moves under the hand", () => {
    const { c } = client();
    hydrate(c, [T("a", "me")]);
    render(<NxScope><div data-id="a" onPointerDown={() => useUi.setState({ selection: { ids: new Set(["a"]), anchor: "a", lead: "a", hand: true } })}><CellPick direct field="status" task={task("a")} row={row}><span>value</span></CellPick></div></NxScope>);
    const el = screen.getByRole("button", { name: /^Status,/ });
    expect(el.hasAttribute("data-control")).toBe(true);
  });
  test("the subsystem picker offers none and the subsystems of the task's own subteam", () => {
    const { c } = client();
    hydrate(c, [T("a", "me")]);
    usePmStore.setState({ subsystems: [{ id: "s1", subteam_id: "sus", parent_subsystem_id: null, name: "Dampers", code: "DMP", color: null }, { id: "s2", subteam_id: "other", parent_subsystem_id: null, name: "Elsewhere", code: "ELS", color: null }] } as never);
    cell("subsystem", "a");
    const text = document.body.textContent ?? "";
    expect(text).toMatch(/No subsystem/);
    expect(text).toMatch(/Dampers/);
    expect(text).not.toMatch(/Elsewhere/);
  });
});

test("lateness is said once, in the Days column, in words", () => {
  expect([daysWord(-46), daysWord(0), daysWord(3)]).toEqual(["46 late", "today", "3"]);
});
