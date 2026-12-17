import { describe, expect, test } from "vitest";
import type { TaskRow, User } from "@helios/pm-ui";
import { EMPTY_FILTERS, applyHardFilters } from "@pm/lib/filters";
import { NO_FILTER, filterWords, isFiltering, matchesScopeChips, passesFilter } from "../model/tasks";
import { daysLeft } from "../views/Table";
import { renderHook } from "@testing-library/react";
import { usePmStore } from "@pm/lib/pmStore";
import { useUi } from "../state";
import { useWork } from "../data";

const SUS = { id: "sus", name: "Suspension", code: "SUS", slug: "sus", color: null };
const CHA = { id: "cha", name: "Chassis", code: "CHA", slug: "cha", color: null };
const U = (id: string): User => ({ id, name: id, email: null });
const T = (id: string, over: Partial<TaskRow> = {}): TaskRow => ({
  id, project_id: "p", subteam_id: "sus", subsystem_id: null, parent_task_id: null, title: id, description: null, type: "part", status: "not_started", priority: "medium",
  owner_id: null, start_date: null, due_date: null, estimate_days: null, mrl: null, on_critical_path: false, created_by: null, subteam: SUS, subteams: [SUS], subsystem: null, owner: null, owners: [], ...over,
});
const TODAY = "2026-11-29";
const pass = (t: TaskRow, f: Partial<typeof NO_FILTER>) => passesFilter(t, { ...NO_FILTER, ...f }, TODAY, new Set());

describe("the filters Classic has across the top", () => {
  test("grouping by status respects Open tasks only in the list and exported groups", () => {
    const { tasks } = usePmStore.getState();
    const { filter } = useUi.getState();
    try {
      usePmStore.setState({ tasks: [T("open"), T("closed", { status: "done" })] });
      useUi.setState({ filter: { ...NO_FILTER, done: false } });
      const hook = renderHook(() => useWork({ kind: "car" }, "status"));
      const work = hook.result.current;
      hook.unmount();
      expect(work.shown.map(t => t.id)).toEqual(["open"]);
      expect(work.groups.flatMap(g => g.tasks.map(t => t.id))).toEqual(["open"]);
    } finally {
      usePmStore.setState({ tasks });
      useUi.setState({ filter });
    }
  });
  test("nothing set filters nothing, and done tasks are listed as in Classic", () => {
    expect(NO_FILTER.done).toBe(true);
    expect(isFiltering(NO_FILTER)).toBe(false);
    expect(pass(T("a", { status: "done" }), {})).toBe(true);
  });
  test("search finds the title, the owner and the status words", () => {
    const t = T("Front wing, FEA", { owner_id: "maya", owner: { id: "maya", name: "Maya Okafor", email: null }, owners: [U("maya")] });
    expect(pass(t, { q: "front fea" })).toBe(true);
    expect(pass(t, { q: "okafor" })).toBe(true);
    expect(pass(t, { q: "rear" })).toBe(false);
  });
  test("status and owner, with Unassigned", () => {
    const t = T("a", { status: "blocked", owner_id: "luca", owners: [U("luca")] });
    expect(pass(t, { status: ["blocked"] })).toBe(true);
    expect(pass(t, { status: ["done"] })).toBe(false);
    expect(pass(t, { who: "luca" })).toBe(true);
    expect(pass(t, { who: "-" })).toBe(false);
    expect(pass(T("b"), { who: "-" })).toBe(true);
  });
  test("due from and to are inclusive, and a task with no date fails both", () => {
    const t = T("a", { due_date: "2026-12-04" });
    expect(pass(t, { from: "2026-12-04" })).toBe(true);
    expect(pass(t, { from: "2026-12-05" })).toBe(false);
    expect(pass(t, { to: "2026-12-04" })).toBe(true);
    expect(pass(t, { to: "2026-12-03" })).toBe(false);
    expect(pass(T("b"), { from: "2026-01-01" })).toBe(false);
    expect(isFiltering({ ...NO_FILTER, from: "2026-12-01" })).toBe(true);
    expect(filterWords({ ...NO_FILTER, from: "2026-12-01", to: "2026-12-09" }, String, String, String)).toBe("due 2026-12-01 to 2026-12-09");
  });
  test("subteam and type chips dim what they do not pick, or hide it", () => {
    const a = T("a", { type: "part" });
    const b = T("b", { type: "drawing", subteam_id: "cha", subteam: CHA, subteams: [CHA] });
    const chips = { type: ["part"], team: ["sus"] };
    expect(matchesScopeChips(a, chips)).toBe(true);
    expect(matchesScopeChips(b, chips)).toBe(false);
    // dim: both stay in the list, the second is faded by the view
    expect(pass(b, { ...chips, dim: true })).toBe(true);
    // hide: the second leaves
    expect(pass(b, { ...chips, dim: false })).toBe(false);
    expect(pass(a, { ...chips, dim: false })).toBe(true);
  });
  test("a task shared with a subteam matches that subteam's chip", () => {
    const shared = T("s", { subteams: [SUS, CHA] });
    expect(matchesScopeChips(shared, { type: [], team: ["cha"] })).toBe(true);
  });
  test("the same filters as Classic's, applied by Classic's own function, agree on the hard ones", () => {
    const tasks = [T("a", { status: "done", due_date: "2026-12-04" }), T("b", { status: "blocked", due_date: "2026-12-20" })];
    const classic = applyHardFilters(tasks, { ...EMPTY_FILTERS, status: ["blocked"], dueFrom: "2026-12-10" }).map((t) => t.id);
    const next = tasks.filter((t) => pass(t, { status: ["blocked"], from: "2026-12-10" })).map((t) => t.id);
    expect(next).toEqual(classic);
  });
});

describe("the Days column", () => {
  test("days to the due date, none for done or undated", () => {
    expect(daysLeft(T("a", { due_date: "2026-12-04" }), TODAY)).toBe(5);
    expect(daysLeft(T("a", { due_date: "2026-11-27" }), TODAY)).toBe(-2);
    expect(daysLeft(T("a", { due_date: "2026-12-04", status: "done" }), TODAY)).toBeNull();
    expect(daysLeft(T("a"), TODAY)).toBeNull();
  });
});
