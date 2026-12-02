import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";

const h = vi.hoisted(() => ({
  focused: (): Promise<boolean> => Promise.resolve(true),
  full: false,
  onFocus: null as null | ((e: { payload: boolean }) => void),
  onResized: null as null | (() => void),
  setFocus: vi.fn(async () => {}),
  isFocused: vi.fn(),
  listenFails: false,
}));
vi.mock("../../lib/platform", () => ({ IS_MAC: true, IS_WINDOWS: false }));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ setFocus: h.setFocus }) }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    isFocused: () => {
      h.isFocused();
      return h.focused();
    },
    isFullscreen: async () => h.full,
    onFocusChanged: async (f: NonNullable<typeof h.onFocus>) => {
      if (h.listenFails) throw new Error("no");
      h.onFocus = f;
      return () => {};
    },
    onResized: async (f: () => void) => {
      h.onResized = f;
      return () => {};
    },
  }),
}));

import { __resetWindowFocus, useRefocusAfterFullScreen, windowFocused } from "../windowFocus";

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  vi.spyOn(document, "hasFocus").mockReturnValue(false);
  __resetWindowFocus();
  Object.assign(h, { focused: () => Promise.resolve(true), full: false, onFocus: null, onResized: null, listenFails: false });
  h.setFocus.mockClear();
  h.isFocused.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("windowFocused", () => {
  it("not known counts as in front, and then what the window says", async () => {
    expect(windowFocused()).toBe(true);
    await flush();
    expect(windowFocused()).toBe(true);
    h.onFocus!({ payload: false });
    expect(windowFocused()).toBe(false);
    h.onFocus!({ payload: true });
    expect(windowFocused()).toBe(true);
  });

  it("asks again when it was not in front, so a missed event does not last", async () => {
    h.focused = () => Promise.resolve(false);
    windowFocused();
    await flush();
    expect(windowFocused()).toBe(false);
    expect(h.isFocused).toHaveBeenCalledTimes(1);
    h.focused = () => Promise.resolve(true);
    vi.advanceTimersByTime(2100);
    windowFocused();
    await flush();
    expect(windowFocused()).toBe(true);
  });

  it("asks again when it was in front too, so a blur that was never sent does not last", async () => {
    windowFocused();
    await flush();
    expect(windowFocused()).toBe(true);
    expect(h.isFocused).toHaveBeenCalledTimes(1);
    // Behind another window now, and no event said so.
    h.focused = () => Promise.resolve(false);
    windowFocused();
    await flush();
    expect(h.isFocused).toHaveBeenCalledTimes(1); // not on every frame
    vi.advanceTimersByTime(2100);
    windowFocused();
    await flush();
    expect(windowFocused()).toBe(false);
  });

  it("any error counts as in front", async () => {
    h.listenFails = true;
    windowFocused();
    await flush();
    expect(windowFocused()).toBe(true);
    __resetWindowFocus();
    h.listenFails = false;
    h.focused = () => Promise.reject(new Error("no"));
    windowFocused();
    await flush();
    expect(windowFocused()).toBe(true);
  });
});

describe("useRefocusAfterFullScreen", () => {
  it("gives the web view the keyboard once full screen is left, and only then", async () => {
    renderHook(() => useRefocusAfterFullScreen());
    await flush();
    const settle = async () => {
      vi.advanceTimersByTime(600);
      await flush();
    };
    h.onResized!();
    await settle();
    h.full = true;
    h.onResized!();
    await settle();
    expect(h.setFocus).not.toHaveBeenCalled();
    h.full = false;
    h.onResized!();
    await flush();
    expect(h.setFocus).not.toHaveBeenCalled(); // after tao's own queued call
    await settle();
    expect(h.setFocus).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event("blur"));
    await settle();
    expect(h.setFocus).toHaveBeenCalledTimes(1);
  });
});
