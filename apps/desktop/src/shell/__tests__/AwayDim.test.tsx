import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
import { AwayDim } from "../AwayDim";
import { DEFAULT_PREFS, sanitize, usePrefs } from "../../lib/prefs";

const on = () => document.querySelector("[data-t=away-dim]")?.hasAttribute("data-on") ?? false;
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "performance", "Date"] });
  invoke.mockReset();
  invoke.mockResolvedValue(null);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  usePrefs.setState({ prefs: DEFAULT_PREFS });
});
const set = (dimAfter: number) => usePrefs.setState({ prefs: { ...DEFAULT_PREFS, dimAfter } });

it("is off by default, and an odd stored value is off", async () => {
  expect(DEFAULT_PREFS.dimAfter).toBe(0);
  expect(sanitize({ dimAfter: 3 }).dimAfter).toBe(0);
  expect(sanitize({ dimAfter: "5" }).dimAfter).toBe(0);
  expect(sanitize({ dimAfter: 10 }).dimAfter).toBe(10);
  render(<AwayDim />);
  await pass(3 * 3600_000);
  expect(on()).toBe(false);
  expect(invoke).not.toHaveBeenCalled();
});
it("goes dark after the time, and the key that wakes it does nothing else", async () => {
  set(1);
  render(<AwayDim />);
  await pass(50_000);
  expect(on()).toBe(false);
  await pass(20_000);
  expect(on()).toBe(true);
  const heard = vi.fn();
  document.body.addEventListener("keydown", heard);
  const e = new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true });
  act(() => void document.body.dispatchEvent(e));
  expect(on()).toBe(false);
  expect(heard).not.toHaveBeenCalled();
  expect(e.defaultPrevented).toBe(true);
  document.body.removeEventListener("keydown", heard);
});
it("somebody at work in another program is not away, and their return wakes it", async () => {
  set(1);
  invoke.mockResolvedValue(3);
  render(<AwayDim />);
  await pass(10 * 60_000);
  expect(on()).toBe(false);
  invoke.mockResolvedValue(90);
  await pass(6000);
  expect(on()).toBe(true);
  invoke.mockResolvedValue(0);
  await pass(1500);
  expect(on()).toBe(false);
});
it("a nudge of the desk does not wake it, a move does", async () => {
  set(1);
  render(<AwayDim />);
  await pass(70_000);
  const move = (x: number) => act(() => void window.dispatchEvent(Object.assign(new Event("pointermove"), { clientX: x, clientY: 0 })));
  move(100);
  move(103);
  expect(on()).toBe(true);
  move(120);
  expect(on()).toBe(false);
});
