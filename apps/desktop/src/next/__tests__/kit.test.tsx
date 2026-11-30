import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { useState } from "react";
import { Button, ConfirmDialog, DataList, NumberField, NxScope, ReachLine, NO_SELECTION, openMenu, closeFloat, type Column, type Selection } from "../kit";
import { readDraft } from "../kit/store";

afterEach(() => {
  act(() => closeFloat(false));
  cleanup();
  localStorage.clear();
});

const wrap = (ui: React.ReactNode) => render(<NxScope>{ui}</NxScope>);

describe("Button", () => {
  it("a dimmed button keeps its reason, its focus, and does nothing", () => {
    const run = vi.fn();
    wrap(<Button why="Needs the server" onClick={run}>Check in...</Button>);
    const b = screen.getByRole("button", { name: "Check in..." });
    expect(b).toHaveAttribute("aria-disabled", "true");
    expect(b).toHaveAttribute("data-tip", "Needs the server");
    expect(b).not.toBeDisabled();
    fireEvent.click(b);
    expect(run).not.toHaveBeenCalled();
  });
  it("busy swallows a second press", () => {
    const run = vi.fn();
    wrap(<Button busy onClick={run}>Check in</Button>);
    fireEvent.click(screen.getByRole("button"));
    expect(run).not.toHaveBeenCalled();
  });
});

describe("NumberField", () => {
  const setup = (value: number | null = 2.5) => {
    const commit = vi.fn();
    wrap(<NumberField label="Wall" value={value} onCommit={commit} min={0} max={10} format={(v) => v.toFixed(2)} />);
    return { commit, input: screen.getByLabelText("Wall") as HTMLInputElement };
  };
  it("never commits what was displayed", () => {
    const { commit, input } = setup(2.499);
    expect(input.value).toBe("2.50");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "2.5" } });
    fireEvent.change(input, { target: { value: "2.50" } });
    fireEvent.blur(input);
    expect(commit).not.toHaveBeenCalled();
  });
  it("one commit per Enter, none for bad or out of range text", () => {
    const { commit, input } = setup();
    input.focus();
    fireEvent.change(input, { target: { value: "3" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit).toHaveBeenCalledWith(3);
    fireEvent.change(input, { target: { value: "x" } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.change(input, { target: { value: "11" } });
    fireEvent.blur(input);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert")).toHaveTextContent("At most 10");
  });
  it("absent is empty, not NaN", () => {
    expect(setup(null).input.value).toBe("");
  });
});

describe("ReachLine", () => {
  it("Enter commits the words, Esc closes and keeps them", () => {
    const commit = vi.fn();
    const close = vi.fn();
    wrap(<ReachLine commit="Check in" commitEmpty="Check in without a note" field={{ label: "What changed?", draftKey: "note:f1" }} onCommit={commit} onClose={close}>Check in hub.SLDPRT</ReachLine>);
    expect(screen.getByRole("button", { name: "Check in without a note" })).toBeInTheDocument();
    const t = screen.getByLabelText("What changed?");
    fireEvent.change(t, { target: { value: "bore to 47 H7" } });
    expect(screen.getByRole("button", { name: "Check in" })).toBeInTheDocument();
    fireEvent.keyDown(t, { key: "Enter", shiftKey: true });
    expect(commit).not.toHaveBeenCalled();
    fireEvent.keyDown(t, { key: "Enter" });
    expect(commit).toHaveBeenCalledWith("bore to 47 H7");
    fireEvent.keyDown(t, { key: "Escape" });
    expect(close).toHaveBeenCalled();
    expect(readDraft("note:f1")).toBe("bore to 47 H7");
  });
  it("a required reason is asked for in words", () => {
    const commit = vi.fn();
    wrap(<ReachLine commit="Release" field={{ label: "Why", draftKey: "r", required: "Say why" }} onCommit={commit} onClose={() => {}}>Release the lock</ReachLine>);
    fireEvent.click(screen.getByRole("button", { name: "Release" }));
    expect(commit).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Say why");
  });
  it("busy does not send twice", () => {
    const commit = vi.fn();
    wrap(<ReachLine commit="Check in" busy onCommit={commit} onClose={() => {}}>x</ReachLine>);
    fireEvent.click(screen.getByRole("button", { name: /Check in/ }));
    expect(commit).not.toHaveBeenCalled();
  });
});

describe("ConfirmDialog", () => {
  it("a destructive one starts on Cancel and is never filled", () => {
    wrap(<ConfirmDialog title="Throw away?" confirm="Throw away" destructive onConfirm={() => {}} onClose={() => {}} />);
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    expect(screen.getByRole("button", { name: "Throw away" }).className).not.toContain("nx-filled");
  });
});

describe("menu", () => {
  it("moves by keys, keeps a dimmed item with its reason, and runs once", () => {
    const run = vi.fn();
    const never = vi.fn();
    wrap(<button type="button" aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, [{ label: "Give back", why: "You do not have it", run: never }, "-", { label: "Check out", run }])}>More</button>);
    const anchor = screen.getByText("More");
    anchor.focus();
    fireEvent.click(anchor);
    const items = screen.getAllByRole("menuitem");
    expect(items[0]).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(items[0]!);
    expect(never).not.toHaveBeenCalled();
    expect(items[1]).toHaveFocus();
    fireEvent.keyDown(items[1]!, { key: "Enter" });
    expect(run).toHaveBeenCalledOnce();
    expect(screen.queryByRole("menu")).toBeNull();
    expect(anchor).toHaveFocus();
  });
  it("a menu of values starts on the one it has", () => {
    const first = vi.fn();
    wrap(<button type="button" aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, [{ label: "Not started", checked: false, run: first }, { label: "In progress", checked: true, run: () => {} }])}>Status</button>);
    screen.getByText("Status").focus();
    fireEvent.click(screen.getByText("Status"));
    expect(screen.getByRole("menuitemcheckbox", { name: "In progress" })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "Enter" });
    expect(first).not.toHaveBeenCalled();
  });
});

interface F { id: string; name: string }
const COLS: Column<F>[] = [{ id: "name", head: "Name", width: "flex", cell: (f) => f.name }];
const FILES: F[] = Array.from({ length: 13000 }, (_, i) => ({ id: `f${i}`, name: `${i === 40 ? "zebra" : "part"} ${i}.SLDPRT` }));

function Host({ open = () => {}, onSel = () => {} }: { open?: (f: F) => void; onSel?: (s: Selection) => void }) {
  const [sel, setSel] = useState<Selection>(NO_SELECTION);
  return (
    <DataList label="Files" groups={[{ id: "g", title: "Current", items: FILES }]} getId={(f) => f.id} getLabel={(f) => f.name} columns={COLS} selection={sel} onSelect={(s) => { setSel(s); onSel(s); }} onOpen={open} />
  );
}

describe("DataList", () => {
  it("13,000 rows keep a screenful in the DOM and tell the count", () => {
    wrap(<Host />);
    const grid = screen.getByRole("grid");
    expect(grid).toHaveAttribute("aria-rowcount", "13000");
    expect(grid.querySelectorAll(".nx-row").length).toBeLessThan(60);
  });
  it("arrows, type to jump, Enter opens and nothing else happens", () => {
    const open = vi.fn();
    let sel: Selection = NO_SELECTION;
    wrap(<Host open={open} onSel={(s) => (sel = s)} />);
    const grid = screen.getByRole("grid");
    grid.focus();
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    expect([...sel.ids]).toEqual(["f0"]);
    fireEvent.keyDown(grid, { key: "ArrowDown", shiftKey: true });
    expect([...sel.ids]).toEqual(["f0", "f1"]);
    fireEvent.keyDown(grid, { key: "z" });
    expect([...sel.ids]).toEqual(["f40"]);
    fireEvent.keyDown(grid, { key: "Enter" });
    expect(open).toHaveBeenCalledOnce();
    expect(open.mock.calls[0]![0].id).toBe("f40");
  });
  it("a press selects by hand", () => {
    let sel: Selection = NO_SELECTION;
    wrap(<Host onSel={(s) => (sel = s)} />);
    fireEvent(screen.getByText("part 3.SLDPRT"), new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
    expect(sel.hand).toBe(true);
    expect([...sel.ids]).toEqual(["f3"]);
  });
});
