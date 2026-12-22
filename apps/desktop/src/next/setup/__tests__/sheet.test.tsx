import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TABLE_NAMES, db, exportText, makeSetup, makeVehicle, type Setup } from "@helios/setup";
import { NxScope } from "../../kit";
import { ShellContext, type NextShell } from "../../shell/context";
import { ModuleIdContext } from "../../shell/keys";
import { HubProvider, useHub } from "../hub";
import { SheetScreen } from "../Sheet";

let hub: ReturnType<typeof useHub>;
const shell = { s: { prefs: {} }, open: () => {} } as unknown as NextShell;
function Peek() { hub = useHub(); return null; }
const car = makeVehicle({ name: "SDM26" });
let setup: Setup;
const psi = async () => (await db.setups.get(setup.id))!.corners.fl.pressure_psi;

beforeEach(async () => {
  hub = undefined as never;
  Element.prototype.scrollIntoView = () => {};
  for (const t of TABLE_NAMES) await db.table(t).clear();
  setup = makeSetup(car.id, { label: "Base" });
  setup.corners.fl.pressure_psi = 10;
  await db.vehicles.add(car);
  await db.setups.add(setup);
  render(<NxScope><ShellContext.Provider value={shell}><ModuleIdContext.Provider value="setup"><HubProvider loading={null}><Peek /><SheetScreen /></HubProvider></ModuleIdContext.Provider></ShellContext.Provider></NxScope>);
  await screen.findByRole("grid");
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const cell = () => [...document.querySelectorAll<HTMLElement>("td[role=gridcell]")].find((td) => td.textContent === "10")!;
// jsdom has no PointerEvent, and without one the button is not known.
const press = (el: Element) => fireEvent(el, new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
/** Opens the pressure cell and types in it. */
function type(text: string) {
  const td = cell();
  press(td);
  fireEvent.doubleClick(td);
  const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Pressure, front, Base" });
  expect(document.activeElement).toBe(input);
  fireEvent.change(input, { target: { value: text } });
  return input;
}
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 30)));

test("Escape in a cell leaves the value as it was", async () => {
  const update = vi.spyOn(db.setups, "update");
  fireEvent.keyDown(type("12"), { key: "Escape" });
  await settle();
  expect(await psi()).toBe(10);
  expect(update).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(screen.getByRole("grid"));
  // The next edit is not held back by the one that was dropped.
  const next = type("13");
  act(() => next.blur());
  await waitFor(async () => expect(await psi()).toBe(13));
});
test.each([
  ["Enter", (i: HTMLInputElement) => fireEvent.keyDown(i, { key: "Enter" })],
  ["Tab", (i: HTMLInputElement) => fireEvent.keyDown(i, { key: "Tab" })],
  ["a click on another cell", () => press(document.querySelectorAll("td[role=gridcell]")[7]!)],
  ["a click elsewhere", (i: HTMLInputElement) => act(() => i.blur())],
])("%s saves what was typed, once", async (_name, leave) => {
  const edits = vi.spyOn(db.setups, "update"), table = vi.spyOn(db, "table");
  leave(type("12"));
  await waitFor(async () => expect(await psi()).toBe(12));
  await settle();
  expect(edits.mock.calls.length + table.mock.calls.filter(([t]) => t === "setups").length).toBe(1);
});
test("opening a file says what was added, updated and kept", async () => {
  const at = (s: Setup, updated_at: string) => ({ ...s, updated_at });
  const text = await exportText(), d = JSON.parse(text) as { setups: Setup[] };
  const file = (x: unknown) => ({ text: async () => JSON.stringify(x) }) as File;
  await act(() => hub.openFile(file(d)));
  expect(document.body.textContent).toContain("Nothing new in that file.");
  await act(() => hub.openFile(file({ ...d, setups: [at({ ...setup, label: "Older" }, "2020-01-01T00:00:00.000Z"), makeSetup(car.id)] })));
  expect(document.body.textContent).toContain("1 record added. 1 was left as it is here, because the file's is not newer.");
  await act(() => hub.openFile(file({ ...d, setups: [at({ ...setup, label: "Newer" }, "2099-01-01T00:00:00.000Z")] })));
  expect(document.body.textContent).toContain("1 record updated.");
  await act(() => hub.openFile(file({ kind: "helios-paddock", runs: [{ id: "r" }] })));
  expect(document.body.textContent).toContain("That file was not saved by Setup.");
});
