import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { NxScope, openMenu, openPopover } from "../kit";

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
