import { afterEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { DateField, NxScope } from "../kit";

afterEach(cleanup);

function Page({ calls }: { calls: (v: string | null) => void }) {
  const [v, set] = useState<string | null>("2026-12-08");
  return (
    <NxScope>
      <DateField label="Starts" value={v} onCommit={(x) => { calls(x); set(x); }} />
    </NxScope>
  );
}

const field = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Starts" });

describe("DateField", () => {
  it("keeps the day picked with the keyboard", async () => {
    const calls = vi.fn();
    render(<Page calls={calls} />);
    act(() => field().focus());
    expect(field().value).toBe("Dec 8, 2026");
    fireEvent.keyDown(field(), { key: "ArrowDown", altKey: true });
    const day = await vi.waitFor(() => {
      const d = document.querySelector<HTMLElement>('[data-day="2026-12-20"]');
      expect(d).toBeTruthy();
      return d!;
    });
    act(() => day.focus());
    fireEvent.click(day);
    expect(calls.mock.calls).toEqual([["2026-12-20"]]);
    act(() => field().focus());
    expect(field().value).toBe("Dec 20, 2026");
    act(() => field().blur());
    expect(calls.mock.calls).toEqual([["2026-12-20"]]);
  });

  it("does not write the old day over a newer one when nothing was typed", () => {
    const calls = vi.fn();
    const r = render(<DateField label="Starts" value="2026-12-08" onCommit={calls} />);
    act(() => field().focus());
    r.rerender(<DateField label="Starts" value="2026-12-25" onCommit={calls} />);
    expect(field().value).toBe("Dec 25, 2026");
    act(() => field().blur());
    expect(calls).not.toHaveBeenCalled();
  });

  it("still commits what was typed", () => {
    const calls = vi.fn();
    render(<DateField label="Starts" value="2026-12-08" onCommit={calls} />);
    act(() => field().focus());
    fireEvent.change(field(), { target: { value: "2026-12-11" } });
    act(() => field().blur());
    expect(calls.mock.calls).toEqual([["2026-12-11"]]);
  });

  it("Escape drops what was typed", () => {
    const calls = vi.fn();
    render(<DateField label="Starts" value="2026-12-08" onCommit={calls} />);
    act(() => field().focus());
    fireEvent.change(field(), { target: { value: "2026-12-11" } });
    fireEvent.keyDown(field(), { key: "Escape" });
    expect(calls).not.toHaveBeenCalled();
    expect(field().value).not.toContain("11");
  });
});
