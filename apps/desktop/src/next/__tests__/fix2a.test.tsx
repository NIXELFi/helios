import { useEffect, useState, useSyncExternalStore } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Button, DataList, NxScope, ReachLine, coldSelection, handSelection, prune, setHome, watchLostFocus, type Selection } from "../kit";
import { toneOf, isDimTone } from "../kit/pictureTone";
import { apart } from "../search/rank";
import { tileSize } from "../vault/GalleryPane";
import { makeStore } from "../vault/services/store";

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  setHome(null);
  vi.useRealTimers();
});

describe("a file that arrives while a folder is selected", () => {
  // The place is an outside store (drawn at once), the selection is state (drawn a moment later).
  function Host({ place, onPrune }: { place: ReturnType<typeof makeStore<string>>; onPrune: boolean }) {
    const at = useSyncExternalStore(place.subscribe, place.get, place.get);
    const [sel, setSel] = useState<Selection>(handSelection("folder:x"));
    useEffect(() => {
      if (at !== "arriving") return;
      setSel(handSelection("file"));
      place.set("folder");
    }, [at, place]);
    const ids = at === "root" ? ["folder:x"] : at === "folder" ? ["file", "other"] : [];
    return (
      <NxScope>
        <DataList label="x" groups={[{ id: at, items: ids }]} columns={[{ id: "n", head: "N", width: "flex", cell: (i: string) => i }]} getId={(i) => i} getLabel={(i) => i} selection={sel} onSelect={setSel} onPrune={onPrune ? (all, before) => setSel((s) => prune(s, all, before)) : undefined} />
        <output>{[...sel.ids].join()}</output>
      </NxScope>
    );
  }
  it("is selected: the old list only takes away what it drew", async () => {
    const place = makeStore("root");
    render(<Host place={place} onPrune />);
    await act(async () => place.set("arriving"));
    expect(document.querySelector("output")!.textContent).toBe("file");
  });
});

describe("after the act the keyboard goes home", () => {
  function Panel({ onSend }: { onSend: () => void }) {
    const [open, setOpen] = useState(false);
    const [mine, setMine] = useState(true);
    return (
      <NxScope>
        <button type="button" data-t="list">list</button>
        {mine ? <Button key="in" onClick={() => setOpen(true)}>Check in...</Button> : <Button key="out" onClick={onSend}>Check out</Button>}
        {open && <ReachLine commit="Check in" field={{ label: "What changed?", draftKey: "t" }} onCommit={() => { setOpen(false); setMine(false); }} onClose={() => setOpen(false)}>x</ReachLine>}
      </NxScope>
    );
  }
  it("never to the button that took the place of the one that ran", () => {
    const send = vi.fn();
    setHome(() => screen.getByText("list").focus());
    render(<Panel onSend={send} />);
    screen.getByText("Check in...").focus();
    fireEvent.click(screen.getByText("Check in..."));
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
    expect(document.activeElement?.textContent).toBe("list");
    expect(send).not.toHaveBeenCalled();
  });
  it("Cancel gives it back to the button it came from", () => {
    setHome(() => screen.getByText("list").focus());
    render(<Panel onSend={() => {}} />);
    screen.getByText("Check in...").focus();
    fireEvent.click(screen.getByText("Check in..."));
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
    expect(document.activeElement?.textContent).toBe("Check in...");
  });
  it("a pressed control that left sends it home, one that was clicked away from does not", async () => {
    const home = vi.fn();
    setHome(home);
    const stop = watchLostFocus();
    const { rerender } = render(<div><button type="button">Give back</button></div>);
    screen.getByText("Give back").focus();
    rerender(<div />);
    await act(async () => { await new Promise((r) => setTimeout(r, 90)); });
    expect(home).toHaveBeenCalledTimes(1);
    rerender(<div><button type="button">b</button><i>c</i></div>);
    screen.getByText("b").focus();
    screen.getByText("b").blur();
    rerender(<div><button type="button">b</button></div>);
    await act(async () => { await new Promise((r) => setTimeout(r, 90)); });
    expect(home).toHaveBeenCalledTimes(1);
    stop();
  });
});

describe("the line's own key works everywhere in it", () => {
  function Line({ go }: { go: () => void }) {
    const [on, setOn] = useState(false);
    return <NxScope><ReachLine commit="Check in" why={on ? null : "Say so"} field={{ label: "What changed?", draftKey: "note:k" }} extra={<button type="button" role="checkbox" aria-checked={on} onClick={() => setOn(!on)}>As saved</button>} onCommit={go} onClose={() => {}}>x</ReachLine></NxScope>;
  }
  it("Mod Enter, Space, Mod Enter; and plain Enter on a tick goes on instead of taking it away", () => {
    const go = vi.fn();
    render(<Line go={go} />);
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter", ctrlKey: true });
    const tick = screen.getByRole("checkbox");
    expect(document.activeElement).toBe(tick);
    fireEvent.click(tick);
    fireEvent.keyDown(tick, { key: "Enter" });
    expect(document.activeElement?.textContent).toBe("Check in without a note".slice(0, 8));
    tick.focus();
    fireEvent.keyDown(tick, { key: "Enter", ctrlKey: true });
    expect(go).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(tick, { key: "Enter", ctrlKey: true, repeat: true });
    fireEvent.keyDown(screen.getByText("Cancel"), { key: "Enter", ctrlKey: true });
    expect(go).toHaveBeenCalledTimes(1);
  });
});

describe("pictures in the dark", () => {
  const px = (rgb: [number, number, number], n = 100) => new Uint8ClampedArray(Array.from({ length: n }, () => [...rgb, 255]).flat());
  it("a dark gray thing is dim, a garnet one is a fact, a bright one is left alone", () => {
    expect(isDimTone(toneOf(px([80, 80, 82]))!)).toBe(true);
    expect(isDimTone(toneOf(px([150, 30, 60]))!)).toBe(false);
    expect(isDimTone(toneOf(px([180, 180, 180]))!)).toBe(false);
    expect(toneOf(new Uint8ClampedArray(40))).toBeNull();
  });
  it("one bright tenth is enough to see it", () => {
    const mix = new Uint8ClampedArray([...px([40, 40, 40], 85), ...px([200, 200, 200], 15)]);
    expect(isDimTone(toneOf(mix)!)).toBe(false);
  });
});

describe("small rules", () => {
  it("files with one name say where they are", () => {
    const where: Record<string, string> = { a: "Suspension / Models / Uprights", b: "Suspension / Models / Rears", c: "Brakes" };
    const out = apart([{ id: "a", title: "ear.SLDPRT", fact: "v3" }, { id: "b", title: "ear.SLDPRT", fact: "v4" }, { id: "c", title: "cap.SLDPRT", fact: "v1" }], (id) => where[id]!);
    expect(out.map((h) => h.fact)).toEqual(["Uprights, v3", "Rears, v4", "v1"]);
  });
  it("folder tiles grow while they fit", () => {
    expect(tileSize(11, 882, 600, 16)).toBeGreaterThan(120);
    expect(tileSize(3, 882, 600, 16)).toBeGreaterThan(190);
    expect(tileSize(60, 882, 600, 16)).toBe(112);
  });
  it("a cold selection stays cold when rows leave", () => {
    expect(prune(coldSelection("a"), ["b"], ["a", "b"]).ids.size).toBe(0);
  });
});
