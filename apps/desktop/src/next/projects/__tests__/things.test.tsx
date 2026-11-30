import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { SupabaseClient } from "@helios/auth";
import type { CalendarEvent, Milestone } from "@helios/pm-ui";
import { usePmStore } from "@pm/lib/pmStore";
import { setRights } from "../actions";
import { resetProjectsUi, useUi } from "../state";
import { EventPane, MilestonePane } from "../parts/ThingPane";
import { SeasonSheet } from "../parts/Sheets";
import { NxScope } from "../../kit";
import type { Rights } from "../model/rules";

type Row = Record<string, unknown> & { id: string };
const db: Record<string, Row[]> = {};
let sent: { table: string; patch: Record<string, unknown> }[] = [];
let refuse = false, unread = false;
const rowOf = (t: string, id: string) => db[t]!.find((r) => r.id === id);
const client = { schema: () => ({
  rpc: () => Promise.resolve({ data: null, error: null }),
  from: (table: string) => {
    let id = "", patch: Record<string, unknown> | null = null;
    const answer = () => {
      if (patch) {
        sent.push({ table, patch });
        if (refuse) return { data: [], error: null };
        Object.assign(rowOf(table, id)!, patch);
        return { data: [{ id }], error: null };
      }
      return unread ? { data: null, error: { message: "Failed to fetch" } } : { data: rowOf(table, id) ? { ...rowOf(table, id) } : null, error: null };
    };
    const chain: Record<string, unknown> = {
      select: () => chain, update: (p: Record<string, unknown>) => ((patch = p), chain), eq: (_: string, v: string) => ((id = v), chain), maybeSingle: () => Promise.resolve(answer()),
      then: (f: (v: unknown) => unknown) => Promise.resolve(answer()).then(f),
    };
    return chain;
  },
}) } as unknown as SupabaseClient;
const rights: Rights = { me: "me", role: "admin", can: () => true, canAnywhere: () => true, checking: false };
const M = (): Milestone => ({ id: "m", project_id: "p", name: "Review", target_date: "2026-12-15", type: "design_review", description: null } as unknown as Milestone);
const E = (): CalendarEvent => ({ id: "e", project_id: "p", title: "Meeting", date: "2026-12-01", all_subteams: true, subteam_ids: [], type_tags: ["a"], description: null, recurrence: "none", recurrence_end: null } as unknown as CalendarEvent);
const flush = async () => { await act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); }); };
/** What another person did, and the realtime event that told this window. */
const theirs = (field: "milestones" | "events", table: string, id: string, patch: Record<string, unknown>) => act(() => {
  Object.assign(rowOf(table, id)!, patch);
  usePmStore.setState((s) => ({ [field]: (s[field] as { id: string }[]).map((x) => (x.id === id ? { ...x, ...patch } : x)) }) as never);
});
const Mile = () => <MilestonePane m={usePmStore((s) => s.milestones)[0]!} rights={rights} />;
const Ev = () => <EventPane e={usePmStore((s) => s.events)[0]!} rights={rights} defaultSubteamId={null} />;
const type = (label: string, v: string) => fireEvent.change(screen.getByLabelText(label), { target: { value: v } });
const press = async (name: string | RegExp) => { fireEvent.click(screen.getByRole("button", { name })); await flush(); };
const undo = async () => { useUi.getState().note!.action!.run(); await flush(); };
const note = () => String(useUi.getState().note?.text ?? "");

beforeEach(() => {
  db.milestones = [M() as unknown as Row]; db.calendar_events = [E() as unknown as Row]; db.projects = [{ id: "p", name: "SDM27", description: null }];
  sent = []; refuse = false; unread = false;
  resetProjectsUi();
  setRights(rights);
  const data = { tasks: [], subteams: [], subsystems: [], users: [], dependencies: [], milestones: [M()], pages: [], blocks: [], activity: [], vendors: [], comments: [], links: [], buildRecords: [], events: [E()], hiddenSubteams: [] };
  usePmStore.getState().clearWorkspace();
  usePmStore.getState().hydrate({ projects: [{ id: "p", name: "SDM27", description: null }], projectData: { p: data }, activeProjectId: "p", currentUserId: "me", baselineOrg: { subteams: [], subsystems: [], users: [] }, client, roles: { p: "admin" } } as never);
});
afterEach(cleanup);

describe("a milestone somebody else changes meanwhile", () => {
  test("only what was typed is sent, the rest follows", async () => {
    render(<Mile />);
    theirs("milestones", "milestones", "m", { target_date: "2026-12-20", description: "A week more" });
    type("Name", "Review 2");
    await press("Save for everyone");
    expect(sent).toEqual([{ table: "milestones", patch: { name: "Review 2" } }]);
    expect(db.milestones![0]).toMatchObject({ target_date: "2026-12-20", description: "A week more" });
  });
  test("Undo leaves what was changed since, and says so", async () => {
    render(<Mile />);
    type("Name", "Review 2");
    fireEvent.change(screen.getByPlaceholderText("Notes"), { target: { value: "mine" } });
    await press("Save for everyone");
    // realtime has not told this window
    Object.assign(rowOf("milestones", "m")!, { name: "Review with judges", target_date: "2026-12-22" });
    sent = [];
    await undo();
    expect(sent).toEqual([{ table: "milestones", patch: { description: null } }]);
    expect(note()).toBe("Undone. The name was changed since, so it was left alone.");
    Object.assign(rowOf("milestones", "m")!, { name: "Review with judges" });
  });
  test("Undo of one that moved wholly writes nothing", async () => {
    render(<Mile />);
    type("Name", "Review 2");
    await press("Save for everyone");
    Object.assign(rowOf("milestones", "m")!, { name: "Judges" });
    sent = [];
    await undo();
    expect(sent).toEqual([]);
    expect(note()).toMatch(/changed since/i);
    expect(note()).not.toMatch(/^Undone/);
  });
  test("a refused Undo, and one that could not look, say so", async () => {
    render(<Mile />);
    type("Name", "Review 2");
    await press("Save for everyone");
    unread = true;
    await undo();
    expect(note()).toMatch(/^Not undone\. Could not look first/);
    unread = false; refuse = true;
    await undo();
    expect(note()).toMatch(/^Not undone/);
    expect(rowOf("milestones", "m")!.name).toBe("Review 2");
  });
  test("the same field in both hands is asked about", async () => {
    render(<Mile />);
    type("Name", "Review 2");
    theirs("milestones", "milestones", "m", { name: "Judges" });
    expect(screen.getByText(/Name is Judges now, it was Review/)).toBeTruthy();
    await press("Save for everyone");
    expect(sent).toEqual([]);
    await press("Use mine");
    await press("Save for everyone");
    expect(sent.map((s) => s.patch)).toEqual([{ name: "Review 2" }]);
  });
  test("a refused save keeps what was typed", async () => {
    render(<Mile />);
    type("Name", "Review 2");
    refuse = true;
    await press("Save for everyone");
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Review 2");
    expect(screen.getByRole("alert").textContent).toMatch(/Not saved/);
  });
});

describe("an event", () => {
  test("sends what was typed; Undo compares with the server", async () => {
    render(<Ev />);
    theirs("events", "calendar_events", "e", { date: "2026-12-03", type_tags: ["b"] });
    type("Name", "Meeting 2");
    await press("Save for everyone");
    expect(sent.map((s) => s.patch)).toEqual([{ title: "Meeting 2" }]);
    Object.assign(rowOf("calendar_events", "e")!, { title: "Other" });
    sent = [];
    await undo();
    expect(sent).toEqual([]);
    expect(note()).toMatch(/changed since/);
  });
});

describe("the name of a season", () => {
  test("is read first on save and on Undo", async () => {
    render(<NxScope host={false}><SeasonSheet rename /></NxScope>);
    type("Name", "SDM27 EV");
    await press("Rename for everyone");
    expect(sent.map((s) => s.patch)).toEqual([{ name: "SDM27 EV" }]);
    Object.assign(rowOf("projects", "p")!, { name: "Season 27" });
    sent = [];
    await undo();
    expect(sent).toEqual([]);
    expect(note()).toMatch(/changed since/);
  });
  test("somebody renamed it while the sheet was open", async () => {
    render(<NxScope host={false}><SeasonSheet rename /></NxScope>);
    type("Name", "SDM27 EV");
    Object.assign(rowOf("projects", "p")!, { name: "Season 27" });
    await press("Rename for everyone");
    expect(sent).toEqual([]);
    expect(screen.getByText(/Name is Season 27 now/)).toBeTruthy();
  });
  test("a refused rename is not called renamed", async () => {
    render(<NxScope host={false}><SeasonSheet rename /></NxScope>);
    type("Name", "SDM27 EV");
    refuse = true;
    await press("Rename for everyone");
    expect(note()).not.toMatch(/Renamed/);
    expect(screen.getByRole("alert")).toBeTruthy();
  });
});
