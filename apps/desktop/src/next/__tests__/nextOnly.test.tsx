import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";

// Paddock and Setup have no page in the classic look: it must never sit on one.
vi.mock("../../App", () => ({ default: () => <div>Logs app</div> }));
vi.mock("../../modules/pm", () => ({ PmModule: () => <div>PM app</div> }));
vi.mock("../paddock/module", () => ({ module: { id: "paddock", component: () => <div>Paddock app</div> } }));
vi.mock("../setup/module", () => ({ module: { id: "setup", component: () => <div>Setup app</div> } }));
vi.mock("../logs/module", () => ({ module: {} }));
vi.mock("../projects/module", () => ({ module: {} }));
vi.mock("../../modules/vault/data/useBridgeSync", () => ({ useBridgeSync: () => {} }));
vi.mock("../../shell/useOrgAccess", () => ({ useOrgAccess: () => ({ member: true, canManageOrg: false, recheck: () => {} }) }));
vi.mock("../../shell/useHeliosPresence", () => ({ useHeliosPresence: () => ({ subscribe: () => () => {}, get: () => [] }) }));
vi.mock("../../modules/purchasing/lib/usePurchasingAlerts", () => ({ usePurchasingAlerts: () => 0 }));
vi.mock("../../modules/sim/lib/useSimReleaseSignal", () => ({ useSimReleaseSignal: () => {} }));
vi.mock("../../shell/useHeliosReleaseSignal", () => ({ useHeliosReleaseSignal: () => {} }));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: () => Promise.resolve("6.12.2") }));
vi.mock("../../lib/use-updater", () => ({
  useUpdater: () => ({ state: { kind: "up_to_date", current: "6.12.2" }, recheck: () => {}, backgroundCheck: () => {}, installAndRelaunch: () => Promise.resolve() }),
}));
vi.setConfig({ testTimeout: 20_000 });
let session: unknown = null;
vi.mock("@helios/auth", async () => {
  const actual = await vi.importActual<typeof import("@helios/auth")>("@helios/auth");
  // Anything asked of the server comes back empty.
  const nothing: unknown = new Proxy(() => {}, { get: (_t, k) => (k === "then" ? (f: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(f) : nothing), apply: () => nothing });
  const auth = { getSession: () => Promise.resolve({ data: { session }, error: null }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }) };
  return { ...actual, createSupabaseClient: () => new Proxy({}, { get: (_t, k) => (k === "auth" ? auth : k === "then" ? undefined : nothing) }) as never };
});

import App from "../../Shell";
import { DEFAULT_PREFS, usePrefs, type Prefs } from "../../lib/prefs";

const start = (p: Partial<Prefs>, signedIn: boolean) => {
  session = signedIn ? { user: { id: "me", email: "me@example.com", user_metadata: {}, app_metadata: {} } } : null;
  usePrefs.setState({ prefs: { ...DEFAULT_PREFS, ...p } });
  render(<App />);
};
const onScreen = (text: string) => waitFor(() => { const e = screen.getByText(text); expect(e.closest(".hidden, [hidden]")).toBeNull(); }, { timeout: 5000 });

beforeEach(() => { localStorage.setItem("helios:supabase-connection", JSON.stringify({ url: "https://example.supabase.co", anonKey: "k" })); });
afterEach(() => { cleanup(); localStorage.clear(); delete document.documentElement.dataset.ui; });

test.each(["paddock", "setup"])("classic does not open on %s when it was the last used", async (id) => {
  start({ ui: "classic", landing: "last", lastModule: id }, true);
  await onScreen("PM app");
  expect(usePrefs.getState().prefs.lastModule).toBe("pm");
});
test("the new look does open on it, and changing to classic there goes to PM", async () => {
  start({ ui: "next", landing: "last", lastModule: "paddock" }, true);
  await onScreen("Paddock app");
  act(() => usePrefs.getState().update({ ui: "classic" }));
  await onScreen("PM app");
});
test("signed out, changing to classic in Setup goes to Logs", async () => {
  start({ ui: "next" }, false);
  await onScreen("Logs app");
  act(() => document.querySelector<HTMLElement>('[data-module="setup"]')!.click());
  await onScreen("Setup app");
  act(() => usePrefs.getState().update({ ui: "classic" }));
  await onScreen("Logs app");
});
