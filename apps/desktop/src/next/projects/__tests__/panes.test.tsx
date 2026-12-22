import { Component, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { TaskRow, User } from "@helios/pm-ui";
import { usePmStore } from "@pm/lib/pmStore";
import { NxScope, closeFloat } from "../../kit";
import { setRights } from "../actions";
import { BulkPane } from "../parts/BulkPane";
import { ReachHost } from "../parts/ReachHost";
import { TaskPane } from "../parts/TaskPane";
import { resetProjectsUi } from "../state";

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
