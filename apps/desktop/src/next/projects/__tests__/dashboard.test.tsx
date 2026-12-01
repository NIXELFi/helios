import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { SupabaseClient } from "@helios/auth";
import type { TaskRow, User } from "@helios/pm-ui";
import { usePmStore } from "@pm/lib/pmStore";
import { defaultDashboardConfig, setActiveTab, type DashboardConfig } from "@pm/lib/dashboardSettings";
import { NxScope } from "../../kit";

// One layout for both looks: the new Dashboard reads and writes through Classic's own hook.
const hook = vi.hoisted(() => ({ calls: [] as unknown[], config: null as DashboardConfig | null, canEdit: true, setConfig: vi.fn() }));
vi.mock("@pm/lib/useSharedDashboardLayout", () => ({
  useSharedDashboardLayout: (args: unknown) => {
    hook.calls.push(args);
    return { config: hook.config, setConfig: hook.setConfig, canEdit: hook.canEdit, status: "synced", retry: () => {} };
  },
}));
vi.mock("../parts/SeasonStage", () => ({ SeasonStage: () => null }));
vi.mock("@pm/lib/useDashboardPhotos", () => ({ useDashboardPhotos: () => ({ loading: false, error: null, photos: [], canManage: false, uploading: false, upload: async () => {}, remove: async () => {} }) }));

import { Dashboard, tileSpans } from "../views/Dashboard";

const SUS = { id: "sus", name: "Suspension", code: "SUS", slug: "sus", color: null };
const U = (id: string): User => ({ id, name: id, email: null });
const T = (id: string, over: Partial<TaskRow> = {}): TaskRow => ({
  id, project_id: "p", subteam_id: "sus", subsystem_id: null, parent_task_id: null, title: id, description: null, type: "part", status: "not_started", priority: "medium",
  owner_id: "me", start_date: "2026-12-01", due_date: "2026-12-04", estimate_days: null, mrl: null, on_critical_path: false, created_by: null, subteam: SUS, subteams: [SUS], subsystem: null, owner: U("me"), owners: [U("me")], ...over,
});
const work = { today: "2026-11-29" } as never;
const noop = () => {};

function seed() {
  const data = { tasks: [T("a"), T("b", { status: "done" })], subteams: [SUS], subsystems: [], users: [U("me")], dependencies: [], milestones: [], pages: [], blocks: [], activity: [], vendors: [], comments: [], links: [], buildRecords: [], events: [] };
  usePmStore.getState().clearWorkspace();
  usePmStore.getState().hydrate({ projects: [{ id: "p", name: "SDM27", description: null }], projectData: { p: data }, activeProjectId: "p", currentUserId: "me", baselineOrg: { subteams: [SUS], subsystems: [], users: data.users }, hiddenSubteams: [], projectRoles: {}, client: {} as unknown as SupabaseClient } as never);
  usePmStore.setState({ projectRoles: { p: "engineer" } } as never);
}

beforeEach(() => {
  hook.calls = [];
  hook.config = defaultDashboardConfig(false);
  hook.canEdit = true;
  hook.setConfig.mockReset();
  seed();
});
afterEach(cleanup);

const show = (subteam: typeof SUS | null = null) => render(<NxScope><Dashboard scope={subteam ? { kind: "subteam", id: subteam.id } : { kind: "car" }} work={work} subteam={subteam} title="x" onTask={noop} onMilestone={noop} /></NxScope>);

describe("the dashboard layout is shared", () => {
  test("it shows Classic's tabs and tiles, read from the shared layout", () => {
    show();
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(hook.config!.tabs.map((t) => t.name));
    expect(screen.getByRole("button", { name: "New tab" })).toBeTruthy();
    expect(screen.getByText("By status")).toBeTruthy();
    expect(screen.getByText("By type")).toBeTruthy();
  });
  test("it asks the hook for the same scope Classic does", () => {
    show();
    expect(hook.calls[0]).toEqual({ subteamId: null, teamSlug: null, isSubteamScope: false });
    cleanup();
    hook.calls = [];
    hook.config = defaultDashboardConfig(true);
    show(SUS);
    expect(hook.calls[0]).toEqual({ subteamId: "sus", teamSlug: "sus", isSubteamScope: true });
  });
  test("choosing a tab writes through the hook, with Classic's own update", () => {
    show();
    const second = hook.config!.tabs[1]!;
    fireEvent.click(screen.getByRole("tab", { name: second.name }));
    expect(hook.setConfig).toHaveBeenCalledTimes(1);
    const update = hook.setConfig.mock.calls[0]![0] as (c: DashboardConfig) => DashboardConfig;
    expect(update(hook.config!)).toEqual(setActiveTab(hook.config!, second.id));
  });
  test("customize adds a tile through the same update shape, and those who may not edit do not see it", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Customize" }));
    fireEvent.click(screen.getByRole("button", { name: /KPI tile/ }));
    const update = hook.setConfig.mock.calls.at(-1)![0] as (c: DashboardConfig) => DashboardConfig;
    const next = update(hook.config!);
    const tab = next.tabs.find((t) => t.id === next.activeTabId)!;
    expect(tab.widgets.length).toBe(hook.config!.tabs.find((t) => t.id === hook.config!.activeTabId)!.widgets.length + 1);
    cleanup();
    hook.canEdit = false;
    show();
    expect(screen.queryByRole("button", { name: "Customize" })).toBeNull();
    expect(screen.queryByRole("button", { name: "New tab" })).toBeNull();
  });
  test("Classic's dashboard and the new one import the one hook, so there is one layout", () => {
    const here = readFileSync(join(__dirname, "../views/Dashboard.tsx"), "utf8");
    const classic = readFileSync(join(__dirname, "../../../modules/pm/views/DashboardViewClient.tsx"), "utf8");
    for (const src of [here, classic]) expect(src).toMatch(/from "@pm\/lib\/useSharedDashboardLayout"/);
    expect(here).not.toMatch(/localStorage|rememberDashboardConfig/);
  });
});

void act;

describe("tiles fill their row", () => {
  test("sizes are Classic's: two, three, four and six of six columns", () => {
    expect(tileSpans(["sm", "sm", "sm", "md", "md", "lg", "sm", "xl"], 1200)).toEqual([2, 2, 2, 3, 3, 4, 2, 6]);
  });
  test("a tile that ends a row the next one does not fit into takes what is left, so no hole stands beside it", () => {
    expect(tileSpans(["md", "md", "md", "xl"], 1200)).toEqual([3, 3, 6, 6]);
    expect(tileSpans(["lg", "lg"], 1200)).toEqual([6, 6]);
  });
  test("a narrow page has two tiles a row, then one", () => {
    expect(tileSpans(["sm", "lg", "sm"], 900)).toEqual([3, 3, 6]);
    expect(tileSpans(["sm", "md"], 600)).toEqual([6, 6]);
  });
});
