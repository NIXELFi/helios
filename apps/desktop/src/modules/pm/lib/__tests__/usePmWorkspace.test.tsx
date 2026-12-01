import { act, render, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import type { SupabaseClient } from "@helios/auth";
import { usePmStore } from "../pmStore";
import { saveSnapshot } from "../workspace-snapshot";
import { readPmWorkspaceState, usePmWorkspace } from "../usePmWorkspace";

const pulls: { resolve: (v: unknown) => void; reject: (e: unknown) => void }[] = [];
vi.mock("../data", () => ({
  fetchWorkspaceRaw: vi.fn(() => new Promise((resolve, reject) => pulls.push({ resolve, reject }))),
  fetchTaskRowsByIds: vi.fn(),
  buildWorkspace: (raw: unknown) => raw,
}));
const db = vi.hoisted(() => ({ rows: new Map<string, string>(), wait: null as Promise<void> | null }));
vi.mock("../snapshot-db", () => ({
  dbGet: async (k: string) => (await db.wait, db.rows.get(k) ?? null),
  dbPut: async (k: string, v: string) => (db.rows.set(k, v), true),
  dbDelete: async (k: string) => (db.rows.delete(k), true),
  dbKeys: async () => [...db.rows.keys()],
}));
vi.mock("../pm-realtime", () => ({ subscribePmRealtime: () => () => {} }));
vi.mock("../workspace-cursor", () => ({ fetchPmCursor: vi.fn(async () => ({})), pmCursorChanged: () => false }));

const ST = { id: "st", name: "Aero", code: "AE", slug: "aero", color: null };
const ws = (status: string) => ({
  projects: [{ id: "p", name: "SDM27", description: null }],
  projectData: { p: { tasks: [{ id: "1", title: "one", status, project_id: "p", subteam_id: "st", subteam: ST, subteams: [ST], owners: [] }], subteams: [ST], subsystems: [], users: [], dependencies: [], milestones: [], pages: [], blocks: [], activity: [], vendors: [], comments: [], links: [], buildRecords: [], events: [], hiddenSubteams: [] } },
  baselineOrg: { subteams: [], subsystems: [], users: [] },
  roles: { p: "admin" },
});
function Host({ live = true }: { live?: boolean }) {
  const s = usePmWorkspace({ client, userId: "me", live });
  return <p>{s.phase}</p>;
}
let answer: (() => void) | null = null;
const client = { schema: () => ({ from: () => ({ update: () => ({ eq: () => ({ select: () => new Promise((r) => (answer = () => r({ data: [{ id: 1 }], error: null }))) }) }) }) }) } as unknown as SupabaseClient;

beforeEach(() => {
  pulls.length = 0;
  localStorage.clear();
  db.rows.clear();
  db.wait = null;
  usePmStore.getState().clearWorkspace();
});

test("says it is drawing the last launch's data, then that it is not", async () => {
  await saveSnapshot(ws("not_started") as never, "me", "2026-11-28T18:20:00.000Z");
  render(<Host />);
  await waitFor(() => expect(readPmWorkspaceState()).toMatchObject({ phase: "ready", source: "cache", cachedAt: "2026-11-28T18:20:00.000Z" }));
  await act(async () => pulls[0]!.resolve(ws("done")));
  expect(readPmWorkspaceState()).toMatchObject({ phase: "ready", source: "network", cachedAt: null, offlineSince: null });
});

test("a failed first read keeps the cached screen and says since when; with no cache it is an error that can be tried again", async () => {
  await saveSnapshot(ws("not_started") as never, "me", "2026-11-28T18:20:00.000Z");
  const a = render(<Host />);
  await act(async () => pulls[0]!.reject(new Error("Failed to fetch")));
  expect(readPmWorkspaceState()).toMatchObject({ phase: "ready", source: "cache" });
  expect(readPmWorkspaceState().offlineSince).not.toBeNull();
  a.unmount();
  db.rows.clear();
  usePmStore.getState().clearWorkspace();
  render(<Host />);
  await act(async () => pulls[1]!.reject(new Error("Failed to fetch")));
  expect(readPmWorkspaceState().phase).toBe("error");
  await act(async () => readPmWorkspaceState().refresh());
  await act(async () => pulls[2]!.resolve(ws("done")));
  expect(readPmWorkspaceState().phase).toBe("ready");
});

test("B10: an edit made on the cached paint is not painted away by the first read", async () => {
  await saveSnapshot(ws("not_started") as never, "me", "2026-11-28T18:20:00.000Z");
  render(<Host />);
  await waitFor(() => expect(usePmStore.getState().hydrated).toBe(true));
  act(() => void usePmStore.getState().updateTask("1", { status: "done" }));
  await act(async () => pulls[0]!.resolve(ws("not_started"))); // read before the edit landed
  expect(usePmStore.getState().tasks[0]!.status).toBe("done");
  await act(async () => answer!());
  await waitFor(() => expect(pulls).toHaveLength(2));
  await act(async () => pulls[1]!.resolve(ws("done")));
  expect(usePmStore.getState().tasks[0]!.status).toBe("done");
  expect(readPmWorkspaceState().source).toBe("network");
});

test("a copy that arrives after the server answered is not painted over it", async () => {
  await saveSnapshot(ws("not_started") as never, "me", "2026-11-28T18:20:00.000Z");
  let open = () => {};
  db.wait = new Promise((r) => (open = r));
  render(<Host />);
  await act(async () => pulls[0]!.resolve(ws("done")));
  expect(readPmWorkspaceState()).toMatchObject({ phase: "ready", source: "network" });
  await act(async () => open());
  expect(usePmStore.getState().tasks[0]!.status).toBe("done");
  expect(readPmWorkspaceState()).toMatchObject({ source: "network", cachedAt: null });
});

test("a server that fails before the copy is read still shows the copy, not an error", async () => {
  await saveSnapshot(ws("not_started") as never, "me", "2026-11-28T18:20:00.000Z");
  let open = () => {};
  db.wait = new Promise((r) => (open = r));
  render(<Host />);
  await act(async () => pulls[0]!.reject(new Error("Failed to fetch")));
  await act(async () => open());
  expect(readPmWorkspaceState()).toMatchObject({ phase: "ready", source: "cache", cachedAt: "2026-11-28T18:20:00.000Z" });
  expect(readPmWorkspaceState().offlineSince).not.toBeNull();
});

test("mounting it twice is said out loud", () => {
  const err = vi.spyOn(console, "error").mockImplementation(() => {});
  render(<><Host /><Host /></>);
  expect(err).toHaveBeenCalledWith(expect.stringContaining("mounted twice"));
});
