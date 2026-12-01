import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { SupabaseClient } from "@helios/auth";
import { usePmStore } from "../pmStore";
import { usePmWorkspace } from "../usePmWorkspace";

// The server: what a full pull and the cursor answer, and the requests so far.
const h = vi.hoisted(() => ({
  raw: {} as Record<string, unknown>,
  cursor: {} as Record<string, unknown>,
  pulls: 0,
  probes: 0,
  failPull: false,
  hold: null as null | Promise<void>,
  holdPull: null as null | Promise<void>,
  emit: (() => {}) as (e: { table: string; payload: unknown }) => void,
  gap: (() => {}) as () => void,
}));
vi.mock("../data", () => ({
  fetchWorkspaceRaw: vi.fn(async () => {
    h.pulls += 1;
    const answer = h.raw;
    if (h.holdPull) await h.holdPull;
    if (h.failPull) throw new Error("timeout");
    return answer;
  }),
  fetchTaskRowsByIds: vi.fn(async (_c: unknown, ids: string[]) => {
    const rows = (h.raw.tasksRaw as { id: string }[]).filter((t) => ids.includes(t.id));
    if (h.hold) await h.hold;
    return rows;
  }),
  buildWorkspace: (raw: { tasksRaw: { id: string }[]; milestones: unknown[] }) => ({
    projects: [{ id: "p", name: "SDM27", description: null }],
    projectData: { p: { tasks: raw.tasksRaw, subteams: [], subsystems: [], users: [], dependencies: [], milestones: raw.milestones, pages: [], blocks: [], activity: [], vendors: [], comments: [], links: [], buildRecords: [], events: [], hiddenSubteams: [] } },
    baselineOrg: { subteams: [], subsystems: [], users: [] },
    roles: { p: "admin" },
  }),
}));
vi.mock("../pm-realtime", () => ({
  subscribePmRealtime: (_c: unknown, onEvent: typeof h.emit, onGap: () => void) => {
    h.emit = onEvent;
    h.gap = onGap;
    return () => {};
  },
}));
vi.mock("../workspace-cursor", async (real) => ({
  ...(await real<typeof import("../workspace-cursor")>()),
  fetchPmCursor: vi.fn(async () => {
    h.probes += 1;
    return { ...h.cursor };
  }),
}));

const client = {} as SupabaseClient;
function Host({ live = true }: { live?: boolean }) {
  usePmWorkspace({ client, userId: "me", live });
  return null;
}
const task = (title: string, owners = 1) => ({ id: "t", title, project_id: "p", task_owners: Array.from({ length: owners }, (_, i) => ({ owner_id: `u${i}` })) });
const MILESTONE = { id: "m", project_id: "p", name: "old" };
const base = () => ({ tasksRaw: [task("one")], depsRaw: [], milestones: [MILESTONE], comments: [], links: [], events: [], activity: [], subteams: [], hiddenSubteamsRaw: [] });
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
/** A task edit lands on the server; returns the two events it causes. */
const editTask = (title: string, at: string) => {
  h.raw = { ...h.raw, tasksRaw: [task(title)] };
  h.cursor = { ...h.cursor, tasksUpdatedAt: at, activity: (h.cursor.activity as number) + 1 };
  return [
    { table: "tasks", payload: { eventType: "UPDATE", new: { id: "t", updated_at: at }, old: { id: "t" } } },
    { table: "activity", payload: { eventType: "INSERT", new: { id: `a-${at}` }, old: {} } },
  ];
};
const title = () => usePmStore.getState().tasks[0]!.title;
const milestone = () => usePmStore.getState().milestones[0]!.name;

beforeEach(async () => {
  vi.useFakeTimers();
  localStorage.clear();
  usePmStore.getState().clearWorkspace();
  Object.assign(h, { raw: base(), cursor: { tasks: 1, tasksUpdatedAt: "2026-11-30T01:00:00+00:00", activity: 9, taskOwners: 1, taskLinks: 0 }, pulls: 0, probes: 0, failPull: false, hold: null, holdPull: null });
});
afterEach(() => vi.useRealTimers());

async function mountAtBaseline() {
  const view = render(<Host />);
  await wait(0);
  await wait(20_000); // the first probe takes the baseline
  expect([h.pulls, h.probes]).toEqual([1, 1]);
  return view;
}

test("a change that arrives while another is being read is applied, not dropped", async () => {
  await mountAtBaseline();
  let go = () => {};
  h.hold = new Promise((r) => (go = r));
  editTask("two", "2026-11-30T02:00:00+00:00").forEach((e) => h.emit(e));
  await wait(200); // the task row is being read
  h.emit({ table: "milestones", payload: { eventType: "UPDATE", new: { ...MILESTONE, name: "new" }, old: MILESTONE } });
  await wait(200);
  expect(milestone()).toBe("old");
  await act(async () => go());
  await wait(0);
  expect([title(), milestone()]).toEqual(["two", "new"]);
  expect(h.pulls).toBe(1);
});

test("a change applied from realtime is not followed by a full pull", async () => {
  await mountAtBaseline();
  editTask("two", "2026-11-30T02:00:00+00:00").forEach((e) => h.emit(e));
  await wait(200);
  expect(title()).toBe("two");
  await wait(60_000);
  expect(h.pulls).toBe(1);
});

test("a change whose event never came still brings a full pull, even when later events did come", async () => {
  await mountAtBaseline();
  editTask("missed", "2026-11-30T02:00:00+00:00");
  h.raw = { ...h.raw, milestones: [{ ...MILESTONE, name: "new" }] };
  editTask("two", "2026-11-30T02:00:05+00:00").forEach((e) => h.emit(e));
  await wait(200);
  await wait(20_000);
  expect(h.pulls).toBe(2);
  expect(milestone()).toBe("new");
  await wait(60_000);
  expect(h.pulls).toBe(2);
});

test("after the channel dropped, an applied event is not proof that nothing was missed", async () => {
  await mountAtBaseline();
  // Missed in the drop: an edit that logs no activity, so only updated_at moved.
  h.cursor = { ...h.cursor, tasksUpdatedAt: "2026-11-30T02:00:00+00:00" };
  h.gap();
  editTask("two", "2026-11-30T02:00:05+00:00").forEach((e) => h.emit(e));
  await wait(200);
  await wait(20_000);
  expect(h.pulls).toBe(2);
});

test("a drop during a pull is not cleared by that pull", async () => {
  await mountAtBaseline();
  let go = () => {};
  h.holdPull = new Promise((r) => (go = r));
  editTask("two", "2026-11-30T02:00:00+00:00"); // no event: the probe sees it and pulls
  await wait(20_000);
  expect(h.pulls).toBe(2);
  // The channel comes back while the pull is out. An edit after the pull's
  // read and before the rejoin is in neither: only updated_at shows it.
  h.gap();
  h.cursor = { ...h.cursor, tasksUpdatedAt: "2026-11-30T02:00:03+00:00" };
  h.holdPull = null;
  await act(async () => go());
  await wait(0);
  editTask("three", "2026-11-30T02:00:05+00:00").forEach((e) => h.emit(e));
  await wait(200);
  await wait(20_000);
  expect(h.pulls).toBe(3);
});

test("what was waiting on a read when the window was hidden stays ahead of what came after", async () => {
  const view = await mountAtBaseline();
  let go = () => {};
  h.hold = new Promise((r) => (go = r));
  editTask("two", "2026-11-30T02:00:00+00:00").forEach((e) => h.emit(e));
  await wait(200); // the task row is being read
  h.emit({ table: "milestones", payload: { eventType: "UPDATE", new: { ...MILESTONE, name: "first" }, old: MILESTONE } });
  await wait(200); // waiting on the read
  view.rerender(<Host live={false} />);
  h.emit({ table: "milestones", payload: { eventType: "UPDATE", new: { ...MILESTONE, name: "second" }, old: MILESTONE } });
  await wait(200);
  h.hold = null;
  await act(async () => go());
  await wait(0);
  view.rerender(<Host />);
  await wait(200);
  expect(milestone()).toBe("second");
});

test("the echo of one's own write costs one pull, not two", async () => {
  await mountAtBaseline();
  act(() => usePmStore.setState((s) => ({ writeEpoch: s.writeEpoch + 1 })));
  editTask("mine", "2026-11-30T02:00:00+00:00").forEach((e) => h.emit(e));
  await wait(200);
  expect(h.pulls).toBe(2);
  await wait(60_000);
  expect(h.pulls).toBe(2);
  expect(title()).toBe("mine");
});

test("what arrives while the window is hidden is applied on return, once", async () => {
  const view = await mountAtBaseline();
  view.rerender(<Host live={false} />);
  editTask("away", "2026-11-30T02:00:00+00:00").forEach((e) => h.emit(e));
  await wait(60_000);
  expect(title()).toBe("one");
  view.rerender(<Host />);
  await wait(60_000);
  expect(title()).toBe("away");
  expect(h.pulls).toBe(1);
});

test("a pull that failed is owed, and tried again with growing pauses", async () => {
  await mountAtBaseline();
  editTask("two", "2026-11-30T02:00:00+00:00"); // no event
  h.failPull = true;
  await wait(20_000);
  expect(h.pulls).toBe(2);
  await wait(20_000);
  expect(h.pulls).toBe(3);
  await wait(20_000);
  expect(h.pulls).toBe(3); // now 40 s apart
  h.failPull = false;
  await wait(20_000);
  expect(h.pulls).toBe(4);
  expect(title()).toBe("two");
  await wait(60_000);
  expect(h.pulls).toBe(4);
});

test("an unattended window slows down but keeps applying events, and catches up on the first input", async () => {
  await mountAtBaseline();
  await wait(600_000); // ten minutes with nobody there
  const before = { pulls: h.pulls, probes: h.probes };
  await wait(1_800_000);
  expect(h.probes - before.probes).toBeLessThanOrEqual(6); // was 90
  expect(h.pulls).toBe(before.pulls); // was 3 more
  editTask("wall", "2026-11-30T03:00:00+00:00").forEach((e) => h.emit(e));
  await wait(200);
  expect(title()).toBe("wall");
  // An unpublished change nobody was told about.
  h.raw = { ...h.raw, milestones: [{ ...MILESTONE, name: "back" }] };
  await act(async () => void window.dispatchEvent(new Event("pointermove")));
  await wait(0);
  expect(milestone()).toBe("back");
  const probes = h.probes;
  await wait(60_000);
  expect(h.probes - probes).toBe(3); // at the normal pace again
});
