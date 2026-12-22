import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { TaskRow, TeamRole, User } from "@helios/pm-ui";
import { defaultCalendarSettings } from "@pm/lib/calendarSettings";
import { usePmStore } from "@pm/lib/pmStore";
import { recallScopeView } from "@pm/lib/nav";
import { NxScope } from "../../kit";
import { setRights } from "../actions";
import type { Work } from "../data";
import { dayNumber } from "@pm/lib/taskGraph";
import { RemoveSubteamSheet, SubsystemsSheet, SubteamSheet } from "../parts/Sheets";
import { recalledView, rememberView } from "../place";
import { resetProjectsUi, useUi } from "../state";
import { rememberSharing } from "@pm/lib/subsystemSharing";
import { Board } from "../views/Board";
import { Calendar } from "../views/Calendar";
import { CalendarChips } from "../views/CalendarChips";

const SUS = { id: "sus", name: "Suspension", code: "SUS", slug: "sus", color: null };
const AER = { id: "aer", name: "Aero", code: "AER", slug: "aer", color: null };
const ME: User = { id: "me", name: "Me Person", email: null };
const T = (id: string, over: Partial<TaskRow> = {}): TaskRow => ({
  id, project_id: "p", subteam_id: "sus", subsystem_id: null, parent_task_id: null, title: `Task ${id}`, description: null, type: "general", status: "not_started", priority: "medium",
  owner_id: "me", start_date: "2026-11-02", due_date: "2026-11-05", estimate_days: null, mrl: null, on_critical_path: false, created_by: null, subteam: SUS, subteams: [SUS], subsystem: null,
  owner: ME, owners: [ME], ...over,
});
const asRole = (role: TeamRole | null) => {
  const rights = { me: "me", role, can: () => false, canAnywhere: () => false, checking: false };
  setRights(rights);
  return rights;
};
// jsdom has no PointerEvent: a mouse event by that name carries the button and the place.
const ptr = (el: Element | Window, type: string, at: MouseEventInit) => fireEvent(el, new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...at }));
function hydrate(tasks: TaskRow[], role: TeamRole = "engineer") {
  const data = { tasks, subteams: [SUS, AER], subsystems: [{ id: "s1", subteam_id: "sus", parent_subsystem_id: null, name: "Dampers", code: "DMP", color: null }], users: [ME], dependencies: [], milestones: [], pages: [], blocks: [], activity: [], vendors: [], comments: [], links: [], buildRecords: [], events: [], hiddenSubteams: [] };
  usePmStore.getState().clearWorkspace();
  usePmStore.getState().hydrate({ projects: [{ id: "p", name: "SDM27", description: null }], projectData: { p: data }, activeProjectId: "p", currentUserId: "me", baselineOrg: { subteams: [SUS, AER], subsystems: data.subsystems, users: [ME] }, client: null as never, roles: { p: role } });
}

beforeEach(() => {
  localStorage.clear();
  resetProjectsUi();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("a press on a calendar chip", () => {
  function draw(role: TeamRole) {
    asRole(role);
    const t = T("a");
    hydrate([t], role);
    const first = dayNumber("2026-11-01");
    const work = { today: "2026-11-03", scope: { kind: "car" }, byId: new Map([["a", t]]), dimmed: new Set(), subteam: null } as unknown as Work;
    render(<NxScope><CalendarChips work={work} tasks={[t]} first={first} rows={1} mode="month" inMonth={() => true} colors={defaultCalendarSettings(true).month} sort={{ key: "due_date", dir: "asc" }} events={[]} gcal={[]} milestones={[]} external={new Set()} newOn={() => []} onOpenTask={() => {}} /></NxScope>);
    return document.querySelector('[data-t="cal-chip"][data-kind="due"]') as HTMLElement;
  }
  test("does not pick (and open the details under it) before it is let go", () => {
    const chip = draw("engineer");
    ptr(chip, "pointerdown", { clientX: 10, clientY: 10 });
    expect(useUi.getState().selection.ids.size).toBe(0);
    ptr(window, "pointerup", { clientX: 11, clientY: 10 });
    expect([...useUi.getState().selection.ids]).toEqual(["a"]);
  });
  test("a drop moves the date and leaves the selection alone", async () => {
    const chip = draw("engineer");
    const update = vi.spyOn(usePmStore.getState(), "updateTask").mockResolvedValue(true);
    usePmStore.setState({ updateTask: update as never });
    const cell = document.querySelector('[data-day="2026-11-06"]')!;
    document.elementFromPoint = () => cell;
    ptr(chip, "pointerdown", { clientX: 10, clientY: 10 });
    ptr(window, "pointermove", { clientX: 60, clientY: 10 });
    await act(async () => { ptr(window, "pointerup", { clientX: 60, clientY: 10 }); });
    expect(useUi.getState().selection.ids.size).toBe(0);
    expect(update).toHaveBeenCalledWith("a", { due_date: "2026-11-06" });
  });
  test("a viewer picks at once and cannot drag", () => {
    const chip = draw("viewer");
    ptr(chip, "pointerdown", { clientX: 10, clientY: 10 });
    expect([...useUi.getState().selection.ids]).toEqual(["a"]);
    ptr(window, "pointermove", { clientX: 80, clientY: 10 });
    expect(document.querySelector(".nx-pj-dragged")).toBeNull();
  });
});

test("a week with more than sixty overlapping tasks is drawn, as spans", () => {
  asRole("engineer");
  const tasks = Array.from({ length: 75 }, (_, i) => T(`t${i}`));
  hydrate(tasks);
  useUi.getState().setPrefs({ calShow: "spans", calendarMode: "month" });
  const work = { today: "2026-11-03", scope: { kind: "car" }, byId: new Map(tasks.map((t) => [t.id, t])), dimmed: new Set(), subteam: null } as unknown as Work;
  render(<NxScope><Calendar work={work} tasks={tasks} gcal={[]} defaults={{}} onOpenTask={() => {}} onGoTo={() => {}} /></NxScope>);
  expect(screen.getAllByText(/\d+ more/).length).toBeGreaterThan(0);
});

describe("what each calendar shows", () => {
  const E = (id: string, over: object) => ({ id, project_id: "p", title: id, description: null, date: "2026-11-04", recurrence: "none", recurrence_end: null, all_subteams: false, subteam_ids: [], type_tags: [], ...over });
  function draw(prefs: object, tasks: TaskRow[] = [], gcal: object[] = []) {
    asRole("engineer");
    hydrate(tasks);
    usePmStore.setState({ events: [E("Ours", { subteam_ids: ["sus"] }), E("Theirs", { subteam_ids: ["aer"], date: "2026-11-05" }), E("Everyone's", { all_subteams: true, date: "2026-11-06" })] as never });
    useUi.getState().setPrefs({ events: true, ...prefs });
    useUi.getState().setGcal(true);
    const work = { today: "2026-11-03", scope: { kind: "subteam", id: "sus" }, byId: new Map(tasks.map((t) => [t.id, t])), dimmed: new Set(), subteam: SUS } as unknown as Work;
    render(<NxScope><Calendar work={work} tasks={tasks} gcal={gcal as never} defaults={{}} onOpenTask={() => {}} onGoTo={() => {}} /></NxScope>);
  }
  const marked = (d: number) => screen.getByRole("region", { name: "November" }).querySelectorAll(".nx-pj-yday")[d - 1]!.querySelector("i") !== null;
  test.each([["days", "month"], ["days", "week"], ["spans", "month"], ["spans", "week"]] as const)("a subteam's own events and the team's, not another's: %s, %s", (calShow, calendarMode) => {
    draw({ calShow, calendarMode });
    expect(screen.queryAllByText("Ours").length).toBe(1);
    expect(screen.queryAllByText("Everyone's").length).toBe(1);
    expect(screen.queryByText("Theirs")).toBeNull();
  });
  test("the year too", () => {
    draw({ calendarMode: "year" });
    expect([marked(4), marked(5), marked(6)]).toEqual([true, false, true]);
  });
  test("a task with only a start is not due in the year", () => {
    draw({ calendarMode: "year" }, [T("a", { start_date: "2026-11-10", due_date: null }), T("b", { start_date: null, due_date: "2026-11-12" })]);
    expect(screen.getByRole("button", { name: /Nov 12.*1 due/ })).toBeTruthy();
    expect(screen.queryAllByRole("button", { name: /due/ })).toHaveLength(1);
  });
  test("a Google event over three days is on each of them", () => {
    const g = { uid: "g", title: "Away", location: null, description: null, startsAt: new Date(2026, 10, 17, 9), endsAt: new Date(2026, 10, 19, 17), allDay: false, isRecurring: false };
    draw({ calShow: "days", calendarMode: "month" }, [], [g]);
    expect(screen.getAllByText("Away")).toHaveLength(3);
    cleanup();
    draw({ calendarMode: "year" }, [], [g]);
    expect([16, 17, 18, 19, 20].map(marked)).toEqual([false, true, true, true, false]);
  });
});

describe("a card dropped on a subsystem of the Board", () => {
  test("moves only where its subteam works", async () => {
    asRole("engineer");
    const t = T("a");
    hydrate([t]);
    const S = (id: string, subteam_id: string) => ({ id, subteam_id, parent_subsystem_id: null, name: id, code: id, color: null });
    usePmStore.setState({ subsystems: [S("own", "sus"), S("shared", "aer"), S("foreign", "aer")] });
    rememberSharing("p", { shared: ["sus"] });
    const update = vi.fn(async () => true);
    usePmStore.setState({ updateTask: update as never });
    const col = (id: string | null, tasks: TaskRow[] = [T(`in-${id}`, { subsystem_id: id })]) => ({ id: `b:${id}`, title: id ?? "No subsystem", tasks, outside: new Set<string>(), set: { subsystem_id: id } });
    const groups = [col("start", [t]), col("own"), col("shared"), col("foreign"), col(null)];
    const byId = new Map(groups.flatMap((g) => g.tasks).map((x) => [x.id, x]));
    const work = { today: "2026-11-03", scope: { kind: "car" }, byId, dimmed: new Set(), outside: [], subteam: null } as unknown as Work;
    render(<NxScope><Board work={work} groups={groups} by="subsystem" defaults={{}} onOpenTask={() => {}} onGoTo={() => {}} /></NxScope>);
    const drop = async (id: string | null) => {
      update.mockClear();
      const to = document.querySelector(`[data-col="b:${id}"]`)!;
      document.elementFromPoint = () => to;
      ptr(document.querySelector('[data-id="a"]')!, "pointerdown", { clientX: 10, clientY: 10 });
      ptr(window, "pointermove", { clientX: 90, clientY: 10 });
      await act(async () => { ptr(window, "pointerup", { clientX: 90, clientY: 10 }); });
      return update.mock.calls.length;
    };
    expect(await drop("own")).toBe(1);
    expect(await drop("shared")).toBe(1);
    expect(await drop("foreign")).toBe(0);
    expect(useUi.getState().note?.text).toBe("That subsystem belongs to another subteam.");
  });
});

describe("who may save a subteam or a subsystem", () => {
  const off = (name: RegExp) => screen.getByRole("button", { name }).getAttribute("aria-disabled") === "true";
  test.each([["viewer", true], ["engineer", false], ["lead", false], ["admin", false], [null, true]] as const)("%s: the subteam editor is closed: %s", (role, closed) => {
    hydrate([]);
    render(<NxScope><SubteamSheet editId="sus" rights={asRole(role)} /></NxScope>);
    expect(off(/^Save/)).toBe(closed);
  });
  test.each([["viewer", true], ["engineer", true], ["lead", true], ["admin", false]] as const)("%s: removing a subteam is closed: %s", (role, closed) => {
    hydrate([]);
    render(<NxScope><RemoveSubteamSheet id="sus" rights={asRole(role)} /></NxScope>);
    expect(off(/^Remove$/)).toBe(closed);
  });
  test.each([["viewer", true], ["lead", true], ["admin", false]] as const)("%s: removing a subsystem is closed: %s", (role, closed) => {
    hydrate([]);
    render(<NxScope><SubsystemsSheet rights={asRole(role)} /></NxScope>);
    expect(off(/^Remove$/)).toBe(closed);
  });
});

test("an event, a milestone or a day pressed with the details hidden brings them back", () => {
  useUi.getState().setPrefs({ details: false });
  useUi.getState().showThing({ kind: "event", id: "e" });
  expect(useUi.getState().prefs.details).toBe(true);
});

test("the Timeline is remembered without taking Classic's last view away", () => {
  rememberView("board");
  rememberView("timeline");
  expect(recallScopeView(null)).toBe("board");
  expect(recalledView()).toBe("timeline");
  // Classic went somewhere else since: that is the last view.
  localStorage.setItem("helios:lastView:__project__", "gantt");
  expect(recalledView()).toBe("gantt");
  rememberView("timeline");
  expect(recalledView()).toBe("timeline");
  rememberView("table");
  expect(recalledView()).toBe("table");
});

test("no class of the stylesheet stands for two things", () => {
  const css = readFileSync(resolve(__dirname, "../projects.css"), "utf8");
  for (const one of ["hist", "histo", "swatch", "colour", "chip"]) expect((css.match(new RegExp(`^\\.nx-pj-${one} \\{`, "gm")) ?? []).length, one).toBe(1);
});
