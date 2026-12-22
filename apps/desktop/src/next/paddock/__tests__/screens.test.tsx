import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { TABLES, db, draftsFrom, noTires, record, type FolderScan, type Issue, type Part, type RunMetrics, type ScannedRun, type Session, type Tire } from "@helios/paddock";
import { db as sheets, makeSetup } from "@helios/setup";
import { NxScope } from "../../kit";
import { ShellContext, type NextShell } from "../../shell/context";
import { ModuleIdContext } from "../../shell/keys";
import { Words } from "../../bench/Form";
import { HubProvider, useHub } from "../hub";
import { DayScreen } from "../Day";
import { ImportScreen } from "../Import";
import { ProblemsScreen } from "../Problems";
import { TiresScreen } from "../Tires";
import { curveProblem, readCurve } from "../parts/Life";

let hub: ReturnType<typeof useHub>;
const shell = { s: { prefs: {} }, open: () => {} } as unknown as NextShell;
function Peek() { hub = useHub(); return null; }
const show = (screen: ReactNode) => render(<NxScope><ShellContext.Provider value={shell}><ModuleIdContext.Provider value="paddock"><HubProvider loading={null}><Peek />{screen}</HubProvider></ModuleIdContext.Provider></ShellContext.Provider></NxScope>);
const day = (o: Partial<Session> = {}): Session => ({ ...record(), car: "SDM26", name: "Brake test", date: "2026-11-14", location: "", condition: "dry", folder: "", ambient_c: null, track_c: null, humidity_pct: null, wind_kmh: null, fuel_used_l: null, setup_id: "", tires: noTires(), notes: "", ...o });
const pick = async (field: RegExp, name: string) => {
  fireEvent.click(await screen.findByRole("button", { name: field }));
  const item = await waitFor(() => { const e = [...document.querySelectorAll("[role^=menuitem]")].find((x) => x.textContent === name); if (!e) throw new Error(`no ${name}`); return e; });
  fireEvent.click(item);
};

beforeEach(async () => {
  hub = undefined as never;
  Element.prototype.scrollIntoView = () => {};
  localStorage.clear();
  for (const t of TABLES) await db.table(t).clear();
  await sheets.setups.clear();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

test("the setup of a day can be cleared again", async () => {
  const s = makeSetup("car", { label: "Base" });
  await sheets.setups.add(s);
  const d = day({ setup_id: s.id });
  await db.sessions.add(d);
  show(<DayScreen id={d.id} />);
  await pick(/^Setup, Base/, "Not known");
  await waitFor(async () => expect((await db.sessions.get(d.id))!.setup_id).toBe(""));
  expect(Date.parse((await db.sessions.get(d.id))!.updated_at!)).toBeGreaterThanOrEqual(Date.parse(d.created_at));
});
test("the part of a problem can be cleared again", async () => {
  const p = { ...record(), car: "SDM26", name: "Chain", serial: "", system: "Drivetrain", installed_on: "", removed_on: "", prior_km: 0, prior_hours: 0, life_km: null, life_hours: null, notes: "" } as Part;
  const i: Issue = { ...record(), car: "SDM26", date: "2026-11-14", session_id: "", part_id: p.id, system: "Drivetrain", title: "Chain off", severity: "minor", description: "", cause: "", fix: "", fixed_on: "", downtime_min: null };
  await db.sessions.add(day()); await db.parts.add(p); await db.issues.add(i);
  show(<ProblemsScreen id={i.id} />);
  await pick(/^Part, Chain/, "Not a tracked part");
  await waitFor(async () => expect((await db.issues.get(i.id))!.part_id).toBe(""));
});
test("typed depths stay when they could not be saved, and go when they were", async () => {
  const t: Tire = { ...record(), serial: "26-R20-SLK-001", set_name: "SET 1", corner: "fl", compound: "R20", kind: "SLK", grade: "A", date_code: "", size: "", weight_kg: null, circumference_mm: null, mounted: true, new_depth_mm: null, min_depth_mm: null, prior_km: 0, status: "active", notes: "" };
  await db.tires.add(t);
  show(<TiresScreen />);
  fireEvent.click(await screen.findByRole("button", { name: "Measure" }));
  const inner = () => screen.queryByRole<HTMLInputElement>("textbox", { name: /inner$/i });
  fireEvent.change(inner()!, { target: { value: "4.5" } });
  fireEvent.blur(inner()!);
  const table = db.table("measurements");
  const put = vi.spyOn(table, "bulkPut").mockRejectedValueOnce(new Error("disk full"));
  const real = db.table.bind(db);
  vi.spyOn(db, "table").mockImplementation(((n: string) => (n === "measurements" ? table : real(n))) as typeof db.table);
  fireEvent.click(screen.getByRole("button", { name: "Save readings" }));
  await waitFor(() => expect(document.body.textContent).toContain("That was not saved."));
  expect(inner()?.value).toBe("4.5");
  // Pressed twice, saved once.
  fireEvent.click(screen.getByRole("button", { name: "Save readings" }));
  fireEvent.click(screen.getByRole("button", { name: /Save readings/ }));
  await waitFor(() => expect(inner()).toBeNull());
  expect(put).toHaveBeenCalledTimes(2);
  expect((await db.measurements.toArray()).map((m) => m.inner_mm)).toEqual([4.5]);
});

test("a curve line is read, or said to be unreadable", () => {
  expect(readCurve("1,000  328\n1000000, 192\n1e7,150\n1000,328")).toEqual([[1000, 328], [1000, 328], [1e6, 192], [1e7, 150]]);
  expect(curveProblem("1,000  328\n\n1000,328\n")).toBeNull();
  // Could be one number or two.
  for (const bad of ["100,328", "1,000,328", "1000", "cycles stress"]) {
    expect(readCurve(bad)).toEqual([]);
    expect(curveProblem(`1,000  328\n${bad}`)).toContain(`"${bad}"`);
  }
});
test("longer words: Escape drops them, and what cannot be read is kept in the field, not saved", () => {
  const save = vi.fn();
  render(<Words label="Curve" value="was" validate={(t) => (t.includes("?") ? "Cannot read that." : null)} onCommit={save} />);
  const box = screen.getByRole<HTMLTextAreaElement>("textbox");
  act(() => box.focus());
  fireEvent.change(box, { target: { value: "typed" } });
  fireEvent.keyDown(box, { key: "Escape" });
  act(() => box.blur());
  expect(box.value).toBe("was");
  fireEvent.change(box, { target: { value: "what?" } });
  fireEvent.blur(box);
  expect(save).not.toHaveBeenCalled();
  expect(box.value).toBe("what?");
  expect(screen.getByRole("alert").textContent).toBe("Cannot read that.");
  fireEvent.change(box, { target: { value: "good" } });
  fireEvent.blur(box);
  expect(save.mock.calls).toEqual([["good"]]);
  expect(screen.queryByRole("alert")).toBeNull();
});

const run = (session: string): ScannedRun => ({ session, name: "1", path: `${session}/1.csv`, format: "csv", fingerprint: session, driverHint: null, metrics: { distanceM: 1000, engineS: 60 } as RunMetrics });
const scan = (...keys: string[]): FolderScan => ({ root: "C:/Logs/Testing", sessions: keys.map((key, i) => ({ key, name: key, year: 2026, month: 11, day: 14 + i })), runs: keys.map(run), errors: [], unconverted: [] });
async function review(...keys: string[]) {
  show(<ImportScreen />);
  await waitFor(() => expect(hub).toBeTruthy());
  await screen.findByText("No folder has been read.");
  const s = scan(...keys), found = { scan: s, drafts: draftsFrom(s, await db.sessions.toArray()) };
  act(() => hub.setFound(found));
  return found;
}
test("the car is asked for new days only", async () => {
  await db.sessions.add(day({ folder: "C:/Logs/Testing/11_14_26" }));
  await review("11_14_26");
  await screen.findByText("Updates the one here.");
  expect(screen.queryByRole("textbox", { name: "Car" })).toBeNull();
  cleanup();
  await review("11_14_26", "11_15_26");
  expect(await screen.findByRole("textbox", { name: "Car" })).toBeTruthy();
  expect(document.body.textContent).toContain("Days that are already here keep their car.");
});
test("a day deleted while its folder was looked at stays deleted, and that is said", async () => {
  await db.sessions.add(day({ folder: "C:/Logs/Testing/11_14_26" }));
  await review("11_14_26", "11_15_26");
  await act(async () => { await db.sessions.clear(); });
  fireEvent.click(await screen.findByRole("button", { name: "Save 2 test days" }));
  const said = vi.fn();
  await waitFor(async () => expect(await db.sessions.count()).toBe(1));
  await waitFor(() => { said(hub.note.note?.text); expect(hub.note.note?.text).toContain("1 test day was deleted meanwhile and stays deleted."); });
  expect((await db.sessions.toArray())[0]!.folder).toBe("C:/Logs/Testing/11_15_26");
});
test("opening a file says what was added, updated and kept", async () => {
  const d = day({ updated_at: "2026-12-01T00:00:00.000Z" });
  await db.sessions.add(d);
  show(null);
  await waitFor(() => expect(hub?.sessions.length).toBe(1));
  const file = { text: async () => JSON.stringify({ kind: "helios-paddock", sessions: [{ ...d, notes: "old", updated_at: "2026-11-20T00:00:00.000Z" }, day()], setup: { setups: [makeSetup("car")] } }) } as File;
  await act(() => hub.openFile(file));
  expect(hub.note.note?.text).toBe("2 records added. 1 was left as it is here, because the file's is not newer.");
});
