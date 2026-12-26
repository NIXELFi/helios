/** Subteams and subsystems: said only once the server has it, and a refusal keeps what was typed. */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { User } from "@helios/pm-ui";
import { usePmStore } from "@pm/lib/pmStore";
import { recallSharing, rememberSharing } from "@pm/lib/subsystemSharing";
import { NxScope } from "../../kit";
import { setRights } from "../actions";
import type { Rights } from "../model/rules";
import { RemoveSubteamSheet, SubsystemsSheet, SubteamSheet } from "../parts/Sheets";
import { resetProjectsUi, useUi } from "../state";

const SUS = { id: "sus", name: "Suspension", code: "SUS", slug: "sus", color: null };
const AER = { id: "aer", name: "Aero", code: "AER", slug: "aer", color: null };
const DMP = { id: "dmp", subteam_id: "sus", parent_subsystem_id: null, name: "Dampers", code: "DMP", color: null };
const ME: User = { id: "me", name: "Me Person", email: null };
const rights = { me: "me", role: "admin", can: () => true, canAnywhere: () => true, checking: false } as Rights;

/** The server, which answers when it is told to. */
let answer: (refusal: string | null) => Promise<void>;
beforeEach(() => {
  localStorage.clear();
  resetProjectsUi();
  setRights(rights);
  const waiting: ((v: unknown) => void)[] = [];
  answer = (refusal) => act(async () => { for (const go of waiting.splice(0)) go(refusal ? { data: null, error: { message: refusal } } : { data: [{ id: "x" }], error: null }); await new Promise((r) => setTimeout(r, 0)); });
  const chain = (): object => new Proxy({}, { get: (_t, k) => (k === "then" ? (f: (v: unknown) => unknown) => new Promise((r) => waiting.push(r)).then(f) : () => chain()) });
  const client = { schema: () => ({ from: () => chain(), rpc: () => chain() }), from: () => chain(), rpc: () => chain() };
  const org = { subteams: [SUS, AER], subsystems: [DMP], users: [ME] };
  const data = { ...org, tasks: [], dependencies: [], milestones: [], pages: [], blocks: [], activity: [], vendors: [], comments: [], links: [], buildRecords: [], events: [], hiddenSubteams: [] };
  usePmStore.getState().clearWorkspace();
  usePmStore.getState().hydrate({ projects: [{ id: "p", name: "S", description: null }], projectData: { p: data }, activeProjectId: "p", currentUserId: "me", baselineOrg: org, client, roles: { p: "admin" } } as never);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const note = () => useUi.getState().note?.text ?? null;
const press = (name: string | RegExp) => act(async () => { fireEvent.click(screen.getAllByRole("button", { name }).at(-1)!); });
const type = (text: string) => fireEvent.change(screen.getByLabelText("Name"), { target: { value: text } });
const typed = () => (screen.getByLabelText("Name") as HTMLInputElement).value;
/** As the module shows it: gone once it closes itself. */
function Subteam({ edit }: { edit: string | null }) { return useUi((s) => s.sheet) ? <SubteamSheet editId={edit} rights={rights} /> : null; }
function Remove() { return useUi((s) => s.sheet) ? <RemoveSubteamSheet id="sus" rights={rights} /> : null; }
const open = () => useUi.getState().showSheet({ kind: "subteam" } as never);

test.each([["Add", null, "Brakes added."], ["Save", "sus", "Brakes saved."]] as const)("%s: refused keeps the sheet and the name; accepted says it once", async (button, edit, done) => {
  open();
  render(<NxScope><Subteam edit={edit} /></NxScope>);
  type("Brakes");
  await press(button);
  expect(note()).toBeNull();
  await answer("Not allowed.");
  expect(typed()).toBe("Brakes");
  expect(screen.getByRole("alert").textContent).toMatch(/Not allowed\./);
  expect(note()).toBeNull();
  // Said here: the foot of the module does not say it again.
  expect(usePmStore.getState().lastWriteError).toBeNull();
  await press(button);
  await answer(null);
  expect(note()).toBe(done);
  expect(useUi.getState().sheet).toBeNull();
});

test("Remove: refused puts it back and says why; accepted says it", async () => {
  open();
  render(<NxScope><Remove /></NxScope>);
  await press("Remove");
  expect(note()).toBeNull();
  // The list let go of it already; the question stays until there is an answer.
  expect(screen.getByRole("dialog")).toBeTruthy();
  await answer("Not allowed.");
  expect(screen.getByRole("alert").textContent).toMatch(/Not allowed\./);
  expect(note()).toBeNull();
  expect(usePmStore.getState().subteams.map((s) => s.id)).toContain("sus");
  await press("Remove");
  await answer(null);
  expect(note()).toBe("Suspension removed.");
  expect(useUi.getState().sheet).toBeNull();
});

test("a subsystem refused stays in its fields; one that would not go keeps whom it is shared with", async () => {
  rememberSharing("p", { dmp: ["aer"] });
  render(<NxScope><SubsystemsSheet rights={rights} /></NxScope>);
  type("Springs");
  await press("Add subsystem");
  await answer("Not allowed.");
  expect(typed()).toBe("Springs");
  expect(screen.getByRole("alert").textContent).toMatch(/Not allowed\./);
  await press("Add subsystem");
  await answer(null);
  expect(typed()).toBe("");
  expect(screen.queryByRole("alert")).toBeNull();

  const del = () => act(async () => { fireEvent.click(screen.getAllByRole("button", { name: /^Remove/ })[0]!); });
  await del();
  await del();
  await answer("Not allowed.");
  expect(recallSharing("p")).toEqual({ dmp: ["aer"] });
  expect(screen.getByRole("alert").textContent).toMatch(/Not allowed\./);
  await del();
  await del();
  await answer(null);
  expect(recallSharing("p")).toEqual({});
});

test("closed before the answer: a refusal is still said, at the foot of the module", async () => {
  open();
  render(<NxScope><Subteam edit={null} /></NxScope>);
  type("Brakes");
  await press("Add");
  await press("Cancel");
  await answer("Not allowed.");
  expect(usePmStore.getState().lastWriteError?.message).toMatch(/Not allowed\./);
  expect(note()).toBeNull();
});
