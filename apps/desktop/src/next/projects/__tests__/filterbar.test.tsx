import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { SupabaseClient } from "@helios/auth";
import type { Subteam, User } from "@helios/pm-ui";
import { usePmStore } from "@pm/lib/pmStore";
import { NxScope } from "../../kit";
import { FilterBar } from "../parts/FilterBar";
import { NO_FILTER } from "../model/tasks";
import { resetProjectsUi, useUi } from "../state";

const SUS: Subteam = { id: "sus", name: "Suspension", code: "SUS", slug: "sus", color: "#34D399" } as Subteam;
const CHA: Subteam = { id: "cha", name: "Chassis", code: "CHA", slug: "cha", color: "#A78BFA" } as Subteam;
const U = (id: string): User => ({ id, name: id, email: null });

beforeEach(() => {
  // The filter is kept in storage: clear it first, or one test's filter starts the next.
  localStorage.clear();
  resetProjectsUi();
  const data = { tasks: [], subteams: [SUS, CHA], subsystems: [{ id: "s1", subteam_id: "sus", parent_subsystem_id: null, name: "Dampers", code: "DMP", color: null }], users: [U("me")], dependencies: [], milestones: [], pages: [], blocks: [], activity: [], vendors: [], comments: [], links: [], buildRecords: [], events: [] };
  usePmStore.getState().clearWorkspace();
  usePmStore.getState().hydrate({ projects: [{ id: "p", name: "SDM27", description: null }], projectData: { p: data }, activeProjectId: "p", currentUserId: "me", baselineOrg: { subteams: [SUS, CHA], subsystems: data.subsystems, users: data.users }, hiddenSubteams: [], projectRoles: {}, client: {} as unknown as SupabaseClient } as never);
});
afterEach(cleanup);

const work = (filtering: boolean) => ({ filtering, shown: [], base: [], dimmed: new Set(), today: "2026-11-29", longest: new Set() }) as never;
const bar = (scope: { kind: "car" } | { kind: "subteam"; id: string } = { kind: "car" }, filtering = false) => render(<NxScope><FilterBar work={work(filtering)} scope={scope} /></NxScope>);

describe("the filter bar", () => {
  // One row of words, as in Agora's All parts: each opens its choices. Search is the toolbar's filter field.
  const word = (name: RegExp) => screen.getByRole("button", { name });
  test("the last choice wins between Done and Open tasks only", () => {
    useUi.getState().pickFilter({ status: ["blocked", "done"] });
    bar();
    fireEvent.click(word(/^Show,/));
    fireEvent.click(screen.getByText("Open tasks only"));
    expect(useUi.getState().filter).toMatchObject({ done: false, status: ["blocked"] });
    fireEvent.click(word(/^Status,/));
    fireEvent.click(screen.getByRole("checkbox", { name: /Done/ }));
    expect(useUi.getState().filter).toMatchObject({ done: true, status: ["blocked", "done"] });
  });
  test("every filter Classic's bar has is one press away, each under its own name", () => {
    bar();
    for (const n of [/^Status, Any status/, /^Owner, Any owner/, /^Subteam, Every subteam/, /^Type, Any type/, /^Due, Any due date/, /^Priority, Any priority/, /^Show, All tasks/]) expect(word(n)).toBeTruthy();
    // The bar is one group, and nothing in it is an icon without words.
    expect(screen.getByRole("group", { name: "Filters" })).toBeTruthy();
  });
  test("status, subteam and type are ticked in a list that stays open, with what each holds", () => {
    bar();
    fireEvent.click(word(/^Subteam,/));
    fireEvent.click(screen.getByRole("checkbox", { name: /Suspension/ }));
    expect(useUi.getState().filter.team).toEqual(["sus"]);
    fireEvent.click(screen.getByRole("checkbox", { name: /Chassis/ }));
    expect(useUi.getState().filter.team).toEqual(["sus", "cha"]);
    fireEvent.click(screen.getByRole("checkbox", { name: /Suspension/ }));
    expect(useUi.getState().filter.team).toEqual(["cha"]);
    cleanup();
    bar();
    expect(word(/^Subteam, Chassis/)).toBeTruthy();
    fireEvent.click(word(/^Type,/));
    fireEvent.click(screen.getByRole("checkbox", { name: /Welding/ }));
    expect(useUi.getState().filter.type).toEqual(["mfg_weld"]);
    fireEvent.click(word(/^Status,/));
    fireEvent.click(screen.getByRole("checkbox", { name: /Blocked/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Needs review/ }));
    expect(useUi.getState().filter.status).toEqual(["blocked", "needs_review"]);
  });
  test("the dim or hide choice comes with the subteam and type ticks, and starts on dim as in Classic", () => {
    bar();
    fireEvent.click(word(/^Type,/));
    expect(screen.queryByRole("radiogroup", { name: "Other tasks" })).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: /Welding/ }));
    expect(useUi.getState().filter.dim).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "Hide others" }));
    expect(useUi.getState().filter.dim).toBe(false);
  });
  test("owner and due are one choice each: nobody, late, the next seven days, no date, or between two days", () => {
    bar();
    fireEvent.click(word(/^Owner,/));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /No owner/ }));
    expect(useUi.getState().filter.who).toBe("-");
    fireEvent.click(word(/^Due,/));
    expect(screen.getByRole("menuitemcheckbox", { name: /Between two days/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /^Late/ }));
    expect(useUi.getState().filter.only).toBe("late");
  });
  test("show all is quiet: absent until something filters, and it puts everything back", () => {
    bar();
    expect(screen.queryByText("Show all")).toBeNull();
    cleanup();
    useUi.getState().setFilter({ q: "wing", from: "2026-12-01", status: ["blocked"] });
    bar({ kind: "car" }, true);
    expect(word(/^Status, Blocked/)).toBeTruthy();
    expect(word(/^Due, Due from/)).toBeTruthy();
    fireEvent.click(screen.getByText("Show all"));
    expect(useUi.getState().filter).toEqual({ ...NO_FILTER });
  });
  test("inside a subteam there is no subteam filter: its subsystems and the led-by choice stand there", () => {
    bar({ kind: "subteam", id: "sus" });
    expect(screen.queryByRole("button", { name: /^Subteam,/ })).toBeNull();
    fireEvent.click(word(/^Subsystem,/));
    fireEvent.click(screen.getByRole("checkbox", { name: /Dampers/ }));
    expect(useUi.getState().filter.subsystem).toEqual(["s1"]);
    fireEvent.click(word(/^Shared tasks, Led or shared/));
    expect(screen.getByRole("menuitemcheckbox", { name: /Only tasks led by Suspension/ })).toBeTruthy();
  });
});
