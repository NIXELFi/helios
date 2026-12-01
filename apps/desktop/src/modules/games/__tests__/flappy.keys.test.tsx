import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const step = vi.hoisted(() => vi.fn());
vi.mock("../lib/useGameLoop", () => ({ useGameLoop: (cb: (dt: number) => void) => void ((globalThis as { __frame?: unknown }).__frame = cb) }));
vi.mock("../games/flappy/logic", async (real) => ({ ...(await real<object>()), step }));
import { FlappyGame } from "../games/flappy";

const frame = () => act(() => (globalThis as unknown as { __frame: (dt: number) => void }).__frame(0.016));
const flaps = () => step.mock.calls.filter((c) => c[2]).length;
beforeEach(() => {
  step.mockReset();
  step.mockImplementation((s: unknown) => s);
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
});
afterEach(cleanup);

const board = (dead = false) => {
  if (dead) step.mockImplementation((s: object) => ({ ...s, dead: true }));
  return render(
    <div className="nx-gm-root">
      <button type="button">Standings</button>
      <div className="nx-gm-veil"><button type="button">Play again</button></div>
      <div className="games-screen"><FlappyGame onGameOver={() => {}} paused={false} /></div>
    </div>,
  );
};

it("Space flaps after a press of the mouse left the focus on a button outside", () => {
  const { getByText } = board();
  const b = getByText("Standings");
  b.matches = ((q: string) => q !== ":focus-visible") as never;
  fireEvent.keyDown(b, { key: " ", code: "Space" });
  frame();
  expect(flaps()).toBe(1);
});
it("but not when somebody went to that button by keyboard", () => {
  const { getByText } = board();
  const b = getByText("Standings");
  b.matches = (() => true) as never;
  fireEvent.keyDown(b, { key: " ", code: "Space" });
  frame();
  expect(flaps()).toBe(0);
});
it("nothing else on the window takes it first", () => {
  const thief = (e: Event) => e.preventDefault();
  document.body.addEventListener("keydown", thief);
  board();
  fireEvent.keyDown(document.body, { key: " ", code: "Space" });
  frame();
  expect(flaps()).toBe(1);
  document.body.removeEventListener("keydown", thief);
});
it("a dialog in a hidden module holds no keys", () => {
  const d = document.createElement("div");
  d.setAttribute("role", "dialog");
  d.setAttribute("aria-modal", "true");
  d.checkVisibility = () => false;
  document.body.append(d);
  board();
  fireEvent.keyDown(document.body, { key: " ", code: "Space" });
  frame();
  expect(flaps()).toBe(1);
  d.checkVisibility = () => true;
  fireEvent.keyDown(document.body, { key: " ", code: "Space" });
  frame();
  expect(flaps()).toBe(1);
  d.remove();
});
it("over: Space is left for Play again", () => {
  const { getByText } = board(true);
  frame();
  const b = getByText("Play again");
  b.matches = ((q: string) => q !== ":focus-visible") as never;
  expect(fireEvent.keyDown(b, { key: " ", code: "Space" })).toBe(true);
});
