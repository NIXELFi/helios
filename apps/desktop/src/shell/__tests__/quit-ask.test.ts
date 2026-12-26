import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: h.invoke }));

import { answerQuit, quitWords } from "../quit-ask";

beforeEach(() => h.invoke.mockReset().mockResolvedValue(undefined));

describe("quitting asks about unsaved work", () => {
  it("nothing unsaved: says so and Helios quits without a question", async () => {
    const askPerson = vi.fn();
    await answerQuit(4, [], askPerson);
    expect(h.invoke.mock.calls).toEqual([["quit_answer", { seq: 4, ask: false }]]);
    expect(askPerson).not.toHaveBeenCalled();
  });
  it("something unsaved: the window comes up, the list is shown, Quit anyway quits", async () => {
    const askPerson = vi.fn(async (_words: string) => true);
    await answerQuit(5, ["A math channel is not saved", "Agora is saving"], askPerson);
    expect(askPerson.mock.calls[0]![0]).toContain("• A math channel is not saved\n• Agora is saving");
    expect(h.invoke.mock.calls).toEqual([["quit_answer", { seq: 5, ask: true }], ["quit_settle", { seq: 5, go: true }]]);
  });
  it("Cancel stays; a dialog that cannot be shown quits, so Quit always works", async () => {
    await answerQuit(6, ["x"], async () => false);
    expect(h.invoke).toHaveBeenLastCalledWith("quit_settle", { seq: 6, go: false });
    await answerQuit(7, ["x"], async () => { throw new Error("no dialog"); });
    expect(h.invoke).toHaveBeenLastCalledWith("quit_settle", { seq: 7, go: true });
  });
  it("names one thing as it", () => {
    expect(quitWords(["Agora is saving"])).toMatch(/^This is not saved or not finished:[\s\S]*lose it\?$/);
  });
});
