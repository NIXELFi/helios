import { describe, expect, test } from "vitest";
import type { Milestone, TaskDependency, TaskRow, User } from "@helios/pm-ui";
import { chainOf, dayNumber, findCycle, ghostCascade, isViolated, spineOf, taskSubtree, wouldCreateCycle } from "@pm/lib/taskGraph";
import { buildNewTask } from "@pm/lib/newTask";
import { moveEnd, occurrences } from "../model/calendar";
import { nameList, reachedBy, sees } from "../model/people";
import { whyNotDelete, whyNotEdit, whyNotMilestone, type Rights } from "../model/rules";
import { NO_FILTER, countTasks, crossings, groupTasks, inSentence, isBadDate, isFiltering, isLate, isMine, loadByPerson, passesFilter, taskOrder } from "../model/tasks";
import { barFor, monday, pack, routeEdge, spanOf, stepScale } from "../model/timeline";
import { heldChanges } from "../held";
import { spanText } from "../text";

const SUS = { id: "sus", name: "Suspension", code: "SUS", slug: "sus", color: null };
const CHA = { id: "cha", name: "Chassis", code: "CHA", slug: "cha", color: null };
const U = (id: string): User => ({ id, name: id === "maya" ? "Maya Okafor" : id, email: null });
const T = (id: string, over: Partial<TaskRow> = {}): TaskRow => ({
  id, project_id: "p", subteam_id: "sus", subsystem_id: null, parent_task_id: null, title: id, description: null, type: "general", status: "not_started", priority: "medium",
  owner_id: null, start_date: null, due_date: null, estimate_days: null, mrl: null, on_critical_path: false, created_by: null, subteam: SUS, subteams: [over.subteam ?? SUS], subsystem: null, owner: null, owners: [], ...over,
});
const D = (a: string, b: string, lag = 0): TaskDependency => ({ predecessor_id: a, successor_id: b, dep_type: "FS", lag_days: lag });
const TODAY = "2026-11-29";
// The fixture: t1 to t5 (contract-pm 5).
const chain = [
  T("t1", { subteam_id: "cha", subteam: CHA, start_date: "2026-11-17", due_date: "2026-11-26", status: "needs_review", owner_id: "luca", owners: [U("luca")] }),
  T("t2", { start_date: "2026-11-28", due_date: "2026-12-04", status: "blocked", owner_id: "maya", owners: [U("maya")] }),
  T("t3", { start_date: "2026-12-01", due_date: "2026-12-08", owner_id: "wren", owners: [U("wren")] }),
  T("t4", { start_date: "2026-12-07", due_date: "2026-12-12", owner_id: "hana", owners: [U("hana")] }),
  T("t5", { subteam_id: "cha", subteam: CHA, start_date: "2026-12-14", due_date: "2027-01-02", owner_id: "luca", owners: [U("luca")] }),
];
const deps = [D("t1", "t2"), D("t2", "t3"), D("t3", "t4"), D("t2", "t4"), D("t4", "t5")];
const ms = (name: string, d: string): Milestone => ({ id: name, project_id: "p", name, target_date: d, type: "gate", description: null });
const MS = [ms("Design freeze", "2026-11-17"), ms("First fire", "2026-12-08"), ms("Design review", "2026-12-15"), ms("Rolling chassis", "2027-01-02")];

describe("the cascade", () => {
  test("t2 to Dec 11 pushes t3, t4 and t5 exactly as the fixture says", () => {
    expect(ghostCascade(chain, deps, "t2", "2026-12-11")).toEqual([
      { id: "t3", start: "2026-12-12", due: "2026-12-19" },
      { id: "t4", start: "2026-12-20", due: "2026-12-25" },
      { id: "t5", start: "2026-12-26", due: "2027-01-14" },
    ]);
  });
  test("nothing moves earlier, done tasks stay, lag counts", () => {
    expect(ghostCascade(chain, [D("t3", "t5")], "t3", "2026-12-01")).toEqual([]);
    expect(ghostCascade([chain[1]!, { ...chain[2]!, status: "done" }], [D("t2", "t3")], "t2", "2026-12-20")).toEqual([]);
    expect(ghostCascade(chain, [D("t2", "t3", 3)], "t2", "2026-12-04")).toEqual([{ id: "t3", start: "2026-12-08", due: "2026-12-15" }]);
  });
  test("a loop in the data ends", () => {
    const r = ghostCascade(chain, [D("t2", "t3"), D("t3", "t4"), D("t4", "t3")], "t2", "2026-12-11");
    expect(r.map((x) => x.id)).toContain("t3");
  });
  test("violations are finish to start plus lag", () => {
    expect(isViolated(D("t2", "t3"), chain[1], chain[2])).toBe(true);
    expect(isViolated(D("t4", "t5"), chain[3], chain[4])).toBe(false);
    expect(isViolated({ ...D("t2", "t3"), dep_type: "SS" }, chain[1], chain[2])).toBe(false);
  });
});

describe("the graph", () => {
  test("a circle of three is found before it is made", () => {
    expect(wouldCreateCycle([D("a", "b"), D("b", "c")], "c", "a")).toEqual(["a", "b", "c", "a"]);
    expect(wouldCreateCycle([D("a", "b")], "a", "c")).toBeNull();
    expect(wouldCreateCycle([], "a", "a")).not.toBeNull();
    expect(findCycle([D("a", "b"), D("b", "c"), D("c", "a")])!.length).toBe(3);
    expect(findCycle(deps)).toBeNull();
  });
  test("the chain in the order the work happens", () => {
    expect(chainOf(chain, deps, "t3").map((t) => t.id)).toEqual(["t1", "t2", "t3", "t4", "t5"]);
    expect(spineOf(chain, deps, "t2").map((t) => t.id)).toEqual(["t1", "t2", "t3", "t4", "t5"]);
    expect(spineOf(chain, [D("t2", "t3"), D("t3", "t2")], "t2").length).toBe(2);
  });
  test("a subtree, safe when parents loop", () => {
    const ts = [T("a"), T("b", { parent_task_id: "a" }), T("c", { parent_task_id: "b" }), T("x", { parent_task_id: "y" }), T("y", { parent_task_id: "x" })];
    expect(taskSubtree(ts, "a").map((t) => t.id)).toEqual(["a", "b", "c"]);
    expect(taskSubtree(ts, "x").length).toBe(2);
  });
});

describe("groups", () => {
  const run = (shown: TaskRow[], by: "milestone" | "person" | "status" = "milestone") => {
    const byId = new Map(chain.concat(shown).map((t) => [t.id, t]));
    const outside = crossings(shown, { kind: "subteam", id: "sus" }, deps, byId);
    return groupTasks({ shown, outside, by, order: taskOrder("due"), milestones: MS, today: TODAY, uid: "maya", dayText: (d) => d, usName: "Suspension" });
  };
  test("waiting on, late, milestones, no date, in this order", () => {
    const mine = [chain[1]!, chain[2]!, chain[3]!, T("late", { due_date: "2026-11-27" }), T("none"), T("bad", { due_date: "0202-01-01" }), T("after", { due_date: "2027-05-01" })];
    expect(run(mine).map((g) => [g.title, g.tasks.map((t) => t.id)])).toEqual([
      ["Waiting on Chassis", ["t1"]],
      ["Late", ["late"]],
      ["By first fire", ["t2", "t3"]],
      ["By design review", ["t4"]],
      ["By rolling chassis", ["t5"]],
      ["After rolling chassis", ["after"]],
      ["No date", ["none"]],
      ["Impossible date", ["bad"]],
    ]);
  });
  test("a milestone's own day is by it, a past milestone never groups", () => {
    expect(run([T("a", { due_date: "2026-12-08" })])[0]!.title).toBe("By first fire");
    expect(run([T("a", { due_date: "2026-11-29" })])[0]!.title).toBe("By first fire");
  });
  test("by person, mine first and nobody last", () => {
    expect(run([T("a"), T("b", { owner_id: "hana", owner: U("hana") }), T("c", { owner_id: "maya", owner: U("maya") })], "person").map((g) => g.title)).toEqual(["Maya Okafor", "hana", "No owner"]);
  });
  test("names inside a sentence", () => {
    expect([inSentence("First fire"), inSentence("FSAE Michigan"), inSentence("CDR"), inSentence("Michigan")]).toEqual(["first fire", "FSAE Michigan", "CDR", "Michigan"]);
  });
  test("what moved under a held list is counted", () => {
    const a = run([chain[1]!, chain[2]!]);
    const b = run([chain[1]!, { ...chain[2]!, due_date: "2026-12-14" }]);
    expect(heldChanges(a, a)).toBe(0);
    expect(heldChanges(a, b)).toBe(1);
  });
});

describe("whose", () => {
  test("a co-owner's task is mine, a done one is not", () => {
    const t = T("a", { owner_id: "luca", owners: [U("luca"), U("maya")] });
    expect(isMine(t, "maya")).toBe(true);
    expect(isMine({ ...t, status: "done" }, "maya")).toBe(false);
    expect(passesFilter(t, { ...NO_FILTER, who: "maya" }, TODAY, new Set())).toBe(true);
    expect(passesFilter(t, { ...NO_FILTER, who: "-" }, TODAY, new Set())).toBe(false);
  });
  test("who learns of a change", () => {
    expect(reachedBy([T("a")], { status: "done" }, "maya")).toEqual([]);
    expect(reachedBy([chain[1]!], { status: "done" }, "maya")).toEqual([]);
    expect(reachedBy([chain[0]!], { due_date: "2026-12-01" }, "maya")).toEqual(["luca"]);
    expect(reachedBy([chain[1]!], { owner_id: "wren" }, "maya")).toEqual(["wren"]);
    // Estimates and parents are not announced.
    expect(reachedBy([chain[0]!], { estimate_days: 3 }, "maya")).toEqual([]);
  });
  test("names", () => {
    expect(nameList(["Luca Ferrante"])).toBe("Luca Ferrante");
    expect(nameList(["Luca Ferrante", "Hana Ishikawa"])).toBe("Luca and Hana");
    expect(sees(["Luca Ferrante"])).toBe("Luca Ferrante is told. Posts in the team Slack.");
  });
  test("everyone in the subteam is listed, with none", () => {
    const l = loadByPerson(chain, ["maya", "theo", "luca"].map(U), new Set(["maya", "theo"]), TODAY);
    expect(l.map((x) => [x.user.id, x.open, x.late])).toEqual([["luca", 2, 1], ["maya", 1, 0], ["theo", 0, 0]]);
  });
  test("counts: any membership, done left out", () => {
    const c = countTasks([...chain, T("d", { status: "done" }), T("shared", { subteams: [SUS, CHA] })], [SUS, CHA], "maya", TODAY);
    expect([c.mine, c.car, c.late, c.team.get("sus"), c.team.get("cha")]).toEqual([1, 6, 1, 4, 3]);
  });
});

describe("gates", () => {
  const r = (role: Rights["role"], caps: string[] = []): Rights => ({ me: "maya", role, can: (c) => caps.includes(c), canAnywhere: (c) => caps.includes(c), checking: false });
  test("edit and delete, role by role", () => {
    expect([r("admin"), r("lead"), r("engineer"), r("viewer"), r(null)].map((x) => whyNotEdit(x) === null)).toEqual([true, true, true, false, false]);
    expect([r("admin"), r("lead"), r("engineer"), r("engineer", ["pm.grant_subteam_roles"]), r("viewer")].map((x) => whyNotDelete(x, chain[1]!) === null)).toEqual([true, true, false, true, false]);
    expect(whyNotEdit(r("viewer"))).toContain("viewer");
  });
  test("milestones: admins and every lead, also of one subteam", () => {
    expect([r("admin"), r("lead"), r("engineer", ["pm.grant_subteam_roles"]), r("engineer"), r("viewer"), r(null)].map((x) => whyNotMilestone(x) === null)).toEqual([true, true, true, false, false, false]);
    expect(whyNotMilestone(r("engineer"))).toBe("Leads and admins set milestones.");
    expect(whyNotMilestone({ ...r("engineer"), checking: true })).toBe("Checking what you can do.");
  });
});

describe("the plot", () => {
  const axis = { t0: dayNumber("2026-11-16"), day: 9, width: 518 };
  test("bars are exactly their dates", () => {
    expect(barFor(spanOf(chain[1]!)!, axis)).toEqual({ x: 108, w: 63, off: null });
    expect(barFor(spanOf(T("x", { start_date: "2027-03-01", due_date: "2027-03-02" }))!, axis).off).toBe("right");
    expect(spanOf(T("x", { due_date: "2026-12-01" }))!.open).toBe("start");
    expect(spanOf(T("x", { start_date: "2026-12-05", due_date: "2026-12-01" }))).toBeNull();
    expect(isBadDate(T("x", { start_date: "2026-12-05", due_date: "2026-12-01" }))).toBe(true);
  });
  test("a line never runs through a bar between its ends", () => {
    const from = { y: 0, h: 28, bar: { x: 0, w: 100, off: null } };
    const to = { y: 84, h: 28, bar: { x: 60, w: 50, off: null } };
    const between = { x: 90, w: 60, off: null } as const;
    const d = routeEdge(from, to, [between], 500).d;
    const vx = Number(/H([\d.]+)Q/.exec(d)![1]) + 4;
    expect(vx < between.x - 3 || vx > between.x + between.w + 3).toBe(true);
  });
  test("weeks start on Monday, scales step, packing counts what is left", () => {
    expect(monday(dayNumber("2026-11-29"))).toBe(dayNumber("2026-11-23"));
    expect([stepScale(9, 1), stepScale(9, -1), stepScale(36, 1)]).toEqual([14, 5.5, 36]);
    const p = pack([1, 2, 3], () => ({ start: 0, due: 5, open: null }), 2);
    expect([p.placed.length, p.left.length]).toEqual([2, 1]);
  });
  test("late is by calendar day", () => {
    expect(isLate(T("x", { due_date: TODAY }), TODAY)).toBe(false);
    expect(isLate(T("x", { due_date: "2026-11-28" }), TODAY)).toBe(true);
    expect(isLate(T("x", { due_date: "2026-11-28", status: "done" }), TODAY)).toBe(false);
  });
});

describe("the calendar", () => {
  test("monthly events keep their day: Jan 31, Feb 28, Mar 31", () => {
    const days = occurrences({ date: "2027-01-31", recurrence: "monthly", recurrence_end: null }, dayNumber("2027-01-01"), dayNumber("2027-03-31"));
    expect(days).toEqual(["2027-01-31", "2027-02-28", "2027-03-31"].map(dayNumber));
  });
  test("weekly from long ago, until its end", () => {
    const days = occurrences({ date: "2026-01-05", recurrence: "weekly", recurrence_end: "2026-12-07" }, dayNumber("2026-11-29"), dayNumber("2027-01-01"));
    expect(days).toEqual(["2026-11-30", "2026-12-07"].map(dayNumber));
  });
  test("a refused drop says why", () => {
    expect(moveEnd(chain[1]!, "due", dayNumber("2026-11-01"))).toEqual({ why: "It cannot be due before it starts." });
    expect(moveEnd(chain[1]!, "due", dayNumber("2026-12-11"))).toEqual({ due_date: "2026-12-11" });
  });
});

describe("words", () => {
  test("spans", () => {
    expect([spanText("2026-11-28", "2026-12-04"), spanText("2026-12-12", "2026-12-19"), spanText(null, "2026-12-04"), spanText("2026-12-26", "2027-01-14"), spanText(null, null)]).toEqual(["Nov 28 to Dec 4", "Dec 12 to 19", "Dec 4", "Dec 26 to Jan 14", "no dates"]);
  });
  test("filters: multi status, any membership, words", () => {
    const t = T("a", { status: "blocked", subteams: [SUS, CHA], title: "Upright machining" });
    const ok = (f: Partial<typeof NO_FILTER>) => passesFilter(t, { ...NO_FILTER, ...f }, TODAY, new Set());
    expect([ok({ status: ["done", "blocked"] }), ok({ team: ["cha"] }), ok({ q: "upr mach" }), ok({ q: "hub" }), ok({ only: "undated" })]).toEqual([true, true, true, false, true]);
    expect([isFiltering(NO_FILTER), isFiltering({ ...NO_FILTER, done: true }), isFiltering({ ...NO_FILTER, q: "x" })]).toEqual([false, false, true]);
  });
  test("a new task keeps the subteam that was chosen and drops a doubled owner", () => {
    const t = buildNewTask({ title: " Bracket ", subteam_id: "cha", subsystem_id: null, parent_task_id: null, owner_id: "maya", co_owner_ids: ["maya", "wren"], start_date: null, due_date: null, status: "not_started", priority: "medium", type: "general", estimate_days: null, mrl: null, description: "" }, { projectId: "p", subteams: [SUS, CHA], subsystems: [], users: [U("maya"), U("wren")] })!;
    expect([t.title, t.subteam.code, t.owners.map((o) => o.id), t.description]).toEqual(["Bracket", "CHA", ["maya", "wren"], null]);
  });
});

describe("the flat Table keeps finished work at its foot", () => {
  const order = taskOrder("due");
  const flat = (doneLast: boolean, keepDone?: ReadonlySet<string>) =>
    groupTasks({ shown: [T("old", { status: "done", due_date: "2026-10-01" }), T("open", { due_date: "2026-12-01" }), T("late", { due_date: "2026-11-01" })], outside: [], by: "none", order, milestones: [], today: "2026-11-29", uid: "maya", dayText: (d) => d, usName: "us", doneLast, keepDone });
  test("Classic's one list by due day, done among the rest, unless the Table asks for done last", () => {
    expect(flat(false).map((g) => [g.id, g.tasks.map((t) => t.id)])).toEqual([["all", ["old", "late", "open"]]]);
  });
  test("with done last, open work is read first in Classic's order and Done is a group that folds", () => {
    const g = flat(true);
    expect(g.map((x) => [x.id, x.title, x.tasks.map((t) => t.id), !!x.fold])).toEqual([["all", "", ["late", "open"], false], ["done", "Done", ["old"], true]]);
  });
  test("a task ticked done a moment ago stays where it was", () => {
    expect(flat(true, new Set(["old"])).map((g) => g.id)).toEqual(["all"]);
  });
});
