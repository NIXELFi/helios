import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { InPlace } from "../parts/fields";

beforeEach(() => localStorage.clear());
const field = (p: Partial<Parameters<typeof InPlace>[0]> = {}) => <InPlace draftKey="pm:title:a" saved="Upright" label="Title" placeholder="Title" why={null} big required onCommit={() => {}} {...p} />;
const box = () => screen.getByLabelText("Title") as HTMLTextAreaElement;

test("Esc drops the words and writes nothing", () => {
  const onCommit = vi.fn();
  render(field({ onCommit }));
  box().focus();
  fireEvent.change(box(), { target: { value: "Upright 2" } });
  fireEvent.keyDown(box(), { key: "Escape" });
  fireEvent.blur(box());
  expect(onCommit).not.toHaveBeenCalled();
  expect(box().value).toBe("Upright");
});
test("leaving saves once, and unchanged words are never written", () => {
  const onCommit = vi.fn((_t: string, done: (ok: boolean) => void) => done(true));
  render(field({ onCommit }));
  fireEvent.blur(box());
  expect(onCommit).not.toHaveBeenCalled();
  fireEvent.change(box(), { target: { value: "Upright LF" } });
  fireEvent.blur(box());
  expect(onCommit).toHaveBeenCalledTimes(1);
  expect(onCommit.mock.calls[0]![0]).toBe("Upright LF");
});
test("another person's change does not wipe what is being typed, and theirs is one press away (B4)", () => {
  const { rerender } = render(field());
  fireEvent.change(box(), { target: { value: "Mine" } });
  rerender(field({ saved: "Theirs" }));
  expect(box().value).toBe("Mine");
  fireEvent.click(screen.getByText("Show theirs"));
  expect(box().value).toBe("Theirs");
});
test("words belong to their task (B5) and survive leaving it (B6)", () => {
  const a = render(field());
  fireEvent.change(box(), { target: { value: "Half typed" } });
  a.unmount();
  const b = render(field({ draftKey: "pm:title:b", saved: "Hub" }));
  expect(box().value).toBe("Hub");
  b.unmount();
  act(() => void render(field()));
  expect(box().value).toBe("Half typed");
});
test("without the right to change it, it is text", () => {
  render(field({ why: "You are a viewer here." }));
  expect(screen.queryByLabelText("Title")).toBeNull();
  expect(screen.getByText("Upright")).toBeTruthy();
});
test("leaving the field does not write over what somebody else saved meanwhile; only Use mine does", () => {
  const onCommit = vi.fn((_t: string, done: (ok: boolean) => void) => done(true));
  const { rerender } = render(field({ onCommit }));
  fireEvent.change(box(), { target: { value: "Mine" } });
  rerender(field({ onCommit, saved: "Theirs" }));
  fireEvent.blur(box());
  expect(onCommit).not.toHaveBeenCalled();
  expect(box().value).toBe("Mine");
  fireEvent.click(screen.getByText("Use mine"));
  expect(onCommit.mock.calls.map((c) => c[0])).toEqual(["Mine"]);
});
test("pressing Show theirs does not take the focus out of the field first", () => {
  const { rerender } = render(field());
  fireEvent.change(box(), { target: { value: "Mine" } });
  rerender(field({ saved: "Theirs" }));
  expect(fireEvent.mouseDown(screen.getByText("Show theirs"))).toBe(false);
});
test("words on their way are kept until the answer, and stay when it is no", () => {
  let answer!: (ok: boolean) => void;
  const onCommit = vi.fn((_t: string, done: (ok: boolean) => void) => { answer = done; });
  const { rerender } = render(field({ draftKey: "pm:title:sent", onCommit }));
  fireEvent.change(box(), { target: { value: "Mine " } });
  fireEvent.blur(box());
  // The store shows it as saved, and leaving the field again changes nothing.
  rerender(field({ draftKey: "pm:title:sent", onCommit, saved: "Mine" }));
  expect(screen.queryByText(/Changed by someone else/)).toBeNull();
  fireEvent.blur(box());
  expect(onCommit).toHaveBeenCalledTimes(1);
  rerender(field({ draftKey: "pm:title:sent", onCommit }));
  act(() => answer(false));
  expect(box().value).toBe("Mine");
  expect(screen.getByText(/Not saved yet/)).toBeTruthy();
  fireEvent.blur(box());
  expect(onCommit).toHaveBeenCalledTimes(2);
  act(() => answer(true));
  expect(box().value).toBe("Upright");
});
test("words typed on after a save are not wiped by its answer", () => {
  let answer!: (ok: boolean) => void;
  const onCommit = vi.fn((_t: string, done: (ok: boolean) => void) => { answer = done; });
  const { rerender } = render(field({ draftKey: "pm:title:more", onCommit }));
  fireEvent.change(box(), { target: { value: "Mine" } });
  fireEvent.blur(box());
  rerender(field({ draftKey: "pm:title:more", onCommit, saved: "Mine" }));
  fireEvent.change(box(), { target: { value: "Mine two" } });
  act(() => answer(true));
  rerender(field({ draftKey: "pm:title:more", onCommit, saved: "Mine" }));
  expect(box().value).toBe("Mine two");
  expect(screen.queryByText(/Changed by someone else/)).toBeNull();
});
test("words kept over a relaunch are still compared with what they came from", () => {
  const onCommit = vi.fn();
  const first = render(field({ draftKey: "pm:title:kept", onCommit }));
  fireEvent.change(box(), { target: { value: "Mine" } });
  first.unmount();
  render(field({ draftKey: "pm:title:kept", onCommit, saved: "Theirs" }));
  expect(screen.getByText(/Changed by someone else/)).toBeTruthy();
});
