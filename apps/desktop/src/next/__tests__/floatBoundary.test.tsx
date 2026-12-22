import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DateField, NxScope, closeFloat, openMenu, openPopover } from "../kit";
import { DatesPop } from "../agora/books/LedgerPage";

afterEach(() => {
  act(() => closeFloat(false));
  cleanup();
});

it("a list in a popover closes back to it, and a press outside closes both", async () => {
  render(<NxScope host><p>Outside</p></NxScope>);
  const picked = vi.fn();
  act(() => openPopover({ x: 10, y: 10 }, () => <button type="button" onClick={(e) => openMenu(e.currentTarget, [{ label: "Option C", run: picked }])}>Physics</button>, { label: "Setup" }));
  fireEvent.click(await screen.findByText("Physics"));
  fireEvent.click(await screen.findByText("Option C"));
  await waitFor(() => expect(picked).toHaveBeenCalled());
  expect(screen.getByText("Physics")).toBeTruthy();
  fireEvent.click(screen.getByText("Physics"));
  await screen.findByText("Option C");
  fireEvent.pointerDown(screen.getByText("Outside"));
  await waitFor(() => expect(screen.queryByText("Physics")).toBeNull());
});

it("a popover that fails says so, and the window and the next popover are fine", async () => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  render(<NxScope host><p>Still here</p></NxScope>);
  const Bad = () => {
    throw new Error("useHub outside CFD");
  };
  act(() => openPopover({ x: 10, y: 10 }, () => <Bad />, { label: "Bad" }));
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(screen.getByText("Still here")).toBeTruthy();
  act(() => openPopover({ x: 10, y: 10 }, () => <p>Good one</p>, { label: "Good" }));
  expect(await screen.findByText("Good one")).toBeTruthy();
  quiet.mockRestore();
});

it("a float with nothing to hang on does not open, and nothing throws", () => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  render(<NxScope host><p>Still here</p></NxScope>);
  act(() => openPopover(null as unknown as Element, () => <p>Nowhere</p>, { label: "Nowhere" }));
  act(() => openMenu(null as unknown as Element, [{ label: "Nothing", run: () => {} }]));
  expect(screen.queryByText("Nowhere")).toBeNull();
  expect(screen.queryByText("Nothing")).toBeNull();
  expect(screen.getByText("Still here")).toBeTruthy();
  expect(quiet).toHaveBeenCalled();
  quiet.mockRestore();
});

describe("a popover opened from a popover", () => {
  const open = () => [...document.querySelectorAll(".nx-floating:not(.nx-leaving)")].map((e) => e.getAttribute("aria-label"));
  const press = (el: Element) => { fireEvent.pointerDown(el); fireEvent.click(el); };
  const closed = vi.fn();
  /** Outer holds Inner, Inner holds a menu. */
  const stack = (deep = false) => {
    closed.mockClear();
    render(<NxScope host><button type="button" onClick={(e) => openPopover(e.currentTarget, () => (
      <>
        <p>Outer words</p>
        <button type="button" onClick={(x) => openPopover(x.currentTarget, () => (
          <button type="button" onClick={(y) => openMenu(y.currentTarget, [{ label: "Pick", run: () => {} }], { label: "Menu", onClose: () => closed("menu") })}>To menu</button>
        ), { label: "Inner", onClose: () => closed("inner") })}>To inner</button>
      </>
    ), { label: "Outer", onClose: () => closed("outer") })}>To outer</button><p>Page</p></NxScope>);
    press(screen.getByText("To outer"));
    press(screen.getByText("To inner"));
    if (deep) press(screen.getByText("To menu"));
  };

  it("lies over it, and Escape goes back one at a time", () => {
    stack(true);
    expect(open()).toEqual(["Outer", "Inner", "Menu"]);
    fireEvent.keyDown(screen.getByText("Pick"), { key: "Escape" });
    expect(open()).toEqual(["Outer", "Inner"]);
    fireEvent.keyDown(screen.getByText("To menu"), { key: "Escape" });
    expect(open()).toEqual(["Outer"]);
    fireEvent.keyDown(screen.getByText("To inner"), { key: "Escape" });
    expect(open()).toEqual([]);
    expect(closed.mock.calls.flat()).toEqual(["menu", "inner", "outer"]);
  });

  it("a press in one under it closes what lies over that one, a press outside closes all, each told once", () => {
    stack(true);
    fireEvent.pointerDown(screen.getByText("Outer words"));
    expect(open()).toEqual(["Outer"]);
    expect(closed.mock.calls.flat()).toEqual(["menu", "inner"]);
    press(screen.getByText("To inner"));
    press(screen.getByText("To menu"));
    fireEvent.pointerDown(screen.getByText("Page"));
    expect(open()).toEqual([]);
    expect(closed.mock.calls.flat()).toEqual(["menu", "inner", "menu", "inner", "outer"]);
  });

  it("the second press on what opened it only closes it", () => {
    stack();
    press(screen.getByText("To inner"));
    expect(open()).toEqual(["Outer"]);
    press(screen.getByText("To inner"));
    expect(open()).toEqual(["Outer", "Inner"]);
    press(screen.getByText("To outer"));
    expect(open()).toEqual([]);
  });

  it("a new size of the window closes all, and one opened from the page takes the place of them", () => {
    stack(true);
    fireEvent(window, new Event("resize"));
    expect(open()).toEqual([]);
    cleanup();
    stack();
    act(() => openPopover(screen.getByText("Page"), () => <p>Other</p>, { label: "Other" }));
    expect(open()).toEqual(["Other"]);
  });

  it("the dates of the ledger stay open after a day is picked", () => {
    const change = vi.fn();
    render(<NxScope host><button type="button" onClick={(e) => openPopover(e.currentTarget, () => <DatesPop start="" end="2026-12-20" onChange={change} />, { label: "Dates" })}>Any date</button></NxScope>);
    press(screen.getByText("Any date"));
    press(screen.getByRole("button", { name: "To, calendar" }));
    press(document.querySelector('[data-day="2026-12-11"]')!);
    expect(change.mock.calls).toEqual([["", "2026-12-11"]]);
    expect(open()).toEqual(["Dates"]);
  });
});

it("Enter in a date field says the day it now has, or nothing when it is not a day", () => {
  const enter = vi.fn();
  const commit = vi.fn();
  render(<NxScope host><DateField label="Day" value="2026-12-08" onCommit={commit} onEnter={enter} /></NxScope>);
  const f = screen.getByRole("textbox", { name: "Day" });
  act(() => f.focus());
  fireEvent.keyDown(f, { key: "Enter" });
  fireEvent.change(f, { target: { value: "2026-12-11" } });
  fireEvent.keyDown(f, { key: "Enter" });
  fireEvent.change(f, { target: { value: "nonsense" } });
  fireEvent.keyDown(f, { key: "Enter" });
  expect(enter.mock.calls).toEqual([["2026-12-08"], ["2026-12-11"]]);
  expect(commit.mock.calls).toEqual([["2026-12-11"]]);
});
