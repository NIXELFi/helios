// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import { Button, DataList, NO_SELECTION, NxScope, openMenu, PictureGrid, type Column } from "../kit";
import { toward } from "../kit/safeArea";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
const at = (file: string) => readFileSync(join(__dirname, "..", file), "utf8");
/** jsdom has no PointerEvent: the coordinates are put on by hand. */
const pointer = (kind: "pointerDown" | "pointerMove" | "pointerEnter" | "pointerOver", el: Element, x = 0, y = 0) => {
  const e = createEvent[kind](el, { bubbles: true });
  for (const [k, v] of Object.entries({ clientX: x, clientY: y, button: 0, pointerType: "mouse" })) Object.defineProperty(e, k, { value: v });
  fireEvent(el, e);
};

describe("double click on a row that the list moves", () => {
  const cols: Column<string>[] = [{ id: "n", head: "Name", width: "flex", cell: (x) => x }];
  const list = (kind: "list" | "grid") => {
    const onOpen = vi.fn();
    const onSelect = vi.fn();
    const base = { label: "L", groups: [{ id: "g", items: ["a", "b"] }], getId: (x: string) => x, getLabel: (x: string) => x, selection: NO_SELECTION, onSelect, onOpen: (x: string) => onOpen(x) };
    const { container } = render(<NxScope>{kind === "list" ? <DataList {...base} columns={cols} /> : <PictureGrid {...base} size={100} picture={(x: string) => x} caption={(x: string) => x} />}</NxScope>);
    const row = (id: string) => container.querySelector(`[data-id="${id}"]`)!;
    return { onOpen, onSelect, row };
  };
  for (const kind of ["list", "grid"] as const) {
    it(`${kind}: the second press belongs to the row of the first`, () => {
      const { onOpen, onSelect, row } = list(kind);
      pointer("pointerDown", row("a"), 50, 50);
      pointer("pointerDown", row("b"), 51, 50); // what scrolled under the pointer
      fireEvent.doubleClick(row("b"));
      expect(onOpen.mock.calls).toEqual([["a"]]);
      expect(onSelect).toHaveBeenCalledTimes(1);
    });
    it(`${kind}: two rows pressed at two places are two presses`, () => {
      const { onOpen, onSelect, row } = list(kind);
      pointer("pointerDown", row("a"), 50, 50);
      pointer("pointerDown", row("b"), 50, 90);
      pointer("pointerDown", row("b"), 50, 90);
      fireEvent.doubleClick(row("b"));
      expect(onOpen.mock.calls).toEqual([["b"]]);
      expect([...onSelect.mock.calls[1]![0].ids]).toEqual(["b"]);
    });
  }
  it("the vault brings a restored row into view, not one that was pressed", () => {
    expect(at("vault/View.tsx")).toMatch(/if \(sel\.hand\) return;\s+if \(rows\.byId\.has\(leadId\)\)/);
  });
});

describe("the way from a menu item to its submenu", () => {
  const right = { left: 200, right: 340, top: 100, bottom: 180 };
  const left = { left: -140, right: 0, top: 100, bottom: 180 };
  it("is the triangle to the near edge, on either side", () => {
    expect(toward({ x: 100, y: 110 }, { x: 140, y: 130 }, right)).toBe(true);
    expect(toward({ x: 100, y: 110 }, { x: 60, y: 130 }, left)).toBe(true);
    expect(toward({ x: 100, y: 110 }, { x: 60, y: 130 }, right)).toBe(false);
    expect(toward({ x: 100, y: 110 }, { x: 140, y: 130 }, left)).toBe(false);
  });
  it("straight down or away from it is not", () => {
    expect(toward({ x: 100, y: 110 }, { x: 101, y: 140 }, right)).toBe(false);
    expect(toward({ x: 100, y: 110 }, { x: 110, y: 160 }, right)).toBe(false);
    expect(toward({ x: 100, y: 110 }, { x: 120, y: 60 }, right)).toBe(false);
  });

  const menu = () => {
    vi.useFakeTimers();
    render(<NxScope><i /></NxScope>);
    act(() => openMenu({ x: 0, y: 0 }, [{ label: "Appearance", items: [{ label: "Dark", run: () => {} }] }, { label: "Help", run: () => {} }]));
    const [look, help] = [screen.getByText("Appearance").closest("button")!, screen.getByText("Help").closest("button")!];
    pointer("pointerMove", look, 100, 110);
    act(() => void vi.advanceTimersByTime(200));
    const sub = document.querySelector<HTMLElement>(".nx-submenu")!;
    sub.getBoundingClientRect = () => ({ left: 200, right: 340, top: 100, bottom: 180 }) as DOMRect;
    return { look, help, sub: () => document.querySelector(".nx-submenu") };
  };
  it("a slow diagonal over the next item keeps the submenu", () => {
    const m = menu();
    for (let x = 102, y = 111; x < 190; x += 4, y += 2) {
      pointer("pointerMove", m.help, x, y);
      act(() => void vi.advanceTimersByTime(60));
    }
    pointer("pointerOver", m.sub()!, 200, 160);
    act(() => void vi.advanceTimersByTime(1000));
    expect(m.sub()).not.toBeNull();
  });
  it("coming to rest on the next item, or going straight to it, closes it", () => {
    const m = menu();
    pointer("pointerMove", m.help, 130, 125);
    act(() => void vi.advanceTimersByTime(200));
    expect(m.sub()).not.toBeNull();
    act(() => void vi.advanceTimersByTime(200));
    expect(m.sub()).toBeNull();
    cleanup();
    vi.useRealTimers();
    const n = menu();
    pointer("pointerMove", n.help, 100, 135);
    act(() => void vi.advanceTimersByTime(200));
    expect(n.sub()).toBeNull();
  });
});

describe("a tooltip", () => {
  const tip = (el: Element) => {
    pointer("pointerOver", el);
    act(() => void vi.advanceTimersByTime(700));
    return document.querySelector(".nx-tip")?.textContent;
  };
  it("shows a chord, and never the id a tile is known by", () => {
    vi.useFakeTimers();
    render(<NxScope><div data-tip="hub_front" data-key="20000000-0000-4000-8000-000000000011">x</div><Button tip="Check in" keys="Mod+E">y</Button></NxScope>);
    expect(tip(screen.getByText("x"))).toBe("hub_front");
    expect(tip(screen.getByText("y").closest("button")!)).toMatch(/^Check in.*E$/);
  });
});
