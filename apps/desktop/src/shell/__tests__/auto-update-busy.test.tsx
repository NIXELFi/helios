import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

const install = vi.fn(() => Promise.resolve());
vi.mock("../../App", () => ({ default: () => <div data-testid="logs-app" /> }));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: () => Promise.resolve("6.7.2") }));
vi.mock("../../lib/use-updater", () => {
  const state = { kind: "available", update: { version: "6.8.0", currentVersion: "6.7.2", notes: null, date: null, _handle: {} } };
  return { useUpdater: () => ({ state, recheck: () => {}, backgroundCheck: () => {}, installAndRelaunch: install }) };
});

import App from "../../Shell";
import { DEFAULT_PREFS, usePrefs } from "../../lib/prefs";
import { __resetBusy, registerBusy } from "../busy";

beforeEach(() => {
  localStorage.clear();
  // Classic shell under test; the new look is the default now.
  usePrefs.setState({ prefs: { ...DEFAULT_PREFS, ui: "classic", autoUpdate: true } });
  install.mockClear();
});
afterEach(() => {
  cleanup();
  __resetBusy();
});

describe("auto update", () => {
  it("does not count down while something holds, and starts when it lets go", async () => {
    const release = registerBusy("report", "A report is being written");
    render(<App />);
    await waitFor(() => screen.getByTestId("logs-app"));
    expect(screen.queryByText(/installing automatically in/i)).toBeNull();
    act(() => release());
    await waitFor(() => expect(screen.getByText(/installing automatically in/i)).toBeInTheDocument());
    expect(install).not.toHaveBeenCalled();
  });
});
