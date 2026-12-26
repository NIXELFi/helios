import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, configure, render, waitFor } from "@testing-library/react";

// A .helios file opened from the desktop, driven through the whole frame.
const h = vi.hoisted(() => ({ queue: [] as string[], nudge: null as null | (() => void), taken: [] as string[][] }));
vi.mock("@tauri-apps/api/event", async (orig) => ({
  ...(await orig<object>()),
  listen: (name: string, f: (e: { payload: null }) => void) => { if (name === "helios://open-files") h.nudge = () => f({ payload: null }); return Promise.resolve(() => {}); },
}));
vi.mock("../shell/status", async (orig) => ({ ...(await orig<object>()), pushOpenFiles: (p: string[]) => { h.taken.push(p); } }));
vi.mock("../../modules/vault/data/useBridgeSync", () => ({ useBridgeSync: () => {} }));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: () => Promise.resolve("6.7.2") }));
vi.mock("../../lib/use-updater", () => ({
  useUpdater: () => ({ state: { kind: "up_to_date", current: "6.7.2" }, recheck: () => {}, backgroundCheck: () => {}, installAndRelaunch: () => Promise.resolve() }),
}));
vi.mock("@helios/auth", async () => ({
  ...(await vi.importActual<object>("@helios/auth")),
  createSupabaseClient: () => ({
    auth: { getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: null }) }) }) }),
  }) as never,
}));

import App from "../../Shell";
import { DEFAULT_PREFS, usePrefs } from "../../lib/prefs";

const tauri = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string) => Promise<unknown> } }).__TAURI_INTERNALS__;
const was = tauri.invoke;
vi.setConfig({ testTimeout: 30_000 });
configure({ asyncUtilTimeout: 10_000 });

beforeEach(() => {
  tauri.invoke = (cmd) => Promise.resolve(cmd === "get_pending_open_files" ? h.queue.splice(0) : cmd === "sim_list_runs" ? [] : null);
  localStorage.setItem("helios:supabase-connection", JSON.stringify({ url: "https://example.supabase.co", anonKey: "k" }));
  usePrefs.setState({ prefs: { ...DEFAULT_PREFS, ui: "next" } });
});
afterEach(() => { cleanup(); tauri.invoke = was; localStorage.clear(); delete document.documentElement.dataset.ui; });

it("opens the file Helios was started with, and one that comes later, once each", async () => {
  h.queue = ["/first.helios"];
  render(<App />);
  await waitFor(() => expect(h.taken).toEqual([["/first.helios"]]));
  h.queue.push("/second.helios");
  h.nudge!();
  await waitFor(() => expect(h.taken).toEqual([["/first.helios"], ["/second.helios"]]));
});
