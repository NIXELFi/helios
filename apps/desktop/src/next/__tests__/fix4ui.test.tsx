// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, renderHook } from "@testing-library/react";
import { DataList, NO_SELECTION, NxScope, PictureGrid, columnWidths, type Column } from "../kit";
import { homeIn } from "../shell/bar";
import { useCommandList, type Command } from "../shell/commands";
import { ShellContext, type NextShell } from "../shell/context";
import type { ProviderProps } from "../shell/registry";
import { NOTE_COLUMNS } from "../notes/ListPage";
import { NotesProvider } from "../notes/Provider";
import { CfdSearch } from "../cfd/Provider";
import { SimProvider } from "../sim/Provider";
import { GAME_NAMES, GamesProvider } from "../games/Provider";
import { GAMES } from "../../modules/games/registry";
import { fileCommands, putBackLocalWhy } from "../vault/menus";
import { deletedByPath, type Row, type RowGroup } from "../vault/rows";
import { saidProp } from "../vault/FileInspector";
import { nameList } from "../vault/PlanInspector";
import { useHeldGroups } from "../vault/useHeldGroups";

afterEach(cleanup);
const noop = () => {};
const at = (file: string) => readFileSync(join(__dirname, "..", file), "utf8");

describe("a list never needs more room than it has", () => {
  const SETS: Record<string, readonly Column<never>[]> = {
    notes: NOTE_COLUMNS as unknown as Column<never>[],
    low: [
      { id: "a", head: "", width: "flex", min: 180, cell: noop as never },
      { id: "b", head: "", width: 300, winWidth: 340, hideBelow: 1, cell: noop as never },
      { id: "c", head: "", width: 90, hideBelow: 2, cell: noop as never },
      { id: "d", head: "", width: 84, winWidth: 96, cell: noop as never },
    ],
  };
  for (const [name, cols] of Object.entries(SETS)) {
    it(`${name}, every width from 420 to 900, Mac and Windows`, () => {
      for (const os of ["mac", "win"] as const) {
        for (let w = 420; w <= 900; w++) {
          const r = columnWidths(cols, w, {}, os);
          expect(r.need, `${os} ${w}`).toBeLessThanOrEqual(w);
          expect(r.cols.some((c) => c.id === cols[0]!.id)).toBe(true);
          // One that may not go is there at every width.
          for (const c of cols) if (!c.hideBelow) expect(r.cols).toContain(c);
        }
      }
    });
  }
  it("the column that may go first goes first", () => {
    expect(columnWidths(SETS.low!, 420, {}, "mac").cols.map((c) => c.id)).toEqual(["a", "d"]);
    expect(columnWidths(SETS.low!, 640, {}, "mac").cols.map((c) => c.id)).toEqual(["a", "b", "d"]);
  });
  it("a width somebody dragged gives way before a column goes", () => {
    const r = columnWidths(NOTE_COLUMNS, 560, { team: 500 }, "mac");
    expect(r.cols.some((c) => c.id === "team")).toBe(true);
    expect(r.template).toContain("minmax(48px, 500px)");
    expect(r.need).toBeLessThanOrEqual(560);
  });
});

describe("an empty list", () => {
  it("is not a grid, and the message is in it", () => {
    const { container } = render(<NxScope><DataList<string> label="L" groups={[]} getId={(x) => x} getLabel={(x) => x} columns={[{ id: "n", head: "", width: "flex", cell: (x) => x }]} selection={NO_SELECTION} onSelect={noop} empty={<button>New</button>} /></NxScope>);
    expect(container.querySelector("[role=grid]")).toBeNull();
    const body = container.querySelector(".nx-listbody")!;
    expect(body.getAttribute("role")).toBe("group");
    expect(body.hasAttribute("aria-rowcount")).toBe(false);
    expect(body.hasAttribute("aria-multiselectable")).toBe(false);
  });
  it("neither is an empty gallery a listbox", () => {
    const { container } = render(<NxScope><PictureGrid<string> label="L" groups={[]} getId={(x) => x} getLabel={(x) => x} picture={() => null} caption={() => null} selection={NO_SELECTION} onSelect={noop} empty={<p>None</p>} /></NxScope>);
    expect(container.querySelector("[role=listbox]")).toBeNull();
  });
});

describe("the keyboard on a tile looks like nothing else", () => {
  const css = at("styles/kit.css");
  it("its ring stands outside the one of the selection, with a gap", () => {
    const sel = /\[data-tile\]\[aria-selected="true"\] \[data-tilepic\] \{ box-shadow: 0 0 0 2px var\(--nx-insp\), 0 0 0 (\d+)px/.exec(css)!;
    const focus = /\[data-tile\]\[aria-selected="true"\]:focus-visible \[data-tilepic\] \{ outline-offset: (\d+)px/.exec(css)!;
    expect(Number(focus[1])).toBeGreaterThanOrEqual(Number(sel[1]) + 2);
  });
  it("Today, the version strip and the CFD runs use it and have no ring of their own", () => {
    for (const f of ["today/Film.tsx", "kit/Strip.tsx", "cfd/parts/RunStrip.tsx", "cfd/Studies.tsx"]) {
      expect(at(f)).toMatch(/data-tile\b/);
      expect(at(f)).toContain("data-tilepic");
    }
    expect(at("today/today.css")).not.toMatch(/nx-td-fi[^{]*focus-visible/);
    expect(at("cfd/cfd.css")).not.toMatch(/nx-cf-run[^{]*focus-visible/);
  });
});

describe("where the keyboard lands", () => {
  const scene = (html: string) => {
    document.body.innerHTML = `<div class="nx-app"><section id="s">${html}</section></div>`;
    return homeIn(document.getElementById("s")!, () => true);
  };
  it("never on a verb", () => {
    const el = scene(`<div data-pane tabindex="-1" id="body"><button class="nx-btn">Run again and keep them</button></div>`);
    expect(el?.id).toBe("body");
  });
  it("on the plot, past the buttons before it", () => {
    expect(scene(`<div data-pane tabindex="-1"><button class="nx-tb">Save</button><div id="plot" role="slider" tabindex="0"></div></div>`)?.id).toBe("plot");
  });
  it("never in a field or on the view control", () => {
    expect(scene(`<div data-pane tabindex="-1" id="body"><span class="nx-seg"><button tabindex="0">Form</button></span><input tabindex="0"></div>`)?.id).toBe("body");
  });
});

describe("commands before a module was opened", () => {
  const props = (visited: string[]): Omit<ProviderProps, "children"> => ({ enabled: true, visited: new Set(visited) as never, active: "today" });
  const open = vi.fn();
  const shell = { open, s: { user: null } } as unknown as NextShell;
  const titles = (P: React.ComponentType<ProviderProps>, visited: string[]): readonly Command[] => {
    let seen: readonly Command[] = [];
    function See() { seen = useCommandList(); return null; }
    render(<ShellContext.Provider value={shell}><P {...props(visited)}><See /></P></ShellContext.Provider>);
    return seen;
  };
  it("the places of CFD, Sim, Amethyst and Games are there", () => {
    expect(titles(CfdSearch, []).map((c) => c.title)).toEqual(["All designs", "Compare runs"]);
    cleanup();
    expect(titles(SimProvider, []).map((c) => c.title)).toContain("Sim leaderboard");
    cleanup();
    expect(titles(NotesProvider, []).map((c) => c.title)).toEqual(["Notes home", "All notes", "Graph of notes"]);
    cleanup();
    const g = titles(GamesProvider, []);
    expect(g.map((c) => c.title)).toContain("Play Snake");
    act(() => g.find((c) => c.id === "games.snake")!.run());
    expect(open).toHaveBeenCalledWith("games", { play: "snake" });
  });
  it("a module that was opened says its own once", () => {
    const ids = titles(GamesProvider, ["games"]).map((c) => c.id);
    expect(ids).toEqual(["games:arcade", "games:casino"]);
    cleanup();
    expect(titles(NotesProvider, ["amethyst"]).map((c) => c.id)).not.toContain("amethyst.graph");
  });
  it("games are named as they are", () => expect(GAME_NAMES).toEqual(GAMES.map((g) => [g.id, g.title, g.category])));
});

describe("the selected file in Search", () => {
  it("verbs of the menu with their reasons, and not the others", () => {
    const first = vi.fn();
    const run = vi.fn();
    const cs = fileCommands([{ label: "Give back", why: "It was edited here.", run }, { label: "Move...", run }, { label: "Copy name", run }, "-", null, { head: "x" }], "a.SLDPRT", first);
    expect(cs.map((c) => [c.title, c.why, c.fact])).toEqual([["Give back", "It was edited here.", "a.SLDPRT"], ["Move...", null, "a.SLDPRT"]]);
    cs[1]!.run();
    expect(first.mock.invocationCallOrder[0]!).toBeLessThan(run.mock.invocationCallOrder[0]!);
  });
});

describe("a copy of a deleted file", () => {
  const folder = { id: "f", name: "Uprights", parent_id: null } as never;
  const file = (id: string, deleted_at: string) => ({ id, name: "Plate.SLDPRT", folder_id: "f", deleted_at }) as never;
  it("is found by its path, whatever the case, and the newest delete wins", () => {
    const m = deletedByPath([file("old", "2026-11-01"), file("new", "2026-11-20")], [folder]);
    expect([...m.values()].map((x) => x.id)).toEqual(["new"]);
    expect([...m.keys()][0]!.toLowerCase()).toBe("uprights/plate.sldprt");
  });
  it("is nobody's when its folder is not known", () => expect(deletedByPath([{ id: "x", name: "a", folder_id: "gone", deleted_at: "" } as never], []).size).toBe(0));
  it("is put back by who deleted it, or an admin", () => {
    const b = (by: string, admin: boolean) => ({ v: { me: "me", deletedFiles: [{ id: "x", deleted_by: by }], perms: { canEdit: true, isVaultAdmin: admin }, nameOf: () => "Wren Adeyemi", offlineSince: null, archived: false } }) as never;
    expect(putBackLocalWhy(b("me", false), "x")).toBeNull();
    expect(putBackLocalWhy(b("w", true), "x")).toBeNull();
    expect(putBackLocalWhy(b("w", false), "x")).toMatch(/Wren Adeyemi or an admin/);
  });
});

describe("words", () => {
  it("Compare says a property as the pane does", () => {
    expect(saidProp({ name: "Part Number", value: "27-SU-A031" })).toEqual({ name: "Part number", value: "27-SU-A031" });
    expect(saidProp({ name: "Weight", value: "0.675 kg" })).toEqual({ name: "Mass", value: "675 g" });
    expect(saidProp({ name: "Finish", value: "anodized" })).toEqual({ name: "Finish", value: "anodized" });
  });
  it("a plan names what its tick covers", () => {
    expect(nameList(["a"])).toBe("a");
    expect(nameList(["a", "b"])).toBe("a and b");
    expect(nameList(["a", "b", "c"])).toBe("a, b and c");
  });
});

describe("a row that came back", () => {
  const row = (id: string): Row => ({ kind: "file", id, name: id }) as never;
  const g = (id: string, ids: string[]): RowGroup => ({ id, title: id, items: ids.map(row) });
  const before = [g("differs", ["x"]), g("current", ["a"])];
  const after = [g("current", ["a", "x"])];
  const run = (arrived: string | null) => {
    const h = renderHook(({ live }) => useHeldGroups(live, "k", false, "x", undefined, arrived), { initialProps: { live: before } });
    h.rerender({ live: after });
    return h.result.current.groups.find((y) => y.items.some((r) => r.id === "x"))!.id;
  };
  it("goes where it belongs once that is known", () => expect(run("x")).toBe("current"));
  it("one picked by hand stays where it was picked", () => expect(run(null)).toBe("differs"));
});
