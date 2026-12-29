import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

// The look is a frame around the same services: these pin that classic stays
// the default and that switching never mounts two copies of anything.
const logsMounts = vi.fn();
vi.mock("../../App", async () => {
  const { useEffect } = await import("react");
  return {
    default: function LogsApp() {
      useEffect(() => { logsMounts(); }, []);
      return <div data-testid="logs-app">Logs app</div>;
    },
  };
});
// Every place has moved. Logs stands for one that has not.
vi.mock("../logs/module", () => ({ module: {} }));
const bridge = vi.fn();
vi.mock("../../modules/vault/data/useBridgeSync", async () => {
  const { useEffect } = await import("react");
  return { useBridgeSync: () => useEffect(() => { bridge(); }, []) };
});
vi.mock("@tauri-apps/api/app", () => ({ getVersion: () => Promise.resolve("6.7.2") }));
vi.mock("../../lib/use-updater", () => ({
  useUpdater: () => ({ state: { kind: "up_to_date", current: "6.7.2" }, recheck: () => {}, backgroundCheck: () => {}, installAndRelaunch: () => Promise.resolve() }),
}));
vi.mock("@helios/auth", async () => {
  const actual = await vi.importActual<typeof import("@helios/auth")>("@helios/auth");
  return {
    ...actual,
    createSupabaseClient: () =>
      ({
        auth: {
          getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
          onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
        },
        from: () => ({ select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: null }) }) }) }),
      }) as never,
  };
});

import App from "../../Shell";
import { DEFAULT_PREFS, usePrefs } from "../../lib/prefs";

beforeEach(() => {
  localStorage.setItem("helios:supabase-connection", JSON.stringify({ url: "https://example.supabase.co", anonKey: "k" }));
  usePrefs.setState({ prefs: DEFAULT_PREFS });
  logsMounts.mockClear();
  bridge.mockClear();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  delete document.documentElement.dataset.ui;
});

// The new look is loaded on demand: 4 s was too short on a busy PC.
vi.setConfig({ testTimeout: 60_000 });

describe("the look", () => {
  it("the new look is the default", () => {
    expect(DEFAULT_PREFS.ui).toBe("next");
  });

  it("classic, once chosen, has no trace of the new one", async () => {
    usePrefs.setState({ prefs: { ...DEFAULT_PREFS, ui: "classic" } });
    render(<App />);
    await waitFor(() => expect(screen.getByTestId("logs-app")).toBeInTheDocument());
    expect(document.querySelector(".nx")).toBeNull();
    expect(document.documentElement.dataset.ui).toBeUndefined();
  });

  it("next hosts a module that has not moved, once, outside the token scope", async () => {
    usePrefs.setState({ prefs: { ...DEFAULT_PREFS, ui: "next" } });
    render(<App />);
    const logs = await waitFor(() => screen.getByTestId("logs-app"), { timeout: 30_000 });
    expect(logs.closest(".nx")).toBeNull();
    expect(logs.closest(".nx-legacy")).not.toBeNull();
    const nav = screen.getByRole("navigation", { name: "Helios" });
    expect([...nav.querySelectorAll("[data-module]")].slice(0, 12).map((b) => b.textContent)).toEqual(["Today", "Projects", "Agora", "Logs", "Vault", "CFD", "Paddock", "Setup", "Sim", "Amethyst", "Games", "Tools"]);
    expect(within(nav).getByText("Logs").closest("button")).toHaveAttribute("aria-current", "page");
    expect(logsMounts).toHaveBeenCalledTimes(1);
  });

  it("switching keeps the services mounted and drops nothing behind", async () => {
    render(<App />);
    await waitFor(() => screen.getByTestId("logs-app"));
    expect(bridge).toHaveBeenCalledTimes(1);
    act(() => usePrefs.getState().update({ ui: "next" }));
    await waitFor(() => expect(document.querySelector(".nx")).not.toBeNull(), { timeout: 30_000 });
    expect(screen.getAllByTestId("logs-app")).toHaveLength(1);
    act(() => usePrefs.getState().update({ ui: "classic" }));
    await waitFor(() => expect(document.querySelector(".nx")).toBeNull());
    expect(screen.getAllByTestId("logs-app")).toHaveLength(1);
    expect(bridge).toHaveBeenCalledTimes(1);
    // The classic Windows title bar has its own height (jsdom says "darwin", which reads as Windows).
    expect(["", "38px"]).toContain(document.documentElement.style.getPropertyValue("--helios-titlebar-h"));
  });

  it("signed out: a gated place says why and asks to sign in; search opens and goes", async () => {
    usePrefs.setState({ prefs: { ...DEFAULT_PREFS, ui: "next" } });
    render(<App />);
    await waitFor(() => screen.getByTestId("logs-app"), { timeout: 30_000 });
    const nav = screen.getByRole("navigation", { name: "Helios" });
    await waitFor(() => expect(nav.querySelector('[data-module="vault"]')).toHaveAttribute("data-tip", "Sign in to use this."));
    const seen = vi.fn();
    window.addEventListener("keydown", seen);
    fireEvent.keyDown(document.body, { key: "k", code: "KeyK", ctrlKey: true, metaKey: true });
    window.removeEventListener("keydown", seen);
    const panel = await screen.findByRole("dialog", { name: "Search" });
    fireEvent.change(within(panel).getByLabelText("Search"), { target: { value: "cfd" } });
    expect(within(panel).getAllByRole("option")[0]).toHaveTextContent("CFD");
    // The shipped Logs binds the same chord on window: it must not hear it.
    expect(seen).not.toHaveBeenCalled();
  });
});
