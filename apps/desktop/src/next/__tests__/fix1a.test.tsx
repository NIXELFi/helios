import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DataList, NO_SELECTION, NoteBar, NxScope, ReachLine, assignFaces, dropNote, faceFill, pressUndo, readDraft, stackNote, undoOf, useNote, writeDraft, type NoteSpec } from "../kit";
import { errorText, isUnreached, plainError } from "../kit/errors";
import { columnsFor, packGroups } from "../kit/PictureGrid";
import { setDraftOwner } from "../kit/store";
import { movePane, stops } from "../shell/panes";
import { pressNoteUndo } from "../shell/keys";
import { pushLayer } from "../kit/layers";
import { CamLink } from "../part3d/link";

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  assignFaces([]);
  setDraftOwner(null);
});

describe("what a machine wrote is never printed", () => {
  it.each([
    ["canceling statement due to statement timeout", "The server took too long."],
    ["projects: canceling statement due to statement timeout", "The server took too long."],
    ["TypeError: Failed to fetch", "No answer from the server."],
    ["run.json: No such file or directory (os error 2)", "Its file is not on this computer."],
    ["new row violates row-level security policy for table \"locks\"", "Your role does not allow this."],
    ["JWT expired", "Your sign in ran out."],
  ])("%s", (raw, want) => expect(plainError(raw)).toBe(want));
  it("the server's own sentences pass, stack traces and JSON do not", () => {
    expect(errorText("This file is already checked out.")).toBe("This file is already checked out.");
    expect(errorText("TypeError: x is not a function")).toBe(null);
    expect(errorText('{"code":"XX"}')).toBe(null);
    expect(isUnreached("Load failed")).toBe(true);
  });
});

describe("a line that reaches someone", () => {
  it("can open on Cancel", () => {
    render(<NxScope><ReachLine commit="Move to Trash" safe onCommit={() => {}} onClose={() => {}}>x</ReachLine></NxScope>);
    expect(document.activeElement?.textContent).toBe("Cancel");
  });
  it("Enter on what is missing goes there and sends nothing", () => {
    const go = vi.fn();
    render(<NxScope><ReachLine commit="Check in" why="Say that the saved copy is the one" field={{ label: "What changed?", draftKey: "note:t" }} extra={<button type="button" role="checkbox" aria-checked={false}>As saved</button>} onCommit={go} onClose={() => {}}>x</ReachLine></NxScope>);
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter", ctrlKey: true });
    expect(go).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole("checkbox"));
  });
});

describe("notes", () => {
  function Host({ n }: { n: Parameters<ReturnType<typeof useNote>["show"]>[0] }) {
    const note = useNote();
    return <><button type="button" onClick={() => note.show(n)}>go</button><NoteBar note={note.note} onClear={note.clear} /></>;
  }
  it.each([[{ text: "Plain." }, false], [{ text: "Bad.", tone: "error" as const }, true], [{ text: "Moved.", action: { label: "Undo", run: () => {} } }, true]])("%j stays: %s", (n, stays) => {
    vi.useFakeTimers();
    render(<NxScope><Host n={n} /></NxScope>);
    fireEvent.click(screen.getByText("go"));
    act(() => void vi.advanceTimersByTime(10_000));
    expect(document.querySelector(".nx-note") !== null).toBe(stays);
  });
  it("a plain sentence goes on top of an Undo, which stays after it leaves and runs once", () => {
    vi.useFakeTimers();
    const run = vi.fn();
    const { result } = renderHook(() => useNote());
    act(() => result.current.show({ text: "Moved.", action: { label: "Undo", run } }));
    act(() => result.current.show({ text: "Copied." }));
    expect(result.current.note?.text).toBe("Copied.");
    expect(result.current.note?.under?.text).toBe("Moved.");
    act(() => void vi.advanceTimersByTime(10_000));
    expect(result.current.note?.text).toBe("Moved.");
    act(() => result.current.show({ text: "Copied." }));
    act(() => void pressUndo(result.current.note, result.current.clear));
    expect(run).toHaveBeenCalledTimes(1);
    expect(undoOf(result.current.note)).toBe(null);
    expect(result.current.note?.text).toBe("Copied.");
  });
  it("Ctrl Z presses the Undo on this module's note when the module did not, once", () => {
    const run = vi.fn();
    const keyOf = (target: EventTarget = document.body) => {
      const e = new KeyboardEvent("keydown", { key: "z", code: "KeyZ", ctrlKey: true, metaKey: true, bubbles: true, cancelable: true });
      Object.defineProperty(e, "target", { value: target });
      return e;
    };
    render(<NxScope><section data-scene="vault"><NoteBar note={{ text: "Moved.", action: { label: "Undo", run } }} onClear={() => {}} /></section><input aria-label="field" /></NxScope>);
    expect(pressNoteUndo(keyOf(), "pm")).toBe(false);
    expect(pressNoteUndo(keyOf(screen.getByLabelText("field")), "vault")).toBe(false);
    expect(run).not.toHaveBeenCalled();
    expect(pressNoteUndo(keyOf(), "vault")).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
  });
  it("Ctrl Z is not for the note under an open popover, skips a disabled Undo, and takes the newest", () => {
    const key = () => new KeyboardEvent("keydown", { key: "z", code: "KeyZ", ctrlKey: true, metaKey: true, bubbles: true, cancelable: true });
    const old = vi.fn();
    const off = vi.fn();
    const newest = vi.fn();
    const older = { text: "Moved.", action: { label: "Undo", run: old } };
    const r = render(<NxScope><section data-scene="vault" /></NxScope>);
    // Shown first, drawn last: the order on screen is not the order shown.
    r.rerender(<NxScope><section data-scene="vault"><NoteBar note={older} onClear={() => {}} /></section></NxScope>);
    r.rerender(<NxScope><section data-scene="vault">
      <NoteBar note={{ text: "Renamed.", action: { label: "Undo", run: newest } }} onClear={() => {}} />
      <NoteBar note={{ text: "Busy.", action: { label: "Undo", run: off, why: "Still working" } }} onClear={() => {}} />
      <NoteBar note={older} onClear={() => {}} />
    </section></NxScope>);
    const pop = pushLayer("popover", () => {});
    expect(pressNoteUndo(key(), "vault")).toBe(false);
    pop();
    expect(pressNoteUndo(key(), "vault")).toBe(true);
    expect(newest).toHaveBeenCalledTimes(1);
    expect(old).not.toHaveBeenCalled();
    expect(off).not.toHaveBeenCalled();
  });
  it("dismissing the top brings back the one under it", () => {
    expect(stackNote<NoteSpec>({ text: "Bad.", tone: "error" }, { text: "Copied." }).under?.text).toBe("Bad.");
    expect(stackNote<NoteSpec>({ text: "Bad.", tone: "error" }, { text: "Moved.", action: { label: "Undo", run: () => {} } }).under).toBeUndefined();
    expect(dropNote(stackNote<NoteSpec>({ text: "Bad.", tone: "error" }, { text: "Copied." }), "top")?.text).toBe("Bad.");
  });
  it("clear() wipes a held note too; the bar's Dismiss takes only its own", () => {
    const { result } = renderHook(() => useNote());
    act(() => result.current.show({ text: "Moved.", action: { label: "Undo", run: () => {} } }));
    act(() => result.current.show({ text: "Copied." }));
    act(() => result.current.clear());
    expect(result.current.note).toBe(null);
    act(() => result.current.show({ text: "Bad.", tone: "error" }));
    act(() => result.current.show({ text: "Copied." }));
    render(<NxScope><NoteBar note={result.current.note} onClear={result.current.clear} /></NxScope>);
    expect(document.querySelectorAll(".nx-note")).toHaveLength(2);
    act(() => fireEvent.click(screen.getAllByLabelText("Dismiss")[1]!));
    expect(result.current.note?.text).toBe("Bad.");
  });
});

describe("half typed words", () => {
  it("belong to the account, not the computer", () => {
    setDraftOwner("maya");
    writeDraft("note:f", "wall to 3 mm");
    setDraftOwner("luca");
    expect(readDraft("note:f")).toBe("");
    setDraftOwner("maya");
    expect(readDraft("note:f")).toBe("wall to 3 mm");
  });
});

describe("faces", () => {
  it("nobody changes color when another screen brings more people", () => {
    const a = Array.from({ length: 6 }, (_, i) => `A ${i}`);
    assignFaces([a]);
    const was = a.map(faceFill);
    assignFaces([["Zed", ...a, "Abe"], ["Other One", a[0]!]]);
    expect(a.map(faceFill)).toEqual(was);
    expect(new Set([...a, "Zed", "Abe"].map(faceFill)).size).toBe(8);
  });
  it("is nobody's color before the directory answered", () => {
    expect(faceFill("Maya Okafor")).toBe(faceFill("Hana Ishikawa"));
    assignFaces([["Maya Okafor", "Hana Ishikawa"]]);
    expect(faceFill("Maya Okafor")).not.toBe(faceFill("Hana Ishikawa"));
  });
  it("is one pass over the directory: whatever is opened afterwards, nobody flips, and fills are spread evenly", () => {
    const people = Array.from({ length: 25 }, (_, i) => `Person ${i}`);
    assignFaces([people.slice(0, 8), people.slice(8, 16), people.slice(16), people]);
    for (const t of [people.slice(0, 8), people.slice(8, 16), people.slice(16)]) expect(new Set(t.map(faceFill)).size).toBe(t.length);
    const uses = new Map<string, number>();
    for (const p of people) uses.set(faceFill(p), (uses.get(faceFill(p)) ?? 0) + 1);
    expect(Math.max(...uses.values())).toBeLessThanOrEqual(4);
    const was = people.map(faceFill);
    assignFaces([[people[9]!, people[1]!, people[17]!], people]);
    expect(people.map(faceFill)).toEqual(was);
  });
  it("is the same on the next launch, before anything is read", async () => {
    assignFaces([Array.from({ length: 10 }, (_, i) => `P ${i}`)]);
    const kept = JSON.parse(localStorage.getItem("helios.next.faces")!) as Record<string, number>;
    expect(Object.keys(kept)).toHaveLength(10);
    vi.resetModules();
    const again = await import("../kit/people");
    expect(again.faceFill("P 3")).toBe(again.FACE_FILLS[kept["P 3"]!]);
  });
});

describe("the gallery", () => {
  it("leaves no picture alone on a row when one more or one less across fits", () => {
    expect(columnsFor([3, 8], 7, true)).toBe(8);
    expect(columnsFor([3, 8], 7, false)).toBe(6);
    expect(columnsFor([3, 14], 7, true)).toBe(7);
    expect(columnsFor([169], 7, true)).toBe(7); // a long group is not worth a smaller picture
  });
  it("puts short groups next to each other, and never a collapsed one", () => {
    const g = (items: number, over = {}) => ({ items, wide: false, alone: false, ...over });
    expect(packGroups([g(3), g(3), g(8)], 7)).toEqual([[0, 1], [2]]);
    expect(packGroups([g(3, { alone: true }), g(3)], 7)).toEqual([[0], [1]]);
    expect(packGroups([g(1, { wide: true }), g(3)], 7)).toEqual([[0, 1]]);
    expect(packGroups([g(8), g(2)], 7)).toEqual([[0], [1]]);
  });
});

describe("the keyboard can be seen", () => {
  it("in a list with nothing picked", () => {
    render(<NxScope><DataList<{ id: string }> label="L" groups={[{ id: "g", items: [{ id: "a" }, { id: "b" }] }]} getId={(x) => x.id} getLabel={(x) => x.id} columns={[{ id: "n", head: "Name", width: "flex", cell: (x) => x.id }]} selection={NO_SELECTION} onSelect={() => {}} /></NxScope>);
    const grid = screen.getByRole("grid");
    fireEvent.keyDown(window, { key: "F6" });
    act(() => grid.focus());
    expect(grid.getAttribute("aria-activedescendant")).toBe("nx-row-a");
    expect(document.querySelector(".nx-cursor")?.getAttribute("data-id")).toBe("a");
    fireEvent.blur(grid);
    fireEvent.pointerDown(window);
    act(() => grid.focus());
    expect(document.querySelector(".nx-cursor")).toBe(null);
  });
});

describe("F6", () => {
  it("walks every pane and comes round, also past panes inside panes", () => {
    document.body.innerHTML = `<div class="nx-app">
      <nav data-pane><button aria-current="page">Vault</button></nav>
      <section data-pane tabindex="-1"><button>Play</button><div data-pane><div role="option" tabindex="0">Cabinet</div></div></section>
      <aside data-pane tabindex="0">Notes<div data-pane><button>Open</button></div></aside>
      <div data-pane>Nothing here</div>
    </div>`;
    const shown = () => true;
    const names = stops(document, shown).map((e) => e.textContent!.trim().slice(0, 7));
    expect(names).toEqual(["Vault", "Play", "Cabinet", "NotesOp", "Open"]);
    const seen: string[] = [];
    for (let i = 0; i < 6; i++) {
      movePane(1, document, shown);
      seen.push(document.activeElement!.textContent!.trim().slice(0, 4));
    }
    expect(seen).toEqual(["Vaul", "Play", "Cabi", "Note", "Open", "Vaul"]);
    movePane(-1, document, shown);
    expect(document.activeElement!.textContent).toBe("Open");
    document.body.innerHTML = "";
  });
});

describe("one camera for two models", () => {
  it("the one that was moved leads", () => {
    const mk = () => ({ follow: vi.fn() });
    const [a, b] = [mk(), mk()];
    const l = new CamLink();
    l.join(a as never);
    const leave = l.join(b as never);
    l.placed(a as never);
    l.placed(b as never);
    expect(b.follow).toHaveBeenCalledWith(a);
    l.moved(b as never);
    expect(a.follow).toHaveBeenCalledWith(b);
    leave();
    l.moved(a as never);
    expect(b.follow).toHaveBeenCalledTimes(1);
  });
});

describe("hooks", () => {
  it("useNote clears only what it showed", () => {
    const { result } = renderHook(() => useNote());
    act(() => result.current.show({ text: "a" }));
    act(() => result.current.clear());
    expect(result.current.note).toBe(null);
  });
});
