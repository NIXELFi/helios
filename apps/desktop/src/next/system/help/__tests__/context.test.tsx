import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => true), isTauri: () => false }));
const shellCtx = { openHelp: vi.fn(), open: vi.fn(), openSearch: vi.fn() };
vi.mock("../../../shell", async () => {
  const nav = await vi.importActual<typeof import("../../../shell/nav")>("../../../shell/nav");
  const places = await vi.importActual<typeof import("../../../shell/places")>("../../../shell/places");
  return { useShell: () => shellCtx, nav: nav.nav, placeInfo: places.placeInfo };
});
vi.mock("../../../../shell/report/useReports", () => ({ useReports: () => ({ reports: [], loadedAt: 1, error: null, loading: false, refetch: vi.fn() }) }));

import { NxScope, WHATS_THIS, closeFloat, openContextMenu, openMenu, setMenuHelp, type MenuItem } from "../../../kit";
import type { ShellServices } from "../../../shell";
import { HelpPanel, resolvePage } from "../HelpPanel";
import { AFTERMATH_MS, MenuAnswer, PointAnswer, anchorOf, runMode } from "../WhatsThis";
import { labelOf, marksIn, moduleOf, pointedAt, setWhatsThis, whatsThisOn } from "../mode";
import { explainMenu, topicForPlace } from "../registry";

afterEach(() => {
  closeFloat(false);
  setMenuHelp(null);
  setWhatsThis(false);
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("Help opens on where you are", () => {
  it("by place", () => {
    expect(topicForPlace("vault", { kind: "deleted" }).id).toBe("vault-deleted");
    expect(topicForPlace("vault", { kind: "folder", id: "x" }).id).toBe("vault");
    expect(topicForPlace("vault", { kind: "settings" }).id).toBe("vault-left-out");
    expect(topicForPlace("pm", { view: "gantt" }).id).toBe("pm-timeline");
    expect(topicForPlace("pm", { create: {} }).id).toBe("pm-new-task");
    expect(topicForPlace("agora", { at: "votes" }).id).toBe("agora-vote");
    expect(topicForPlace("agora", { new: true }).id).toBe("agora-request");
    expect(topicForPlace("agora", { at: "budgets" }).id).toBe("agora-budgets");
    expect(topicForPlace("logs", null).id).toBe("logs");
    expect(topicForPlace("shell").id).toBe("start");
    expect(topicForPlace(null).id).toBe("start");
  });

  it("old page names and words still land", () => {
    expect(resolvePage("marks")).toBe("vault-marks");
    expect(resolvePage("my-reports")).toBe("my-reports");
    expect(resolvePage("checkout")).toBe("vault-checkout");
    expect(resolvePage("leftout")).toBe("words");
    expect(resolvePage("no-such-page")).toBeNull();
  });
});

describe("what an element belongs to", () => {
  it("its scene, Search, the frame, or the place on screen", () => {
    document.body.innerHTML = `
      <section data-scene="agora"><button id="a">Send</button></section>
      <div class="nx-searchpanel"><button id="s">Open</button></div>
      <button class="nx-acct" id="acct">Account</button>
      <div class="nx-tbar"><button id="bar">Filter</button></div>`;
    const el = (id: string) => document.getElementById(id)!;
    expect(moduleOf(el("a"), "vault")).toBe("agora");
    expect(moduleOf(el("s"), "vault")).toBe("search");
    expect(moduleOf(el("acct"), "vault")).toBe("shell");
    expect(moduleOf(el("bar"), "vault")).toBe("vault");
    expect(moduleOf(el("bar"))).toBe("shell");
  });

  it("reads a control's name, its dimmed reason and its marks", () => {
    document.body.innerHTML = `
      <section data-scene="vault"><div data-help="vault.file">
        <button id="b" aria-disabled="true" data-tip="Mia has it checked out">Check out<kbd>Ctrl</kbd></button>
        <span id="m" data-mark="gold" aria-label="Checked out by Mia"><svg><title>x</title></svg></span>
      </div></section>`;
    const p = pointedAt(document.getElementById("b")!);
    expect(p).toMatchObject({ module: "vault", helpId: "vault.file", label: "Check out", why: "Mia has it checked out" });
    expect(marksIn(document.getElementById("m"))).toEqual([{ name: "gold", title: "Checked out by Mia" }]);
    expect(labelOf(document.getElementById("m")!)).toBe("Checked out by Mia");
    expect(labelOf(document.getElementById("b")!)).toBe("Check out");
  });
});

describe("menus get What's this?", () => {
  const items: MenuItem[] = [{ label: "Open", run: vi.fn() }, { label: "Check out", run: vi.fn() }];

  it("last, after a line, only while Help is there to answer", () => {
    const target = document.createElement("div");
    target.innerHTML = `<section data-scene="vault"><div id="row"></div></section>`;
    document.body.append(target);
    const row = document.getElementById("row")!;
    render(<NxScope><span /></NxScope>);
    act(() => openContextMenu({ clientX: 10, clientY: 10, target: row, preventDefault() {}, stopPropagation() {} } as never, items));
    expect(screen.queryByText(WHATS_THIS)).toBeNull();
    act(() => closeFloat(false));

    const seen: unknown[] = [];
    setMenuHelp((c) => {
      seen.push(c);
      return () => {};
    });
    act(() => openContextMenu({ clientX: 10, clientY: 10, target: row, preventDefault() {}, stopPropagation() {} } as never, items));
    const menu = screen.getByRole("menu");
    const all = [...menu.querySelectorAll("[role=menuitem]")].map((x) => x.textContent);
    expect(all[all.length - 1]).toContain(WHATS_THIS);
    expect(menu.querySelector("hr")).toBeTruthy();
    expect((seen[0] as { target: Element }).target).toBe(row);
  });

  it("not on a menu that is only choices of a button, and never twice", () => {
    const help = vi.fn(() => () => {});
    setMenuHelp(help);
    render(<NxScope><button id="btn">Sort</button></NxScope>);
    const btn = document.getElementById("btn")!;
    act(() => openMenu(btn, [{ label: "By name", checked: true, run: vi.fn() }, { label: "By date", checked: false, run: vi.fn() }]));
    expect(screen.queryByText(WHATS_THIS)).toBeNull();
    act(() => closeFloat(false));
    act(() => openMenu(btn, items, { help: true }));
    expect(screen.getAllByText(WHATS_THIS)).toHaveLength(1);
  });

  it("a broken explainer never breaks the menu", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    setMenuHelp(() => {
      throw new Error("boom");
    });
    render(<NxScope><button id="btn">More</button></NxScope>);
    act(() => openMenu(document.getElementById("btn")!, items));
    expect(screen.getByText("Check out")).toBeTruthy();
    expect(screen.queryByText(WHATS_THIS)).toBeNull();
    err.mockRestore();
  });
});

describe("the answers", () => {
  it("a menu: what it is about, each item, why one is dimmed, and a way to Help", () => {
    const onMore = vi.fn();
    const e = explainMenu("vault", [{ label: "Check out", why: "Mia has it checked out", run: () => {} }, { label: "Versions", items: [] }]);
    render(<NxScope><MenuAnswer e={e} onMore={onMore} /></NxScope>);
    expect(screen.getByText("A file in the vault")).toBeTruthy();
    expect(screen.getByText(/Dimmed now: Mia has it checked out\./)).toBeTruthy();
    fireEvent.click(screen.getByText(/More in Help/));
    expect(onMore).toHaveBeenCalledWith(e.topic!.id);
  });

  it("a button found by pointing", () => {
    document.body.innerHTML = `<section data-scene="agora"><button id="b">Request a part</button></section>`;
    const p = pointedAt(document.getElementById("b")!);
    render(<NxScope><PointAnswer p={p} onMore={vi.fn()} /></NxScope>);
    expect(screen.getByRole("heading", { name: "Request a part" })).toBeTruthy();
  });
});

describe("the Help panel", () => {
  const services = (active: string) => ({ active, user: { id: "u" }, setReportKind: vi.fn(), setSettingsTab: vi.fn() }) as unknown as ShellServices;

  it("opens on the page of the place on screen, and searches as you type", () => {
    render(<NxScope><HelpPanel s={services("agora")} onClose={vi.fn()} /></NxScope>);
    expect(screen.getByRole("heading", { level: 2, name: "Agora" })).toBeTruthy();
    expect(screen.getByText("Here, in Agora")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Search help"), { target: { value: "chekc out" } });
    expect(screen.getAllByText("How do I check out a part?").length).toBeGreaterThan(0);
    fireEvent.keyDown(screen.getByLabelText("Search help"), { key: "Enter" });
    expect(screen.getByRole("heading", { level: 2, name: /check out/i })).toBeTruthy();
  });

  it("Show me only goes there, and closes Help", () => {
    const onClose = vi.fn();
    render(<NxScope><HelpPanel s={services("vault")} onClose={onClose} /></NxScope>);
    fireEvent.click(screen.getByText("Deleted, and putting back"));
    const show = screen.getByRole("button", { name: "Open Deleted" });
    fireEvent.click(show);
    expect(onClose).toHaveBeenCalled();
    expect(shellCtx.open).toHaveBeenCalledWith("vault", expect.objectContaining({ kind: "deleted" }));
  });

  it("Try it can start What's this?", async () => {
    vi.useFakeTimers();
    render(<NxScope><HelpPanel s={services("shell")} onClose={vi.fn()} /></NxScope>);
    fireEvent.click(screen.getAllByText("Help and What's this?")[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Try What's this" }));
    act(() => vi.runAllTimers());
    expect(whatsThisOn()).toBe(true);
    vi.useRealTimers();
  });
});

describe("the Shift F1 mode never acts", () => {
  const start = () => {
    const answer = vi.fn();
    setWhatsThis(true);
    const stop = runMode({ active: () => "vault", answer });
    return { answer, stop: () => { stop(); setWhatsThis(false); } };
  };
  const page = () => {
    document.body.innerHTML = `<section data-scene="vault"><button id="go">Check out</button><button id="off" disabled>Delete...</button><input id="t" /></section>`;
    const go = document.getElementById("go")!;
    const acted = vi.fn();
    go.addEventListener("click", acted);
    document.addEventListener("keydown", acted);
    go.addEventListener("dragstart", acted);
    return { go, acted };
  };

  it("a press explains and nothing it was on acts, not even the second click", () => {
    vi.useFakeTimers();
    const { go, acted } = page();
    const m = start();
    fireEvent.pointerDown(go);
    fireEvent.mouseDown(go);
    fireEvent.click(go);
    fireEvent.click(go);
    fireEvent.dblClick(go);
    act(() => vi.advanceTimersByTime(10));
    expect(m.answer).toHaveBeenCalledTimes(1);
    expect(m.answer.mock.calls[0]![0]).toMatchObject({ label: "Check out", module: "vault" });
    expect(acted).not.toHaveBeenCalled();
    expect(whatsThisOn()).toBe(false);
    act(() => vi.advanceTimersByTime(AFTERMATH_MS));
    m.stop();
    fireEvent.click(go);
    expect(acted).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("a disabled button is explained on the press", () => {
    vi.useFakeTimers();
    page();
    const m = start();
    fireEvent.pointerDown(document.getElementById("off")!);
    act(() => vi.advanceTimersByTime(10));
    expect(m.answer.mock.calls[0]![0]).toMatchObject({ label: "Delete..." });
    m.stop();
    vi.useRealTimers();
  });

  it("keys do not act: Enter explains what has the focus, Delete and the rest are swallowed, Tab moves", () => {
    vi.useFakeTimers();
    const { go, acted } = page();
    go.focus();
    const m = start();
    const del = fireEvent.keyDown(go, { key: "Delete" });
    const k = fireEvent.keyDown(go, { key: "k", ctrlKey: true });
    const tab = fireEvent.keyDown(go, { key: "Tab" });
    expect([del, k, tab]).toEqual([false, false, true]);
    expect(acted).toHaveBeenCalledTimes(1); // only Tab reached the page
    fireEvent.keyDown(go, { key: "Enter" });
    act(() => vi.advanceTimersByTime(10));
    expect(m.answer.mock.calls[0]![0]).toMatchObject({ label: "Check out" });
    expect(acted).toHaveBeenCalledTimes(1);
    m.stop();
    vi.useRealTimers();
  });

  it("Esc ends the mode before anything on the page sees it", () => {
    const { go, acted } = page();
    const m = start();
    expect(fireEvent.keyDown(go, { key: "Escape" })).toBe(false);
    expect(acted).not.toHaveBeenCalled();
    expect(whatsThisOn()).toBe(false);
    m.stop();
  });

  it("a drag does not start", () => {
    const { go, acted } = page();
    const m = start();
    fireEvent.dragStart(go);
    expect(acted).not.toHaveBeenCalled();
    m.stop();
  });
});

describe("a menu's answer keeps its place", () => {
  it("when the button it opened from is gone, it opens where the button was", () => {
    document.body.innerHTML = `<button id="b">More</button>`;
    const b = document.getElementById("b")!;
    b.getBoundingClientRect = () => ({ left: 40, bottom: 70, top: 50, right: 90, width: 50, height: 20, x: 40, y: 50, toJSON() {} });
    const at = anchorOf({ items: [], at: b, target: b, mark: null });
    expect(at()).toBe(b);
    b.remove();
    expect(at()).toEqual({ x: 40, y: 70 });
  });
});
