import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";

vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), save: vi.fn(), ask: vi.fn(), message: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => []) }));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }) }));

import App from "../src/App";
import { logs } from "../src/lib/logs/logs-store";

beforeEach(() => localStorage.clear());
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("the classic Logs module", () => {
  it("has the store behave as in v6.7.2 before anything is read, and only while it is on screen", async () => {
    const order: string[] = [];
    const set = vi.spyOn(logs, "setClassic").mockImplementation((on) => { order.push(`classic ${on}`); });
    vi.spyOn(logs, "boot").mockImplementation(async () => { order.push("boot"); });
    const r = render(<App appVersion="6.7.2" playing={false} onPlayingChange={() => {}} keyboardShortcutsEnabled />);
    await act(async () => {});
    expect(order).toEqual(["classic true", "boot"]);
    r.unmount();
    expect(set).toHaveBeenLastCalledWith(false);
  });

  it("starts with the words of v6.7.2", async () => {
    vi.spyOn(logs, "boot").mockImplementation(async () => {});
    render(<App appVersion="6.7.2" playing={false} onPlayingChange={() => {}} keyboardShortcutsEnabled />);
    await act(async () => {});
    expect(screen.getByText("Starting\u2026")).toBeTruthy();
  });
});
