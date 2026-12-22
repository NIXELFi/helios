import { Component, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { TaskRow, User } from "@helios/pm-ui";
import { usePmStore } from "@pm/lib/pmStore";
import { NxScope, closeFloat, openPopover } from "../../kit";
import { setRights } from "../actions";
import { BulkPane } from "../parts/BulkPane";
import { DueRange } from "../parts/FilterBar";
import { ReachHost } from "../parts/ReachHost";
import { TaskPane } from "../parts/TaskPane";
import { resetProjectsUi, useUi } from "../state";

const team = (id: string, name: string) => ({ id, name, code: id.toUpperCase(), slug: id, color: null });
const SUS = team("sus", "Suspension");
const AERO = team("aer", "Aero");
const ME: User = { id: "me", name: "Me Person", email: null };
const LU: User = { id: "lu", name: "Luca F", email: null };
const T = (id: string, own: User): TaskRow => ({
  id, project_id: "p", subteam_id: "sus", subsystem_id: null, parent_task_id: null, title: `Task ${id}`, description: null, type: "general", status: "not_started", priority: "medium",
  owner_id: own.id, start_date: "2026-11-02", due_date: "2026-11-05", estimate_days: null, mrl: null, on_critical_path: false, created_by: null, subteam: SUS, subteams: [SUS], subsystem: null, owner: own, owners: [own],
});
const rights = { me: "me", role: "engineer" as const, can: () => false, canAnywhere: () => false, checking: false };
let update: ReturnType<typeof vi.fn>;

function Host({ id }: { id: string }) {
  const t = usePmStore((s) => s.tasks.find((x) => x.id === id))!;
  return <NxScope><TaskPane task={t} today="2026-11-03" rights={rights} loop={null} onGo={() => {}} onStep={() => {}} at={0} of={1} offline={false} /><ReachHost where="pane" /><ReachHost where="foot" /></NxScope>;
}
/** Stands for the window: what gets here took everything down. */
class Root extends Component<{ children: ReactNode }, { e: string | null }> {
  override state = { e: null };
  static getDerivedStateFromError(e: Error) {
    return { e: e.message };
  }
  override render() {
    return this.state.e ? <p>ROOT DOWN {this.state.e}</p> : this.props.children;
  }
}

beforeEach(() => {
  localStorage.clear();
  resetProjectsUi();
  setRights(rights);
  const org = { subteams: [SUS, AERO], subsystems: [{ id: "arms", name: "Arms", subteam_id: "sus" }], users: [ME, LU] };
  const tasks = [T("mine", ME), T("his", LU), T("his2", LU)];
  usePmStore.getState().clearWorkspace();
  usePmStore.getState().hydrate({ projects: [{ id: "p", name: "S", description: null }], projectData: { p: { ...org, tasks, dependencies: [], milestones: [], pages: [], blocks: [], activity: [], vendors: [], comments: [], links: [], buildRecords: [], events: [], hiddenSubteams: [] } }, activeProjectId: "p", currentUserId: "me", baselineOrg: org, client: null as never, roles: { p: "engineer" } } as never);
  update = vi.fn(async (id: string, patch: object) => {
    usePmStore.setState((s) => ({ tasks: s.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)) }));
    return true;
  });
  usePmStore.setState({ updateTask: update as never });
});
afterEach(() => {
  act(() => closeFloat(false));
  cleanup();
});
const press = async (el: Element) => {
  await act(async () => {
    fireEvent.pointerDown(el);
    fireEvent.click(el);
  });
};
const button = (words: RegExp) => [...document.querySelectorAll("button")].find((b) => words.test(b.textContent ?? b.getAttribute("aria-label") ?? ""))!;
const item = (words: RegExp) => [...document.querySelectorAll('[role^="menuitem"]')].find((b) => words.test(b.textContent ?? ""))!;

describe("a menu item that opens a picker", () => {
  test.each([
    [/^Move\.\.\./, /^Due on/, "Due"],
    [/^More\.\.\./, /^Subsystem/, "Subsystem"],
    [/^More\.\.\./, /^Move to a subteam/, "Subteam"],
  ])("several tasks: %s, %s", async (from, what, label) => {
    const tasks = usePmStore.getState().tasks.slice(0, 2);
    render(<Root><NxScope><BulkPane tasks={tasks} outside={new Set()} rights={rights} today="2026-11-03" offline={false} onGo={() => {}} /></NxScope></Root>);
    await press(button(from));
    await press(item(what));
    expect(document.body.textContent).not.toContain("ROOT DOWN");
    expect(document.querySelector(`.nx-pop[aria-label="${label}"]`)).not.toBeNull();
  });

  test("one task: Existing task... under Subtasks", async () => {
    render(<Root><Host id="mine" /></Root>);
    await press(document.querySelector('[aria-haspopup="menu"].nx-cmd')!);
    await press(item(/^Existing task/));
    expect(document.body.textContent).not.toContain("ROOT DOWN");
    expect(document.querySelector('.nx-pop[aria-label="Subtask"]')).not.toBeNull();
  });

  test("one task: Move to another subteam...", async () => {
    render(<Root><Host id="mine" /></Root>);
    await press(button(/^More$|^ ?More/));
    await press(document.querySelector('[aria-label="Suspension, options"]')!);
    await press(item(/^Move to another subteam/));
    expect(document.body.textContent).not.toContain("ROOT DOWN");
    expect(document.querySelector('.nx-pop[aria-label="Subteam"]')).not.toBeNull();
  });
});

const dates = () => press(document.querySelector('[data-t="field-dates"]')!);
const box = (label: string) => document.querySelector(`.nx-pop[aria-label="${label}"]:not(.nx-leaving)`);
const type = async (name: string, value: string, key = "Enter") => {
  const f = screen.getByRole("textbox", { name });
  act(() => f.focus());
  fireEvent.change(f, { target: { value } });
  await act(async () => { fireEvent.keyDown(f, { key }); });
};

describe("the Dates box", () => {
  test.each(["mine", "his"])("%s: a day picked in the calendar is kept, and Set dates saves it", async (id) => {
    render(<Host id={id} />);
    await dates();
    await press(screen.getByRole("button", { name: "Due, calendar" }));
    await press(document.querySelector('[data-day="2026-11-12"]')!);
    expect(box("Due"), "the calendar is gone").toBeNull();
    expect(box("Dates"), "the box is still open").not.toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Due" }));
    await press(screen.getByRole("button", { name: "Set dates" }));
    if (id === "his") {
      expect(update).not.toHaveBeenCalled();
      await press(document.querySelector('[data-t="reach-commit"]')!);
    }
    expect(update.mock.calls).toEqual([[id, { due_date: "2026-11-12" }]]);
  });

  test("after a day is picked Enter saves it and does not open the calendar again", async () => {
    render(<Host id="mine" />);
    await dates();
    await press(screen.getByRole("button", { name: "Due, calendar" }));
    await press(document.querySelector('[data-day="2026-11-12"]')!);
    await act(async () => { fireEvent.keyDown(document.activeElement!, { key: "Enter" }); });
    expect(update.mock.calls).toEqual([["mine", { due_date: "2026-11-12" }]]);
    expect(document.querySelector(".nx-pop:not(.nx-leaving)")).toBeNull();
  });

  test("a typed date and Enter save, once", async () => {
    render(<Host id="mine" />);
    await dates();
    await type("Due", "11/12/2026");
    expect(update.mock.calls).toEqual([["mine", { due_date: "2026-11-12" }]]);
    expect(box("Dates")).toBeNull();
  });

  test("on another person's task Enter asks, and the yes saves", async () => {
    render(<Host id="his" />);
    await dates();
    await type("Due", "11/12/2026");
    expect(update).not.toHaveBeenCalled();
    await press(document.querySelector('[data-t="reach-commit"]')!);
    expect(update.mock.calls).toEqual([["his", { due_date: "2026-11-12" }]]);
  });

  test("Enter on what is not a date, or on a due day before the start, stays open and writes nothing", async () => {
    render(<Host id="mine" />);
    await dates();
    await type("Due", "soon");
    expect(box("Dates")!.textContent).toContain("Not a date");
    await type("Due", "10/1/2026");
    expect(box("Dates")!.textContent).toContain("Due is before the start.");
    expect(update).not.toHaveBeenCalled();
  });

  test("Enter with nothing changed closes it", async () => {
    render(<Host id="mine" />);
    await dates();
    const f = screen.getByRole("textbox", { name: "Due" });
    await act(async () => { f.focus(); fireEvent.keyDown(f, { key: "Enter" }); });
    expect(box("Dates")).toBeNull();
    expect(update).not.toHaveBeenCalled();
  });
});

test("a day picked in the calendar of Due between two days keeps that box open", async () => {
  render(<NxScope><button type="button" data-t="filter-due">Due</button></NxScope>);
  act(() => openPopover(document.querySelector('[data-t="filter-due"]')!, () => <DueRange />, { label: "Due between two days" }));
  await press(screen.getByRole("button", { name: "Due from, calendar" }));
  await press(document.querySelectorAll("[data-day]")[10]!);
  expect(useUi.getState().filter.from).toMatch(/^\d{4}-/);
  expect(box("Due between two days")).not.toBeNull();
});

test("the line under a title says what Enter does: it saves mine, and asks first for another person's", async () => {
  const words = (id: string, name: string) => {
    render(<Host id={id} />);
    fireEvent.change(screen.getByRole("textbox", { name }), { target: { value: "New words" } });
    const t = /Not saved yet\.[^<]*/.exec(document.body.innerHTML)?.[0];
    cleanup();
    localStorage.clear();
    return t;
  };
  expect(words("mine", "Title")).toBe("Not saved yet. Enter saves it.");
  expect(words("his", "Title")).toBe("Not saved yet. Enter asks first, then saves it.");
  expect(words("mine", "Notes")).toBe("Not saved yet. Leave the field to save it.");
  expect(words("his", "Notes")).toBe("Not saved yet. Leaving the field asks first, then saves it.");
});

test.each(["mine", "his"])("%s: Enter in the title saves it, after the question when it is another person's", async (id) => {
  render(<Host id={id} />);
  const f = screen.getByRole("textbox", { name: "Title" });
  act(() => f.focus());
  fireEvent.change(f, { target: { value: "New name" } });
  await act(async () => { fireEvent.keyDown(f, { key: "Enter" }); });
  if (id === "his") await press(document.querySelector('[data-t="reach-commit"]')!);
  expect(update.mock.calls).toEqual([[id, { title: "New name" }]]);
});
