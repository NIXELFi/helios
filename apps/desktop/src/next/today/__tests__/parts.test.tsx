import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Film } from "../Film";
import { Waiting } from "../Waiting";
import { settled } from "../data/pmWrites";
import { usePmStore } from "../../../modules/pm/lib/pmStore";

describe("rows", () => {
  it("a ring with a reason does nothing and says why", () => {
    const toggle = vi.fn();
    const ring = (why: string | null) => [{ id: "you", title: "Waiting on you", rows: [{ key: "a", title: "Rear rocker rib FEA", facts: [{ text: "Tomorrow" }], open: () => {}, ring: { state: "progress" as const, code: "SUS", label: "In progress", done: false, why, toggle } }] }];
    const { rerender } = render(<Waiting sections={ring("You have view-only access to this project.")} />);
    const box = screen.getByRole("checkbox");
    expect(box).toHaveAttribute("aria-disabled", "true");
    expect(box).toHaveAttribute("data-tip", "You have view-only access to this project.");
    fireEvent.click(box);
    expect(toggle).not.toHaveBeenCalled();
    rerender(<Waiting sections={ring(null)} />);
    fireEvent.click(screen.getByRole("checkbox"));
    expect(toggle).toHaveBeenCalledTimes(1);
  });
  it("nothing in the column is filled, and opening a row is not its verb", () => {
    const open = vi.fn();
    const run = vi.fn();
    const { container } = render(<Waiting sections={[{ id: "x", title: "You are waiting on", rows: [{ key: "a", title: "Drawing", facts: [], open, button: { label: "Ask...", run } }] }]} />);
    expect(container.querySelector(".nx-filled")).toBeNull();
    fireEvent.click(screen.getByText("Drawing"));
    expect(open).toHaveBeenCalledTimes(1);
    expect(run).not.toHaveBeenCalled();
  });
});

describe("film", () => {
  it("arrows move, Enter opens, a click only selects", () => {
    const change = vi.fn();
    const opens = [vi.fn(), vi.fn()];
    const items = opens.map((open, i) => ({ id: `f${i}`, run: "Yours", name: `part${i}.SLDPRT`, fact: "", picture: null, describe: `part ${i}`, open, menu: () => {} }));
    render(<Film items={items} value="f0" onChange={change} onGrow={() => {}} />);
    const list = screen.getByRole("listbox");
    fireEvent.keyDown(list, { key: "ArrowRight" });
    expect(change).toHaveBeenLastCalledWith("f1");
    fireEvent.keyDown(list, { key: "Enter" });
    expect(opens[0]).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getAllByRole("option")[1]!);
    expect(opens[1]).not.toHaveBeenCalled();
  });
});

describe("settled", () => {
  it("waits for the answer, and only blames this task", async () => {
    usePmStore.setState({ inFlightWrites: 0, lastWriteError: null });
    let done = false;
    const p = settled(() => usePmStore.setState({ inFlightWrites: 1 }), "t1").then(() => (done = true));
    await Promise.resolve();
    expect(done).toBe(false);
    usePmStore.setState({ inFlightWrites: 0 });
    await p;
    const bad = settled(() => usePmStore.setState({ inFlightWrites: 1 }), "t1");
    usePmStore.setState({ failedWrites: { t1: "No." }, lastWriteError: { message: "No.", at: 1 }, inFlightWrites: 0 });
    await expect(bad).rejects.toThrow("No.");
    usePmStore.setState({ failedWrites: {}, lastWriteError: null });
    const other = settled(() => usePmStore.setState({ inFlightWrites: 1 }), "t1");
    usePmStore.setState({ failedWrites: { t2: "No." }, lastWriteError: { message: "No.", at: 2 }, inFlightWrites: 0 });
    await expect(other).resolves.toBeUndefined();
    usePmStore.setState({ failedWrites: {}, lastWriteError: null });
  });
});
