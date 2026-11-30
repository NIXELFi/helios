import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NO_SELECTION, click, coldSelection, contextClick, handSelection, jump, move, only, prune, selectAll } from "../kit/selection";
import { buildOffsets, lineAt, scrollTo, visibleRange } from "../kit/windowing";
import { ageText, dateText, dueText, gapText, middle, moneyText, rangeText, sizeText, splitName } from "../kit/format";
import { keyText } from "../kit/os";
import { assignFaces, faceFill, initials } from "../kit/people";
import { readDate, readNumber } from "../kit/Field";
import { loadState } from "../kit/States";
import { readDraft, writeDraft } from "../kit/store";
import { chordOf, normalChord } from "../shell/keys";
import { createNav } from "../shell/nav";
import { matchScore } from "../shell/commands";
import { readModules } from "../shell/registry";
import { __resetBusy, busyReasons, registerBusy } from "../../shell/busy";
import { __resetLayers, closeTopLayer, keyboardTaken, pushLayer } from "../kit/layers";

const O = ["a", "b", "c", "d", "e"];
const ids = (s: { ids: ReadonlySet<string> }) => [...s.ids].sort().join("");

describe("selection", () => {
  it("a restored selection is cold until a hand touches it", () => {
    const s = coldSelection("b");
    expect(s.hand).toBe(false);
    expect(move(s, O, 1, {}).hand).toBe(true);
    expect(click(s, O, "b", {}).hand).toBe(true);
  });
  it("ranges from the anchor, both ways", () => {
    const s = click(NO_SELECTION, O, "c", {});
    expect(ids(click(s, O, "e", { shift: true }))).toBe("cde");
    expect(ids(click(click(s, O, "e", { shift: true }), O, "a", { shift: true }))).toBe("abc");
  });
  it("Mod toggles and Mod Shift adds", () => {
    let s = click(NO_SELECTION, O, "a", {});
    s = click(s, O, "c", { mod: true });
    expect(ids(s)).toBe("ac");
    s = click(s, O, "e", { shift: true, mod: true });
    expect(ids(s)).toBe("acde");
    expect(ids(click(s, O, "c", { mod: true }))).toBe("ade");
  });
  it("arrows clamp, Shift extends, Home and End jump", () => {
    const s = handSelection("a");
    expect(move(s, O, -1, {}).lead).toBe("a");
    expect(ids(move(s, O, 2, { shift: true }))).toBe("abc");
    expect(move(s, O, "end", {}).lead).toBe("e");
    expect(move(NO_SELECTION, O, 1, {}).lead).toBe("a");
    expect(move(NO_SELECTION, O, -1, {}).lead).toBe("e");
  });
  it("a context menu keeps a selected set and replaces otherwise", () => {
    const s = { ...handSelection("a"), ids: new Set(["a", "b"]) };
    expect(ids(contextClick(s, "b"))).toBe("ab");
    expect(ids(contextClick(s, "d"))).toBe("d");
  });
  it("a row that vanished is never replaced by its neighbour, only the keyboard moves", () => {
    const s = handSelection("c");
    const next = prune(s, ["a", "b", "d"], O);
    expect(next.ids.size).toBe(0);
    expect(next.lead).toBe("d");
    expect(next.hand).toBe(false);
    expect(prune(s, O, O)).toBe(s);
  });
  it("only, all, jump", () => {
    expect(only(handSelection("a"))).toBe("a");
    expect(only(selectAll(NO_SELECTION, O))).toBeNull();
    const L = ["Bore", "Boss", "Cap", "bolt"];
    expect(jump(L, -1, "b")).toBe(0);
    expect(jump(L, 0, "b")).toBe(1);
    expect(jump(L, 1, "bo")).toBe(1);
    expect(jump(L, 0, "bol")).toBe(3);
    expect(jump(L, 0, "z")).toBe(-1);
  });
});

describe("windowing", () => {
  const o = buildOffsets(Array.from({ length: 13000 }, (_, i) => (i % 100 === 0 ? 40 : 28)));
  it("draws a screenful out of 13,000", () => {
    const [a, b] = visibleRange(o, 180000, 700);
    expect(b - a).toBeLessThan(60);
    expect(o.tops[a]!).toBeLessThanOrEqual(180000);
    expect(o.tops[b]!).toBeGreaterThanOrEqual(180700);
  });
  it("finds lines and scroll targets", () => {
    expect(lineAt(o, 0)).toBe(0);
    expect(lineAt(o, 40)).toBe(1);
    expect(scrollTo(o, 1, 0, 700)).toBeNull();
    expect(scrollTo(o, 500, 0, 700)).toBe(o.tops[501]! - 700 + 4);
    expect(scrollTo(o, 3, 5000, 700, 28)).toBe(o.tops[3]! - 28);
    expect(visibleRange(buildOffsets([]), 0, 100)).toEqual([0, 0]);
  });
});

describe("format", () => {
  const now = new Date(2026, 10, 29, 14, 10);
  it("dates", () => {
    expect(dateText(new Date(2026, 10, 29, 14, 8), { now })).toBe("2:08 PM");
    expect(dateText("2026-11-29", { now })).toBe("Today");
    expect(dateText(new Date(2026, 10, 27, 16, 48), { now, time: true })).toBe("Friday 4:48 PM");
    expect(dateText("2026-12-08", { now })).toBe("Dec 8");
    expect(dateText("2027-01-02", { now })).toBe("Jan 2, 2027");
    expect(dateText("2027-01-02", { now, column: true })).toBe("Jan 2");
    expect(dateText(null)).toBe("");
    expect(dateText("nonsense")).toBe("");
    expect(dueText("2026-11-27", now)).toBe("2 days late");
    expect(dueText("2026-11-30", now)).toBe("Tomorrow");
    expect(rangeText("2026-11-28", "2026-12-04", now)).toBe("Nov 28 to Dec 4");
    expect(ageText(new Date(2026, 10, 10, 9), now)).toBe("19 days");
  });
  it("sizes, money, gaps, names", () => {
    expect(sizeText(18.4 * 1024 * 1024)).toBe("18.4 MB");
    expect(sizeText(1.1 * 1024 ** 3)).toBe("1.1 GB");
    expect(moneyText(-4560)).toBe("-$45.60");
    expect(moneyText(118420)).toBe("$1,184.20");
    expect(gapText(-0.543)).toBe("-0.543");
    expect(gapText(0.049)).toBe("+0.049");
    expect(splitName("a.b.SLDPRT")).toEqual(["a.b", ".SLDPRT"]);
    expect(splitName("Part1^Upright Mount")).toEqual(["Part1^Upright Mount", ""]);
    const cut = middle("SDM27 EV Motor Controller Mount Extrude.SLDPRT", (t) => t.length <= 24);
    expect(cut.endsWith(".SLDPRT")).toBe(true);
    expect(cut.length).toBeLessThanOrEqual(24);
  });
  it("key words per platform", () => {
    expect(keyText("Mod+Shift+E", "mac")).toBe("Shift Cmd E");
    expect(keyText("Mod+Shift+e", "win")).toBe("Ctrl Shift E");
    expect(keyText("Alt+ArrowLeft", "win")).toBe("Alt Left");
    expect(keyText("Ctrl+1", "mac")).toBe("Control 1");
  });
});

describe("people", () => {
  it("neighbours never share a fill", () => {
    const team = ["Maya Okafor", "Hana Ishikawa", "Wren Adeyemi", "Theo Lindqvist", "Luca Ferrante", "Diego Salcedo"];
    assignFaces([team]);
    expect(new Set(team.map(faceFill)).size).toBe(team.length);
    assignFaces([]);
    expect(initials("Alexandria Vandermeer-Constantinopoulos")).toBe("AV");
    expect(initials("")).toBe("?");
  });
});

describe("typed values", () => {
  const now = new Date(2026, 10, 29);
  it("numbers: empty, not a number, never NaN", () => {
    expect(readNumber(" 2.5 ")).toBe(2.5);
    expect(readNumber("1,200")).toBe(1200);
    expect(readNumber("")).toBeNull();
    for (const bad of ["abc", "1..2", "--1", "Infinity", "1e999"]) expect(readNumber(bad)).toBeUndefined();
  });
  it("dates are local calendar days", () => {
    expect(readDate("12/8", now)).toBe("2026-12-08");
    expect(readDate("Dec 8", now)).toBe("2026-12-08");
    expect(readDate("jan 2", now)).toBe("2027-01-02");
    expect(readDate("11/27", now)).toBe("2026-11-27");
    expect(readDate("fri", now)).toBe("2026-12-04");
    expect(readDate("2026-02-30", now)).toBeUndefined();
    expect(readDate("soon", now)).toBeUndefined();
    expect(readDate("", now)).toBeNull();
  });
});

describe("loadState", () => {
  const q = { isEmpty: (d: unknown[]) => d.length === 0 };
  it("empty is impossible before one success, and a failed refresh keeps the data", () => {
    expect(loadState({ ...q, data: [], loading: true, error: null, everLoaded: false }).state).toBe("loading");
    expect(loadState({ ...q, data: [], loading: false, error: "boom", everLoaded: false })).toEqual({ state: "failed", error: "boom" });
    expect(loadState({ ...q, data: [], loading: false, error: null, everLoaded: true }).state).toBe("empty");
    const at = new Date();
    expect(loadState({ ...q, data: [1], loading: false, error: { message: "offline" }, loadedAt: at, everLoaded: true })).toEqual({ state: "data", data: [1], stale: at, error: "offline" });
  });
});

describe("drafts", () => {
  beforeEach(() => localStorage.clear());
  it("belong to their object and vanish when emptied", () => {
    writeDraft("note:f1", "wall 2.5 to 3.0");
    expect(readDraft("note:f1")).toBe("wall 2.5 to 3.0");
    expect(readDraft("note:f2")).toBe("");
    writeDraft("note:f1", "  ");
    expect(readDraft("note:f1")).toBe("");
  });
});

describe("keys", () => {
  const k = (p: Partial<KeyboardEvent>) => ({ key: "", code: "", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...p }) as KeyboardEvent;
  it("reads what was meant, not what Option typed", () => {
    expect(chordOf(k({ key: "\u00df", code: "KeyS", altKey: true, metaKey: true }), "mac")).toBe("Mod+Alt+S");
    expect(chordOf(k({ key: "e", code: "KeyE", ctrlKey: true }), "win")).toBe("Mod+E");
    expect(chordOf(k({ key: "1", code: "Digit1", ctrlKey: true }), "mac")).toBe("Ctrl+1");
    expect(chordOf(k({ key: "E", code: "KeyE", metaKey: true, shiftKey: true }), "mac")).toBe("Mod+Shift+E");
    expect(chordOf(k({ key: "?", code: "Slash", shiftKey: true }), "mac")).toBe("?");
    expect(chordOf(k({ key: "y", code: "KeyY" }), "win")).toBe("y");
    expect(chordOf(k({ key: "S", code: "KeyS", shiftKey: true }), "win")).toBe("Shift+s");
  });
  it("one spelling", () => {
    expect(normalChord("Shift+Mod+e")).toBe("Mod+Shift+E");
    expect(normalChord("Y")).toBe("y");
    expect(normalChord("Mod+,")).toBe("Mod+,");
  });
});

describe("nav", () => {
  const make = () => {
    const disk = new Map<string, unknown>();
    return { disk, nav: createNav((m) => disk.get(m) ?? null, (m, p) => void disk.set(m, p)) };
  };
  it("Back goes to the exact last place", () => {
    const { nav } = make();
    nav.go("today");
    nav.go("vault", { folder: "a" });
    nav.go("vault", { folder: "b" });
    nav.go("logs");
    expect(nav.back()).toEqual({ module: "vault", place: { folder: "b" } });
    expect(nav.placeOf("vault")).toEqual({ folder: "b" });
    expect(nav.back()).toEqual({ module: "vault", place: { folder: "a" } });
    expect(nav.forward()).toEqual({ module: "vault", place: { folder: "b" } });
    nav.go("pm");
    expect(nav.forward()).toBeNull();
  });
  it("no place means where it was; the same place twice is one entry", () => {
    const { nav } = make();
    nav.go("vault", { folder: "a" });
    nav.go("logs");
    nav.go("vault");
    expect(nav.current()).toEqual({ module: "vault", place: { folder: "a" } });
    nav.go("vault", { folder: "a" });
    expect(nav.get().entries.length).toBe(3);
  });
  it("a restored place is cold until it is moved by hand", () => {
    const { nav, disk } = make();
    disk.set("vault", { folder: "z" });
    expect(nav.placeOf("vault")).toEqual({ folder: "z" });
    expect(nav.isCold("vault")).toBe(true);
    nav.go("vault", { folder: "y" });
    expect(nav.isCold("vault")).toBe(false);
  });
  it("a hidden module settles without moving the window", () => {
    const { nav } = make();
    nav.go("logs");
    const heard = vi.fn();
    nav.subscribe(heard);
    nav.settle("vault", { folder: "q" });
    expect(nav.current()?.module).toBe("logs");
    expect(heard).toHaveBeenCalledTimes(1);
  });
});

describe("matchScore", () => {
  it("finds without the number", () => {
    expect(matchScore("caliper front", "caliper_bracket_front.SLDPRT")).toBeGreaterThan(0);
    expect(matchScore("upright lf", "27-SU-0310 Upright LF.SLDPRT")).toBeGreaterThan(matchScore("upright lf", "Copy of old upright for LF test rig.SLDPRT"));
    expect(matchScore("zzz", "Upright")).toBe(0);
    expect(matchScore("", "Upright")).toBe(0);
  });
});

describe("registry", () => {
  const C = () => null;
  it("first module wins, providers sort by rank, slots merge", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const P1 = () => null;
    const P2 = () => null;
    const r = readModules({
      "../b/module.tsx": { module: { id: "vault", component: C, Provider: P2, rank: 20 } },
      "../a/module.tsx": { default: { id: "pm", component: C, Provider: P1, rank: 10, slots: { settings: C } } },
      "../c/module.tsx": { module: { id: "vault", component: C } },
      "../d/module.tsx": {},
    });
    expect([...r.places.keys()]).toEqual(["pm", "vault"]);
    expect(r.providers).toEqual([P1, P2]);
    expect(r.slots.settings).toBe(C);
    expect(err).toHaveBeenCalledOnce();
    err.mockRestore();
  });
});

describe("busy and layers", () => {
  afterEach(() => {
    __resetBusy();
    __resetLayers();
  });
  it("holds until released, once", () => {
    const off = registerBusy("a", "A check-in is being sent");
    expect(busyReasons()).toEqual(["A check-in is being sent"]);
    off();
    off();
    expect(busyReasons()).toEqual([]);
  });
  it("Esc closes the top thing only; a line does not take the keyboard", () => {
    const a = vi.fn();
    const b = vi.fn();
    const offA = pushLayer("line", a);
    expect(keyboardTaken()).toBe(false);
    const offB = pushLayer("menu", b);
    expect(keyboardTaken()).toBe(true);
    closeTopLayer();
    expect(b).toHaveBeenCalledOnce();
    expect(a).not.toHaveBeenCalled();
    offB();
    offA();
    expect(closeTopLayer()).toBe(false);
  });
});
