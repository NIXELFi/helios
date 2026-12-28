/** Projects as it stands in the window, with the frame around it stubbed: what the keys, a drag and a change of screen do. */
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { TaskRow, User } from "@helios/pm-ui";
import { usePmStore } from "@pm/lib/pmStore";
import { dayIso, dayNumber } from "@pm/lib/taskGraph";
import type { PmPlace } from "../place";

const h = vi.hoisted(() => ({ rights: { me: "me", role: "engineer", can: () => false, canAnywhere: () => false, checking: false }, place: null as unknown, go: (() => {}) as (p: unknown) => void, keys: {} as Record<string, (() => unknown) | null> }));
vi.mock("../data", async (o) => ({ ...(await o<object>()), useRights: () => h.rights }));
vi.mock("@pm/lib/useGcalEvents", () => ({ useGcalEvents: () => ({ events: [], loading: false, error: null }) }));
vi.mock("../../shell", async (o) => ({
  ...(await o<object>()), ModuleBar: () => null, ModulePlaces: () => null, useModuleActive: () => true, useCommands: () => {}, useFocusOnShow: () => {},
  useModuleKeys: (k: typeof h.keys) => { h.keys = k; },
  useModulePlace: () => { const [p, go] = useState(h.place); h.go = go; return [p, go, false]; },
}));

import { NxScope } from "../../kit";
import { setRights } from "../actions";
import { resetProjectsUi, useUi } from "../state";
import { ProjectsView } from "../View";

const SUS = { id: "sus", name: "Suspension", code: "SUS", slug: "sus", color: null };
const ME: User = { id: "me", name: "Me Person", email: null };
const LU: User = { id: "lu", name: "Luca F", email: null };
// The plot begins at last Monday week and is only 120 px (13 days) wide in jsdom, so on a Sunday tomorrow
// would be off it: the tests run on a fixed Wednesday.
const WEDNESDAY = new Date(2026, 11, 23, 12);
const day = (n: number) => dayIso(dayNumber(new Date().toLocaleDateString("en-CA")) + n);
const T = (id: string, own: User, over: Partial<TaskRow> = {}): TaskRow => ({
  id, project_id: "p", subteam_id: "sus", subsystem_id: null, parent_task_id: null, title: `Task ${id}`, description: null, type: "general", status: "in_progress", priority: "medium",
  owner_id: own.id, start_date: day(1), due_date: day(5), estimate_days: null, mrl: null, on_critical_path: false, created_by: null, subteam: SUS, subteams: [SUS], subsystem: null, owner: own, owners: [own], ...over,
});
let update: ReturnType<typeof vi.fn>;
function draw(place: PmPlace, tasks: TaskRow[], more: object = {}) {
  localStorage.clear();
  resetProjectsUi();
  const org = { subteams: [SUS], subsystems: [], users: [ME, LU] };
  usePmStore.getState().clearWorkspace();
  usePmStore.getState().hydrate({ projects: [{ id: "p", name: "S", description: null }], projectData: { p: { ...org, tasks, dependencies: [], milestones: [], pages: [], blocks: [], activity: [], vendors: [], comments: [], links: [], buildRecords: [], events: [], hiddenSubteams: [], ...more } }, activeProjectId: "p", currentUserId: "me", baselineOrg: org, client: null as never, roles: { p: "engineer" } } as never);
  update = vi.fn(async (id: string, patch: object) => { put(id, patch); return true; });
  usePmStore.setState({ updateTask: update as never });
  setRights(h.rights as never);
  h.place = place;
  render(<NxScope host><ProjectsView /></NxScope>);
}
const put = (id: string, patch: object) => usePmStore.setState((s) => ({ tasks: s.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)) }));
const pick = (id: string) => act(() => useUi.getState().select({ ids: new Set([id]), anchor: id, lead: id, hand: true }));
const rows = () => document.querySelector<HTMLElement>(".nx-pj-tlbody")!;
const nudge = (key: "ArrowRight" | "ArrowLeft", over: object = {}) => fireEvent.keyDown(rows(), { key, altKey: true, shiftKey: true, ...over });
const rest = () => act(async () => { vi.advanceTimersByTime(750); });
const reach = () => useUi.getState().reach;
const TL: PmPlace = { scope: "subteam", subteamId: "sus", view: "timeline" } as PmPlace;

beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: WEDNESDAY }); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("dates moved with the keys in the Timeline", () => {
  test("several presses are one save, when the keys rest", async () => {
    draw(TL, [T("a", ME)]);
    pick("a");
    nudge("ArrowRight");
    nudge("ArrowRight");
    expect(update).not.toHaveBeenCalled();
    await rest();
    expect(update.mock.calls).toEqual([["a", { due_date: day(7) }]]);
  });

  test("moving another task next sends the first one", async () => {
    draw(TL, [T("a", ME), T("b", ME)]);
    pick("a");
    nudge("ArrowRight");
    pick("b");
    nudge("ArrowRight");
    await rest();
    expect(update.mock.calls).toEqual([["a", { due_date: day(6) }], ["b", { due_date: day(6) }]]);
  });

  test("leaving for another view, or another module, sends it", async () => {
    draw(TL, [T("a", ME)]);
    pick("a");
    nudge("ArrowRight");
    await act(async () => h.go({ ...TL, view: "table" }));
    expect(update.mock.calls).toEqual([["a", { due_date: day(6) }]]);
    cleanup();
    draw(TL, [T("a", ME)]);
    pick("a");
    nudge("ArrowLeft");
    await act(async () => cleanup());
    expect(update.mock.calls).toEqual([["a", { due_date: day(4) }]]);
  });

  test("Escape puts it back and sends nothing", async () => {
    draw(TL, [T("a", ME)]);
    pick("a");
    nudge("ArrowRight");
    act(() => void h.keys.Escape!());
    expect(useUi.getState().trial).toBeNull();
    await rest();
    expect(update).not.toHaveBeenCalled();
  });

  test("on another person's task a second press goes on from the question", async () => {
    draw(TL, [T("a", LU)]);
    pick("a");
    nudge("ArrowRight");
    await rest();
    expect(reach()!.id).toBe("change:a:Move it");
    nudge("ArrowRight");
    await rest();
    expect(update).not.toHaveBeenCalled();
    await act(async () => { await reach()!.run(""); });
    expect(update.mock.calls).toEqual([["a", { due_date: day(7) }]]);
  });

  test("back to where it was closes the question and writes nothing", async () => {
    draw(TL, [T("a", LU)]);
    pick("a");
    nudge("ArrowRight");
    await rest();
    nudge("ArrowLeft");
    await rest();
    expect(reach()).toBeNull();
    expect(useUi.getState().trial).toBeNull();
    expect(update).not.toHaveBeenCalled();
  });

  test("a start somebody else changed meanwhile is not put back", async () => {
    draw(TL, [T("a", ME)]);
    pick("a");
    nudge("ArrowRight");
    act(() => put("a", { start_date: day(3) }));
    await rest();
    expect(update.mock.calls).toEqual([["a", { due_date: day(6) }]]);
  });
});

describe("a bar dragged in the Timeline", () => {
  // jsdom has no PointerEvent: a mouse event by that name carries the button and the place.
  const ptr = (el: Element, type: string, clientX: number) => fireEvent(el, new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX }));
  const drag = async (grip: string, days: number, meanwhile: () => void = () => {}) => {
    const el = document.querySelector<HTMLElement>(grip)!;
    (el as unknown as { setPointerCapture: () => void }).setPointerCapture = () => {};
    const px = useUi.getState().prefs.dayPx;
    ptr(el, "pointerdown", 100);
    ptr(el, "pointermove", 100 + days * px);
    act(meanwhile);
    await act(async () => { ptr(el, "pointerup", 100 + days * px); });
  };

  test("by its end sends the end alone, whatever happened to the start", async () => {
    draw(TL, [T("a", ME)]);
    await drag(".nx-pj-gr", 2, () => put("a", { start_date: day(3) }));
    expect(update.mock.calls).toEqual([["a", { due_date: day(7) }]]);
  });

  test("whole sends both ends", async () => {
    draw(TL, [T("a", ME)]);
    await drag(".nx-pj-bar", 2);
    expect(update.mock.calls).toEqual([["a", { start_date: day(3), due_date: day(7) }]]);
  });

  test("is refused in words when the start moved past the new end meanwhile", async () => {
    draw(TL, [T("a", ME)]);
    await drag(".nx-pj-gr", -1, () => put("a", { start_date: day(5) }));
    expect(update).not.toHaveBeenCalled();
    expect(useUi.getState().note!.text).toMatch(/changed meanwhile/);
    expect(useUi.getState().trial).toBeNull();
  });

  test("first sends what the keys moved", async () => {
    draw(TL, [T("a", ME), T("b", ME)]);
    pick("a");
    nudge("ArrowRight");
    await drag('[data-id="b"] .nx-pj-gr', 1);
    expect(update.mock.calls).toEqual([["a", { due_date: day(6) }], ["b", { due_date: day(6) }]]);
  });
});

test("a bar dragged by its end in the Calendar sends the end alone", async () => {
  draw({ ...TL, view: "calendar" }, [T("a", ME, { start_date: day(0), due_date: day(0) })]);
  act(() => useUi.getState().setPrefs({ calShow: "spans", calendarMode: "week" }));
  // Seven days across 700 px, whatever the week holds: one day is 100.
  const at = (el: Element) => Object.assign(el, { getBoundingClientRect: () => ({ left: 0, right: 700, top: 0, bottom: 600, width: 700, height: 600, x: 0, y: 0 }) });
  document.querySelectorAll("*").forEach(at);
  const span = document.querySelector<HTMLElement>(".nx-pj-span")!;
  const grips = span.querySelectorAll("i");
  const el = grips[grips.length - 1]!;
  const dow = new Date(`${day(0)}T12:00:00`).getDay();
  const ptr = (to: EventTarget, type: string, x: number) => fireEvent(to as Element, new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: 10 }));
  // On a Saturday there is no later day in the week to go to: then the start goes a day back.
  const last = dow === 6;
  ptr(last ? grips[0]! : el, "pointerdown", dow * 100 + 50);
  ptr(window, "pointermove", (dow + (last ? -1 : 1)) * 100 + 50);
  act(() => put("a", { [last ? "due_date" : "start_date"]: day(last ? 2 : -2) }));
  await act(async () => { ptr(window, "pointerup", (dow + (last ? -1 : 1)) * 100 + 50); });
  expect(update.mock.calls).toEqual([["a", last ? { start_date: day(-1) } : { due_date: day(1) }]]);
});

describe("a list where all is done", () => {
  const MINE = { scope: "mine", view: "table" } as PmPlace;
  const hideDone = () => act(() => useUi.getState().pickFilter({ done: false }));
  test("keeps its filters, and Show all shows what is done", async () => {
    draw(MINE, [T("a", ME, { status: "done" })]);
    hideDone();
    expect(screen.queryByText("No task has your name on it.")).toBeNull();
    expect(document.querySelector('[data-t="filter-bar"]')).toBeTruthy();
    await act(async () => { fireEvent.click(document.querySelector('[data-t="empty-show-all"]')!); });
    expect(useUi.getState().filter.done).toBe(true);
    expect(screen.getAllByText("Task a").length).toBeGreaterThan(0);
  });
  test("with nothing at all it is empty, as before", () => {
    draw(MINE, [T("a", LU, { status: "done" })]);
    hideDone();
    expect(screen.getByText("No task has your name on it.")).toBeTruthy();
  });
});
