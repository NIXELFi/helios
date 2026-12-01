import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Car, CarJob, CarPicture, CarsState, Choice } from "../../../lib/car-pictures";
import type { UndoEnd } from "../undo";

const h = vi.hoisted(() => ({ q: null as unknown, heal: [] as unknown[], all: [] as unknown[], fail: false, menu: [] as unknown[], client: {} }));
vi.mock("@helios/auth", () => ({ useSupabaseClient: () => h.client, useUser: () => ({ id: "me" }) }));
vi.mock("../../../lib/useCarPictures", () => ({ useCarPictures: () => h.q, useCarHealing: (...a: unknown[]) => void h.heal.push(a) }));
vi.mock("../../../lib/car-pictures", async (real) => ({
  ...(await real<object>()),
  readAssemblies: async () => { if (h.fail) throw new Error("Failed to fetch"); return { all: h.all, folders: [], vaults: new Map() }; },
  readParts: async () => [],
}));
vi.mock("../../shell", () => ({ useModuleLive: () => true }));
vi.mock("../../kit", async (real) => ({ ...(await real<object>()), openMenu: (_: unknown, items: unknown[]) => { h.menu = items; }, openContextMenu: () => {} }));
import { NxScope } from "../../kit";
import { AdminContext, type AdminData } from "../data";
import { Cars, ChooseFile, factOf } from "../Cars";

const FILE = { id: "f1", name: "One.SLDASM", vaultId: "v", vault: "NOW", folderId: null, deleted: false, sha: "b", num: 4, size: 9 };
const PIC: CarPicture = { url: "data:image/png;base64,AAAA", width: 40, height: 30, kind: "cutout" };
let state: CarsState;
let undo: (() => Promise<UndoEnd>) | undefined;
let said: string[];
const book = { get: () => state, fetch: vi.fn(async () => {}), point: vi.fn(async (): Promise<string | null> => null), putBack: vi.fn(async () => {}), look: vi.fn(async () => ({ file_id: "f2" as string | null })) };
const show = (over: Partial<CarsState> = {}, manages = true) => {
  state = { supported: true, settled: true, cars: new Map<string, Car>([["ic", { projectId: "ic", fileId: "f1", file: FILE, pictureSha: "b" }]]), pictures: new Map([["ic", PIC]]), jobs: new Map(), ...over };
  h.q = { ...state, book, root: "/h" };
  const a = {
    can: () => manages, capsLoading: false, projectsQ: { loaded: true, refetch: () => {} }, projects: [{ id: "ic", name: "Car", program: "ic" }], mapQ: { loaded: true }, mapKeys: new Set(), subteams: [], people: [],
    note: { show: (n: { text: string }) => said.push(n.text) }, sayUndo: (t: string, u: typeof undo) => { said.push(t); undo = u; },
  } as unknown as AdminData;
  return render(<AdminContext.Provider value={a}><Cars teams={new Map()} whyNot={manages ? null : "Only someone who manages the structure changes this."} /></AdminContext.Provider>);
};
const item = (label: string) => (h.menu as { label: string; why?: string | null; run: () => void }[]).find((i) => i.label === label)!;
const openIt = () => fireEvent.click(screen.getByLabelText("Picture of Car"));
const art = () => document.querySelector("img.nx-ad-carart");
const pic = () => document.querySelector(".nx-ad-carpic > img");

beforeEach(() => { said = []; undo = undefined; h.menu = []; h.heal = []; h.fail = false; h.all = []; vi.clearAllMocks(); });
afterEach(cleanup);

describe("the cars", () => {
  it("draws the real picture, and says which file it is", () => {
    show();
    expect(pic()!.getAttribute("src")).toBe(PIC.url);
    expect(art()).toBeNull();
    expect(document.querySelector(".nx-ad-carpic")!.getAttribute("data-tip")).toBe("One.SLDASM, NOW, v4");
  });
  it("draws nothing until it is known which, so nothing is swapped", () => {
    show({ supported: null, settled: false, cars: new Map(), pictures: new Map() });
    expect(art()).toBeNull();
    expect(pic()).toBeNull();
  });
  it("an old server: the drawing, and no menu", () => {
    show({ supported: false, cars: new Map(), pictures: new Map() });
    expect(art()).not.toBeNull();
    expect(screen.queryByLabelText("Picture of Car")).toBeNull();
  });
  it("who may not change it sees the picture and no menu", () => {
    show({}, false);
    expect(pic()).not.toBeNull();
    expect(screen.queryByLabelText("Picture of Car")).toBeNull();
    expect(h.heal[0]).toEqual([true, false]);
  });
  it("no picture yet: the drawing, waiting", () => {
    show({ pictures: new Map(), cars: new Map([["ic", { projectId: "ic", fileId: "f1", file: FILE, pictureSha: null }]]) });
    expect(art()).not.toBeNull();
    screen.getByText("Waiting for a computer that has this file");
  });
  it("says how far the download is, and can be cancelled", () => {
    const cancel = vi.fn();
    show({ jobs: new Map<string, CarJob>([["ic", { phase: "downloading", done: 0.45, error: null, cancel }]]) });
    screen.getByText("Downloading, 45%");
    fireEvent.click(screen.getByText("Cancel"));
    expect(cancel).toHaveBeenCalled();
    openIt();
    expect(item("Get the picture again").why).toBe("Already getting it.");
  });
  it("an error has a way on", () => {
    show({ jobs: new Map<string, CarJob>([["ic", { phase: "looking", done: null, error: "HTTP 503", cancel: () => {} }]]) });
    fireEvent.click(screen.getByText("Try again"));
    expect(book.fetch).toHaveBeenCalledWith("ic", "/h");
  });
  it("Use the drawing, with Undo that looks first", async () => {
    show();
    openIt();
    await act(async () => item("Use the drawing").run());
    expect(book.point).toHaveBeenCalledWith("ic", null);
    expect(said).toEqual(["Car is drawn."]);
    book.look.mockResolvedValueOnce({ file_id: "f9" });
    expect(await undo!()).toMatch(/changed since/);
    expect(book.point).toHaveBeenCalledTimes(1);
    book.look.mockResolvedValueOnce({ file_id: null });
    expect(await undo!()).toBeNull();
    expect(book.point).toHaveBeenLastCalledWith("ic", "f1");
    expect(book.putBack).toHaveBeenCalledWith("ic", "f1", "b", PIC, "/h");
  });
  it("a refusal is said and nothing can be undone", async () => {
    show();
    openIt();
    book.point.mockResolvedValueOnce("not authorized to edit org structure");
    await act(async () => item("Use the drawing").run());
    expect(said[0]).toMatch(/^Not changed\./);
    expect(undo).toBeUndefined();
  });
  it("without a file there is nothing to get again", () => {
    show({ cars: new Map(), pictures: new Map() });
    openIt();
    expect(item("Get the picture again").why).toBe("No file is chosen.");
  });
  it("the fact for the tooltip", () => {
    const car: Car = { projectId: "ic", fileId: "f1", file: FILE, pictureSha: "a" };
    expect(factOf(car, true)).toBe("One.SLDASM, NOW, v4\nThe picture is of an older version.");
    expect(factOf({ ...car, file: { ...FILE, deleted: true } }, true)).toMatch(/Deleted list/);
    expect(factOf({ ...car, file: null }, true)).toBe("A file in a vault you cannot open");
    expect(factOf(undefined, false)).toBeUndefined();
  });
});

describe("choosing the file", () => {
  const C = (id: string, name: string, size: number): Choice => ({ id, name, vault: "NOW", where: "", num: 1, size, asm: /asm$/i.test(name) });
  const pick = vi.fn(async (): Promise<string | null> => null);
  const close = vi.fn();
  const open = async () => { render(<NxScope><ChooseFile project={{ id: "ic", name: "Car", program: "ic" }} car={undefined} onPick={pick} onClose={close} /></NxScope>); await act(async () => {}); };
  const field = () => screen.getByLabelText("Search the vaults");
  it("types, and Enter takes the only one left", async () => {
    h.all = [C("a", "Whole car.SLDASM", 9), C("b", "Wing.SLDASM", 5)];
    await open();
    fireEvent.change(field(), { target: { value: "whole" } });
    await act(async () => { fireEvent.keyDown(field(), { key: "Enter" }); });
    expect(pick).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }));
    expect(close).toHaveBeenCalled();
  });
  it("stays open with the reason when it was refused", async () => {
    h.all = [C("a", "Whole car.SLDASM", 9)];
    pick.mockResolvedValueOnce("that file is in the Deleted list");
    await open();
    await act(async () => { fireEvent.keyDown(field(), { key: "Enter" }); });
    expect(screen.getByRole("alert").textContent).toMatch(/Deleted list/);
    expect(close).not.toHaveBeenCalled();
  });
  it("nothing chosen, nothing done; nothing found says so", async () => {
    h.all = [C("a", "Whole car.SLDASM", 9), C("b", "Wing.SLDASM", 5)];
    await open();
    fireEvent.click(screen.getByText("Use this file"));
    fireEvent.change(field(), { target: { value: "zzz" } });
    screen.getByText("No assembly or part is called that.");
    expect(pick).not.toHaveBeenCalled();
  });
  it("did not load: try again", async () => {
    h.fail = true;
    await open();
    await waitFor(() => screen.getByText("The vaults did not load."));
    h.fail = false;
    h.all = [C("a", "Whole car.SLDASM", 9)];
    await act(async () => { fireEvent.click(screen.getByText("Try again")); });
    expect(screen.queryByText("The vaults did not load.")).toBeNull();
  });
});
