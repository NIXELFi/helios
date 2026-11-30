import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fs = vi.hoisted(() => ({ files: {} as Record<string, string>, fail: null as string | null, links: [] as string[], fire: () => {} }));
vi.mock("@tauri-apps/plugin-fs", () => ({
  readDir: async (dir: string) => {
    if (fs.fail && dir === "/kb") throw new Error(fs.fail);
    const seen = new Map<string, boolean>();
    for (const p of Object.keys(fs.files)) {
      if (!p.startsWith(`${dir}/`)) continue;
      const rest = p.slice(dir.length + 1);
      const i = rest.indexOf("/");
      seen.set(i < 0 ? rest : rest.slice(0, i), i >= 0);
    }
    return [...[...seen].map(([name, isDirectory]) => ({ name, isDirectory, isFile: !isDirectory, isSymlink: false })), ...(dir === "/kb" ? fs.links.map((name) => ({ name, isDirectory: false, isFile: false, isSymlink: true })) : [])];
  },
  readTextFile: async (p: string) => fs.files[p] ?? "",
  stat: async () => ({ mtime: new Date(2026, 10, 1) }),
  readFile: async () => new Uint8Array([1]),
  watchImmediate: async (_r: string, cb: () => void) => {
    fs.fire = cb;
    return () => {};
  },
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(async () => "/kb") }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => undefined), isTauri: () => false }));
let place: unknown = { home: true };
let bump = () => {};
const go = vi.fn((p: unknown) => {
  place = p;
  bump();
});
const keys: Record<string, unknown> = {};
vi.mock("../../shell", async () => {
  const React = await import("react");
  return {
    useModuleActive: () => true,
    useModuleLive: () => false,
    useModuleKeys: (m: Record<string, unknown>) => void Object.assign(keys, m),
    useCommands: () => {},
    useSearchSource: () => {},
    useShell: () => ({ open: vi.fn(), openSearch: vi.fn() }),
    useModulePlace: () => {
      const [, set] = React.useState(0);
      bump = () => set((n) => n + 1);
      return [place, go, false];
    },
    ModuleBar: ({ title, sub }: { title: string; sub?: string }) => <div><h6>{title}</h6><i>{sub}</i></div>,
    ModulePlaces: ({ children }: { children: React.ReactNode }) => <nav>{children}</nav>,
    Place: ({ label, count }: { label: string; count?: number }) => <button>{label}{count !== undefined ? ` ${count}` : ""}</button>,
    PlaceHead: ({ children }: { children: React.ReactNode }) => <b>{children}</b>,
  };
});

import { NxScope, __resetLayers } from "../../kit";
import { __resetVaultRoot } from "../../../modules/amethyst/data/useVaultRoot";
import { useKbVault } from "../../../modules/amethyst/data/useVault";
import Engine from "../Engine";
import { NO_SEARCH, findNotes, searching } from "../Side";
import { graphOf, notesState, settle, togglePin, useMemory } from "../store";
import { folderFact, matrixOf, onEveryCar, plainBody, shortRoot } from "../words";
import { View } from "../View";

const note = (title: string, car: string, team: string, body = "") => `---\ntitle: ${title}\ncar: ${car}\nsubteam: ${team}\ntype: design\n---\n${body}`;
Element.prototype.scrollIntoView = () => {};
window.matchMedia = ((q: string) => ({ matches: q.includes("min-width"), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as never;
beforeEach(() => {
  __resetLayers();
  __resetVaultRoot();
  localStorage.clear();
  localStorage.setItem("helios:kb:root", "/kb");
  fs.fail = null;
  fs.links = [];
  fs.files = {
    "/kb/Home.md": "Start at [[SDM27/Suspension/Upright]].",
    "/kb/SDM27/Suspension/Upright.md": note("Upright", "SDM27", "Suspension", "## Loads\nBraking wins. See [[SDM27/Brakes/Caliper#Ears]] and [[Nobody]]."),
    "/kb/SDM26/Suspension/Upright.md": note("Upright 26", "SDM26", "Suspension", "Older."),
    "/kb/SDM27/Brakes/Caliper.md": note("Caliper", "SDM27", "Brakes", "## Ears\nBraking again."),
  };
  place = { home: true };
  go.mockClear();
});
const show = () => render(<NxScope><Engine onScreen /><View /></NxScope>);

describe("notes words", () => {
  it("shortens a path on both systems", () => {
    expect(shortRoot("/Users/maya/SDM/Notes")).toBe("~/SDM/Notes");
    expect(shortRoot("C:\\Users\\maya\\Notes")).toBe("~/Notes");
    expect(shortRoot("D:/Notes")).toBe("D:/Notes");
  });
  it("cleans a line of context", () => {
    expect(plainBody("# A\n> [!warning] Careful\n- [ ] do [[x/y|it]] `now` ![[p.png]]").trim()).toBe("A Careful do it now");
  });
});

describe("reading the folder", () => {
  it("an unreadable folder is an error, not an empty one", async () => {
    fs.fail = "EACCES";
    show();
    expect(await screen.findByText(/cannot be read/)).toBeTruthy();
    expect(screen.queryByText(/0 notes/)).toBeNull();
    fs.fail = null;
    await act(async () => fireEvent.click(screen.getByText("Try again")));
    expect(await screen.findByText("What the team knows")).toBeTruthy();
  });
  it("says what it did not read", async () => {
    fs.links = ["linked"];
    show();
    expect(await screen.findByText("linked")).toBeTruthy();
  });
  it("a change on disk waits while another module is on screen", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { result, rerender } = renderHook(({ live }) => useKbVault("/kb", live), { initialProps: { live: false } });
    await waitFor(() => expect(result.current.vault?.notes.length).toBe(4));
    fs.files["/kb/New.md"] = "x";
    act(() => fs.fire());
    await act(async () => void (await vi.advanceTimersByTimeAsync(1000)));
    expect(result.current.vault?.notes.length).toBe(4);
    rerender({ live: true });
    await waitFor(() => expect(result.current.vault?.notes.length).toBe(5));
    vi.useRealTimers();
  });
  it("asks for the folder once, and forgets nothing on disk", async () => {
    localStorage.removeItem("helios:kb:root");
    __resetVaultRoot();
    show();
    await act(async () => fireEvent.click(await screen.findByText("Choose folder...")));
    expect(await screen.findByText("What the team knows")).toBeTruthy();
    expect(localStorage.getItem("helios:kb:root")).toBe("/kb");
  });
});

describe("notes", () => {
  it("counts by car and subteam, finds the same note on other cars, and searches", async () => {
    show();
    await screen.findByText("What the team knows");
    const v = notesState().vault!;
    expect(folderFact(v)).toBe("4 notes, 2 cars.");
    const m = matrixOf(v)!;
    expect(m.cars).toEqual(["SDM26", "SDM27"]);
    expect(m.rows.map((r) => [r.team, ...r.counts])).toEqual([["Brakes", 0, 1], ["Suspension", 1, 1]]);
    const up = v.resolve.get("sdm27/suspension/upright")!;
    expect(onEveryCar(v, up).map((n) => n.id)).toEqual(["SDM26/Suspension/Upright", "SDM27/Suspension/Upright"]);
    expect(searching(NO_SEARCH)).toBe(false);
    expect(findNotes(v, notesState().index!, { ...NO_SEARCH, text: "braking", facets: { car: "SDM27", subteam: "Brakes", type: "" } }).map((n) => n.title)).toEqual(["Caliper"]);
    const g = graphOf(v);
    for (let i = 0; i < 400 && !settle(g, 50); i++);
    expect(settle(g, 1)).toBe(true);
    expect(g.model.edges).toHaveLength(2);
    expect(graphOf(v)).toBe(g);
  });
  it("opens links, lands on headings, and says when nobody wrote it", async () => {
    place = { note: "SDM27/Suspension/Upright" };
    show();
    const link = await screen.findByText("Caliper", { selector: "a" });
    fireEvent.click(link);
    expect(go).toHaveBeenLastCalledWith({ note: "SDM27/Brakes/Caliper", heading: "Ears", find: undefined });
    place = { note: "SDM27/Suspension/Upright" };
    act(() => bump());
    fireEvent.click(await screen.findByText("Nobody", { selector: "a" }));
    expect(await screen.findByText("No note named Nobody.")).toBeTruthy();
    expect(screen.getByText("Linked from")).toBeTruthy();
  });
  it("a note that is gone says so", async () => {
    place = { note: "SDM27/Gone" };
    show();
    expect(await screen.findByText("Gone is not in the folder any more.")).toBeTruthy();
  });
  it("pins by folder", () => {
    const { result } = renderHook(() => useMemory("/kb"));
    act(() => togglePin("/kb", "A"));
    expect(result.current.pins).toEqual(["A"]);
    act(() => togglePin("/other", "B"));
    expect(result.current.pins).toEqual(["A"]);
    act(() => togglePin("/kb", "A"));
    expect(result.current.pins).toEqual([]);
  });
});
