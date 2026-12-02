/** With nothing typed the panes are found first; a run in the sidebar has a Close that does not open it. */
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  const list = [{ id: "engine.rpm", display_name: "Engine RPM", units: "rpm", group: "Engine", source: "logged" }];
  const store = { list: () => list, get: (id: string) => list.find((m) => m.id === id), groups: () => [], column: () => null };
  const run = { id: "r", label: "R", store };
  return { state: { sessions: [run], primaryId: "r", mathChannels: [] }, run };
});
vi.mock("../../../lib/logs/logs-store", () => ({ useLogs: (f: (s: unknown) => unknown) => f(h.state), logs: { get: () => h.state, current: () => h.run, setMath: () => {}, subscribe: () => () => {}, view: { get: () => ({}) }, lapSelection: { get: () => ({}) } } }));
vi.mock("../compute/column", () => ({ colOf: () => null }));

import { NxScope } from "../../kit";
import { Place } from "../../shell";
import { openChannelSearch } from "../ChannelSearch";

it("lists panes, then channels, then the rest; typing puts the channels first again", async () => {
  render(<NxScope>{null}</NxScope>);
  openChannelSearch({ x: 10, y: 10 });
  await screen.findByRole("listbox", { name: "Channels" });
  const names = () => screen.getAllByRole("option").map((o) => o.querySelector(".nx-cut")!.textContent);
  expect(names().slice(0, 6)).toEqual(["Histogram", "XY plot", "Track map", "Round gauge", "Bar gauge", "Engine RPM"]);
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "engine" } });
  expect(names()[0]).toBe("Engine RPM");
});

it("Close on a run takes it off and does not open it", () => {
  const open = vi.fn();
  const close = vi.fn();
  render(<NxScope><Place label="run 4" onOpen={open} onClose={close} /></NxScope>);
  fireEvent.click(screen.getByRole("button", { name: "Close run 4" }));
  expect(close).toHaveBeenCalledTimes(1);
  expect(open).not.toHaveBeenCalled();
});
