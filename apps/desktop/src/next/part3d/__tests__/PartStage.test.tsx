import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
const gpu = vi.hoisted(() => ({ on: true, software: false, made: 0, disposed: 0, models: [] as unknown[], draws: 0, cams: [] as { scale: number; q: number[] }[], lost: 0 }));
vi.mock("../renderer", async (original) => ({
  ...(await original<typeof import("../renderer")>()),
  createContext: () => (gpu.on ? { gl: { isContextLost: () => false, getExtension: () => ({ loseContext: () => gpu.lost++ }) }, software: gpu.software } : null),
  PartRenderer: class {
    dark = false;
    constructor() {
      gpu.made++;
    }
    setModel(m: unknown) {
      gpu.models.push(m);
    }
    render(c: { scale: number; q: number[] }) {
      gpu.draws++;
      gpu.cams.push(c);
    }
    dispose() {
      gpu.disposed++;
    }
  },
}));

import { PartStage, type PartViewState } from "..";
import { SPIN_IDLE_MS } from "../PartStage";
import { __resetPartMeshes } from "../usePartMesh";
import { __resetPartPreviews } from "../../../modules/vault/data/usePartPreview";
import { reply } from "./fixture";

const ROOT = "/Users/x/Helios";
const PATH = `${ROOT}/SDM27/Upright.SLDPRT`;
const SHA = "a".repeat(64);
const PNG = "data:image/png;base64,AA";
let mesh: () => unknown;
let picture: () => unknown;
let intersect: ((on: boolean) => void) | null;

beforeEach(() => {
  __resetPartMeshes();
  __resetPartPreviews();
  Object.assign(gpu, { on: true, software: false, made: 0, disposed: 0, models: [], draws: 0, cams: [], lost: 0 });
  localStorage.setItem("helios.vault.localFolder", ROOT);
  mesh = () => reply(SHA);
  picture = () => ({ status: "ready", preview: { url: PNG, width: 400, height: 300, kind: "cutout", luma: 120 }, sha256: SHA });
  invoke.mockReset();
  invoke.mockImplementation(async (c: string) => (c === "part_mesh" ? mesh() : c === "part_preview" ? picture() : c === "cached_part_mesh" ? new ArrayBuffer(0) : null));
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 600 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 400 });
  intersect = null;
  vi.stubGlobal("IntersectionObserver", class {
    constructor(cb: (e: { isIntersecting: boolean }[]) => void) {
      intersect = (on) => cb([{ isIntersecting: on }]);
    }
    observe() {}
    disconnect() {}
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  localStorage.clear();
});

const view = () => document.querySelector<HTMLElement>(".nx-p3d")!;
const showing = () => view().dataset.showing;
/** The picture rests until somebody asks for the model. */
const turn = async () => fireEvent.click(await screen.findByRole("button", { name: "Turn in 3D" }));

describe("PartStage", () => {
  it("shows the poster at once, and the model in its place when it is turned", async () => {
    let give!: (v: unknown) => void;
    mesh = () => new Promise((r) => (give = r));
    const states: PartViewState[] = [];
    render(<PartStage path={PATH} sha={SHA} name="Upright.SLDPRT" onState={(s) => states.push(s)} />);
    await waitFor(() => expect(showing()).toBe("poster"));
    expect(view().querySelector("img")!.src).toBe(PNG);
    expect(gpu.made).toBe(0);
    await waitFor(() => expect(give).toBeTruthy());
    await act(async () => give(reply(SHA)));
    await turn();
    await waitFor(() => expect(showing()).toBe("model"));
    expect(invoke).toHaveBeenCalledWith("part_mesh", { root: ROOT, path: PATH, sha256: SHA, detail: "fast" });
    expect(view().getAttribute("role")).toBe("application");
    expect(states.map((s) => s.showing)).toEqual(expect.arrayContaining(["poster", "model"]));
    expect(screen.getByRole("button", { name: "Fit" })).toBeTruthy();
  });

  it("has something to drag the file by, which is no button and no stop for Tab, and nothing where it cannot be dragged", async () => {
    const start = vi.fn();
    render(<PartStage path={PATH} sha={SHA} name="Upright.SLDPRT" dragOut={{ draggable: true, onDragStart: start }} />);
    await screen.findByRole("button", { name: "Turn in 3D" });
    expect(screen.queryByRole("button", { name: "Drag into SolidWorks" })).toBeNull();
    const by = screen.getByRole("img", { name: "Drag into SolidWorks" });
    expect([by.tabIndex, by.draggable, by.querySelector("button")]).toEqual([-1, true, null]);
    fireEvent.dragStart(by);
    expect(start).toHaveBeenCalledTimes(1);
    cleanup();
    // Off Windows.
    render(<PartStage path={PATH} sha={SHA} name="Upright.SLDPRT" dragOut={{}} />);
    await screen.findByRole("button", { name: "Turn in 3D" });
    expect(screen.queryByLabelText("Drag into SolidWorks")).toBeNull();
  });

  it("keeps the poster when there is no WebGL, and the tile when there is no poster", async () => {
    gpu.on = false;
    render(<PartStage path={PATH} sha={SHA} name="Upright.SLDPRT" />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("part_mesh", expect.anything()));
    await new Promise((r) => setTimeout(r, 60));
    expect(showing()).toBe("poster");
    expect(view().querySelector("canvas")).toBeNull();
    expect(screen.queryByRole("button", { name: "Fit" })).toBeNull();
    cleanup();
    __resetPartPreviews();
    picture = () => ({ status: "none", preview: null, sha256: SHA });
    render(<PartStage path={PATH} sha={SHA} name="Upright.SLDPRT" />);
    await waitFor(() => expect(view().textContent).toContain("SLDPRT"));
    expect(showing()).toBe("tile");
  });

  it("says why there is no model", async () => {
    mesh = () => reply(SHA, { status: "nostream", meshes: [], triangles: 0, parts: 0 });
    let last: PartViewState | null = null;
    render(<PartStage path={PATH} sha={SHA} name="Mirror.SLDPRT" onState={(s) => (last = s)} />);
    await waitFor(() => expect(last?.status).toBe("nostream"));
    expect(last!.note).toMatch(/Saved without a 3D preview/);
    expect(showing()).toBe("poster");
  });

  it("never shows content under a sha it does not have", async () => {
    mesh = () => reply("b".repeat(64));
    let last: PartViewState | null = null;
    render(<PartStage path={PATH} sha={SHA} name="Upright.SLDPRT" onState={(s) => (last = s)} />);
    await waitFor(() => expect(last?.status).toBe("failed"));
    expect(gpu.models).toHaveLength(0);
  });

  it("the picture rests: a press does not swap it, a drag does, and the button goes back", async () => {
    render(<PartStage path={PATH} sha={SHA} name="Upright.SLDPRT" />);
    await screen.findByRole("button", { name: "Turn in 3D" });
    await new Promise((r) => setTimeout(r, 120));
    expect([showing(), gpu.made]).toEqual(["poster", 0]);
    fireEvent.pointerDown(view(), { pointerId: 1, clientX: 100, clientY: 100 });
    fireEvent.pointerUp(view(), { pointerId: 1 });
    expect(showing()).toBe("poster");
    fireEvent.pointerDown(view(), { pointerId: 1, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(view(), { pointerId: 1, clientX: 130, clientY: 100 });
    await waitFor(() => expect(showing()).toBe("model"));
    fireEvent.pointerUp(view(), { pointerId: 1 });
    fireEvent.click(screen.getByRole("button", { name: "Back to the picture" }));
    await waitFor(() => expect(showing()).toBe("poster"));
  });

  it("does not ask for drawings", async () => {
    render(<PartStage path={`${ROOT}/a.SLDDRW`} sha={SHA} name="a.SLDDRW" />);
    await waitFor(() => expect(showing()).toBe("poster"));
    await new Promise((r) => setTimeout(r, 160));
    expect(invoke.mock.calls.some((c) => c[0] === "part_mesh")).toBe(false);
  });

  it("turns, zooms and fits from the keyboard, and keeps keys it does not use", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} })); // reduced motion: no waiting
    const above = vi.fn();
    render(
      <div onKeyDown={above}>
        <PartStage path={PATH} sha={SHA} name="Upright.SLDPRT" />
      </div>,
    );
    await turn();
    await waitFor(() => expect(showing()).toBe("model"));
    const last = () => gpu.cams[gpu.cams.length - 1]!;
    const press = async (key: string, o = {}) => {
      const n = gpu.draws;
      fireEvent.keyDown(view(), { key, ...o });
      await waitFor(() => expect(gpu.draws).toBeGreaterThan(n));
    };
    const home = last();
    await press("ArrowLeft");
    expect(last().q).not.toEqual(home.q);
    await press("+");
    const big = last().scale;
    await press("f");
    expect(last().scale).toBeLessThan(big);
    await press("Home");
    expect(last().scale).toBeCloseTo(home.scale);
    expect(above).not.toHaveBeenCalled();
    fireEvent.keyDown(view(), { key: " " });
    fireEvent.keyDown(view(), { key: "ArrowLeft", ctrlKey: true });
    expect(above).toHaveBeenCalledTimes(2);
  });

  it("zooms with the wheel, or only once focused when told so", async () => {
    render(<PartStage path={PATH} sha={SHA} name="Upright.SLDPRT" wheel="focus" />);
    await turn();
    await waitFor(() => expect(showing()).toBe("model"));
    (document.activeElement as HTMLElement).blur();
    const roll = (o = {}) => {
      const e = new WheelEvent("wheel", { deltaY: -100, bubbles: true, cancelable: true, ...o });
      view().dispatchEvent(e);
      return e.defaultPrevented;
    };
    expect(roll()).toBe(false);
    expect(roll({ ctrlKey: true })).toBe(true);
    view().focus();
    expect(roll()).toBe(true);
  });

  it("stops while hidden, gives the memory back after a while, and comes back", async () => {
    render(<PartStage path={PATH} sha={SHA} name="Upright.SLDPRT" />);
    await turn();
    await waitFor(() => expect(showing()).toBe("model"));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    act(() => intersect!(false));
    const n = gpu.draws;
    window.dispatchEvent(new Event("resize"));
    vi.advanceTimersByTime(10_000);
    expect([gpu.draws, gpu.disposed]).toEqual([n, 0]);
    vi.advanceTimersByTime(11_000);
    expect(gpu.disposed).toBe(1);
    vi.useRealTimers();
    act(() => intersect!(true));
    await waitFor(() => expect(gpu.draws).toBeGreaterThan(n));
    expect(gpu.made).toBe(2);
  });

  it("falls back when the context is lost for good, and tries again on the next object", async () => {
    const r = render(<PartStage path={PATH} sha={SHA} name="Upright.SLDPRT" />);
    await turn();
    await waitFor(() => expect(showing()).toBe("model"));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const e = new Event("webglcontextlost", { cancelable: true });
    act(() => void view().querySelector("canvas")!.dispatchEvent(e));
    expect(e.defaultPrevented).toBe(true);
    act(() => void vi.advanceTimersByTime(4100));
    vi.useRealTimers();
    await waitFor(() => expect(showing()).toBe("poster"));
    expect(view().querySelector("canvas")).toBeNull();
    const B = "c".repeat(64);
    mesh = () => reply(B);
    r.rerender(<PartStage path={`${ROOT}/SDM27/Hub.SLDPRT`} sha={B} name="Hub.SLDPRT" />);
    await waitFor(() => expect(showing()).toBe("model"));
  });

  it("leaves heavy models to the poster where the processor draws", async () => {
    gpu.software = true;
    mesh = () => reply(SHA, { triangles: 700_000 });
    render(<PartStage path={PATH} sha={SHA} name="Upright.SLDPRT" />);
    await turn();
    await waitFor(() => expect(gpu.lost).toBe(1));
    expect(showing()).toBe("poster");
  });

  it("disposes everything on unmount", async () => {
    const r = render(<PartStage path={PATH} sha={SHA} name="Upright.SLDPRT" />);
    await turn();
    await waitFor(() => expect(showing()).toBe("model"));
    r.unmount();
    expect([gpu.made, gpu.disposed, gpu.lost]).toEqual([1, 1, 1]);
  });

  it("asks for the finer mesh once zoomed in, and keeps the view", async () => {
    mesh = () => reply(SHA, { hasFine: true, exact: false });
    render(<PartStage path={PATH} sha={SHA} name="Upright.SLDPRT" />);
    await turn();
    await waitFor(() => expect(showing()).toBe("model"));
    expect(invoke.mock.calls.filter((c) => c[1]?.detail === "fine")).toHaveLength(0);
    act(() => {
      for (let i = 0; i < 12; i++) view().dispatchEvent(new WheelEvent("wheel", { deltaY: -120, bubbles: true, cancelable: true }));
    });
    await waitFor(() => expect(invoke.mock.calls.filter((c) => c[1]?.detail === "fine")).toHaveLength(1));
    const zoomed = gpu.cams[gpu.cams.length - 1]!.scale;
    await waitFor(() => expect(gpu.models).toHaveLength(2));
    await waitFor(() => expect(gpu.cams[gpu.cams.length - 1]!.scale).toBeCloseTo(zoomed));
  });

  it("never starts a read nobody waits for any more", async () => {
    const r = render(<PartStage path={`${ROOT}/0.SLDASM`} sha={"0".repeat(63) + "1"} name="0.SLDASM" />);
    for (let i = 1; i < 30; i++) r.rerender(<PartStage path={`${ROOT}/${i}.SLDASM`} sha={String(i).padStart(64, "0")} name={`${i}.SLDASM`} />);
    await waitFor(() => expect(invoke.mock.calls.some((c) => c[0] === "part_mesh")).toBe(true));
    await new Promise((res) => setTimeout(res, 200));
    expect(invoke.mock.calls.filter((c) => c[0] === "part_mesh")).toHaveLength(1);
  });

  describe("turning by itself", () => {
    const ASM = `${ROOT}/SDM27/Car.SLDASM`;
    let later = 0;
    const hero = (live = true) => <PartStage path={ASM} sha={SHA} name="Car.SLDASM" spin live={live} turnButton />;
    const turning = async () => {
      const n = gpu.draws;
      await new Promise((r) => setTimeout(r, 250));
      return gpu.draws - n > 2;
    };
    beforeEach(() => {
      const started = Date.now();
      vi.spyOn(performance, "now").mockImplementation(() => 60_000 + later + Date.now() - started);
      later = 0;
    });
    afterEach(() => vi.restoreAllMocks());

    it("does not wait for the page to have the keyboard, and rests while hidden", async () => {
      vi.spyOn(document, "hasFocus").mockReturnValue(false);
      render(hero());
      await waitFor(() => expect(showing()).toBe("model"));
      expect(await turning()).toBe(true);
      const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
      document.dispatchEvent(new Event("visibilitychange"));
      expect(await turning()).toBe(false);
      hidden.mockRestore();
      document.dispatchEvent(new Event("visibilitychange"));
      expect(await turning()).toBe(true);
    });

    it("rests when nobody touches the window for long, until somebody does", async () => {
      render(hero());
      await waitFor(() => expect(showing()).toBe("model"));
      expect(await turning()).toBe(true);
      later = SPIN_IDLE_MS;
      expect(await turning()).toBe(false);
      fireEvent.pointerMove(window);
      expect(await turning()).toBe(true);
    });

    it("tries a lost one again when it is looked at again, not for ever", async () => {
      const r = render(hero());
      for (let i = 0; i < 4; i++) {
        await waitFor(() => expect(showing()).toBe("model"));
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        act(() => void view().querySelector("canvas")!.dispatchEvent(new Event("webglcontextlost", { cancelable: true })));
        act(() => void vi.advanceTimersByTime(4100));
        vi.useRealTimers();
        await waitFor(() => expect(showing()).toBe("poster"));
        r.rerender(hero(false));
        r.rerender(hero(true));
      }
      await new Promise((res) => setTimeout(res, 120));
      expect([showing(), gpu.made]).toEqual(["poster", 4]);
    });

    it("asks for the fine mesh again after it went off the screen", async () => {
      mesh = () => reply(SHA, { hasFine: true, exact: false });
      const r = render(hero());
      const zoom = () => act(() => {
        view().focus();
        for (let i = 0; i < 12; i++) view().dispatchEvent(new WheelEvent("wheel", { deltaY: -120, bubbles: true, cancelable: true }));
      });
      await waitFor(() => expect(showing()).toBe("model"));
      zoom();
      await waitFor(() => expect(gpu.models).toHaveLength(2));
      r.rerender(hero(false));
      await waitFor(() => expect(showing()).toBe("poster"));
      r.rerender(hero(true));
      await waitFor(() => expect(showing()).toBe("model"));
      expect(gpu.models).toHaveLength(3);
      zoom();
      await waitFor(() => expect(gpu.models).toHaveLength(4));
    });
  });
});
