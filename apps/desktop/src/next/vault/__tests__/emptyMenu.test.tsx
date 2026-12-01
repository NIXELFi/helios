import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NO_SELECTION, PictureGrid, closeFloat, type MenuItem } from "../../kit";
import { NxScope } from "../../kit/scope";

afterEach(() => { closeFloat(); cleanup(); });
const run = vi.fn();
beforeEach(() => run.mockReset());
const items = [{ id: "a", name: "A.SLDPRT" }];
const grid = (over: Partial<Parameters<typeof PictureGrid<(typeof items)[number]>>[0]> = {}) =>
  render(
    <NxScope>
      <PictureGrid
        label="Parts" groups={[{ id: "g", title: "Here", items }]} getId={(x) => x.id} getLabel={(x) => x.name}
        picture={() => <i />} caption={(x) => <span>{x.name}</span>} selection={NO_SELECTION} onSelect={() => {}}
        menu={() => [{ label: "Open it", run: () => {} }]} backgroundMenu={(): MenuItem[] => [{ label: "New folder...", run }]}
        empty={<p>Nothing in this folder.</p>} {...over}
      />
    </NxScope>,
  );
const pane = () => document.querySelector(".nx-grid")!;

it("the empty part of a gallery has the menu of the folder", () => {
  grid();
  fireEvent.contextMenu(pane(), { clientX: 400, clientY: 300 });
  fireEvent.click(screen.getByText("New folder..."));
  expect(run).toHaveBeenCalledTimes(1);
});
it("so does a gallery with nothing in it", () => {
  grid({ groups: [] });
  fireEvent.contextMenu(screen.getByText("Nothing in this folder."), { clientX: 400, clientY: 300 });
  expect(screen.getByText("New folder...")).toBeTruthy();
});
it("a file keeps its own menu, and a heading has none", () => {
  grid();
  fireEvent.contextMenu(pane().querySelector(".nx-ghead") ?? pane().querySelector(".nx-glineh")!, { clientX: 10, clientY: 10 });
  expect(screen.queryByText("New folder...")).toBeNull();
  const cell = document.querySelector('[data-id="a"]');
  if (cell) {
    fireEvent.contextMenu(cell, { clientX: 40, clientY: 60 });
    expect(screen.getByText("Open it")).toBeTruthy();
    expect(screen.queryByText("New folder...")).toBeNull();
  }
});
it("from the keyboard with nothing picked it is the folder's menu", () => {
  grid();
  fireEvent.keyDown(pane(), { key: "F10", shiftKey: true });
  expect(screen.getByText("New folder...")).toBeTruthy();
});
