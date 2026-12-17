import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

// What could not be found or reached in the new look, driven through the whole frame: a popover that reads a
// module's context only breaks when it is drawn where the window draws it.
vi.mock("../../modules/vault/data/useBridgeSync", () => ({ useBridgeSync: () => {} }));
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

/* The computer: no simulator, no runs, and a design file that cannot be read. */
const tauri = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string) => Promise<unknown> } }).__TAURI_INTERNALS__;
const was = tauri.invoke;
vi.setConfig({ testTimeout: 30_000 });
// The whole frame is read in here: on a busy machine that alone takes longer than a second.
configure({ asyncUtilTimeout: 5000 });

let small = false;
beforeEach(() => {
  tauri.invoke = (cmd) => (cmd === "sim_list_runs" ? Promise.resolve([]) : /^(sim|cfd)/.test(cmd) ? Promise.reject(new Error("not here")) : Promise.resolve(null));
  small = false;
  // A tall window, wide or under 1100 by `small`.
  window.matchMedia = ((q: string) => ({ matches: /max-(width: 1099|height: 799)/.test(q) ? small : /min-width/.test(q) ? !small : false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as never;
  localStorage.setItem("helios:supabase-connection", JSON.stringify({ url: "https://example.supabase.co", anonKey: "k" }));
  localStorage.setItem("helios.next.sidebar", JSON.stringify("on"));
  usePrefs.setState({ prefs: { ...DEFAULT_PREFS, ui: "next" } });
});
afterEach(() => {
  cleanup();
  tauri.invoke = was;
  localStorage.clear();
  delete document.documentElement.dataset.ui;
});

const nav = () => screen.findByRole("navigation", { name: "Helios" }, { timeout: 5000 });
// Market is behind Tools, which is closed until somebody opens it.
const go = async (id: string) => fireEvent.click((await waitFor(async () => {
  const n = await nav();
  const tools = n.querySelector('[data-module="tools"]');
  if (id === "marketplace" && !n.querySelector(`[data-module="${id}"]`) && tools?.getAttribute("aria-expanded") === "false") fireEvent.click(tools);
  const b = n.querySelector(`[data-module="${id}"]`);
  if (!b) throw new Error(id);
  return b;
}, { timeout: 10_000 })) as Element);
const place = async (text: string | RegExp) => fireEvent.click((await within(await nav()).findByText(text, {}, { timeout: 5000 })).closest("button")!);

async function openIntake() {
  localStorage.setItem("helios.next.cfd.designs", JSON.stringify([{ path: "/d/intake.json", at: 1 }]));
  render(<App />);
  await go("cfd");
  // The first visit loads the lazy CFD view. Let React commit it before timing the sidebar lookup.
  await act(async () => { await vi.dynamicImportSettled(); });
  await place(/intake/);
}

it("What to run opens over a design, keeps what it is told, and the window stays", async () => {
  await openIntake();
  fireEvent.click(await screen.findByRole("button", { name: "What to run" }, { timeout: 5000 }));
  const pop = await screen.findByRole("group", { name: "What to run" });
  fireEvent.click(within(pop).getByText("One speed"));
  expect(await within(pop).findByLabelText("Speed")).toBeInTheDocument();
  expect(JSON.parse(localStorage.getItem("helios.next.cfd.run")!)).toEqual({ kind: "one" });
  fireEvent.click(within(pop).getByText("Waves"));
  expect(JSON.parse(localStorage.getItem("helios.next.cfd.run")!)).toEqual({ kind: "one", waves: true });
  expect(await nav()).toBeInTheDocument();
});

it("a design that is open can be left for another file", async () => {
  await openIntake();
  await screen.findByRole("button", { name: "What to run" }, { timeout: 5000 });
  fireEvent.click(screen.getAllByRole("button", { name: "More" }).find((b) => b.closest(".nx-slotcmd, .nx-slot") && b.getAttribute("data-t") !== "account")!);
  expect(await screen.findByRole("menuitem", { name: /Open a design/ })).toBeInTheDocument();
});

it("the classic look is found by name, and opens where the switch is", async () => {
  render(<App />);
  await nav();
  fireEvent.keyDown(document.body, { key: "k", code: "KeyK", ctrlKey: true, metaKey: true });
  const panel = await screen.findByRole("dialog", { name: "Search" });
  fireEvent.change(within(panel).getByLabelText("Search"), { target: { value: "old look" } });
  fireEvent.click((await within(panel).findAllByRole("option", { name: /Switch to the classic look/ }))[0]!);
  expect(await screen.findByRole("switch", { name: "Use the new look" }, { timeout: 5000 })).toBeInTheDocument();
  expect(usePrefs.getState().prefs.ui).toBe("next");
});

it("Tools is closed until somebody opens it, and Admin is a row of its own outside it", async () => {
  render(<App />);
  const row = async () => (await nav()).querySelector('[data-module="tools"]')!;
  expect(await row()).toHaveAttribute("aria-expanded", "false");
  // Market is behind Tools; Admin, for an account that can see it, is not.
  expect((await nav()).querySelector('[data-module="marketplace"]')).toBeNull();
  const admin = (await nav()).querySelector('[data-module="org"]');
  if (admin) expect(admin.classList.contains("nx-in2")).toBe(false);
  fireEvent.click(await row());
  expect((await nav()).querySelector('[data-module="marketplace"]')).not.toBeNull();
  cleanup();
  render(<App />);
  expect(await row()).toHaveAttribute("aria-expanded", "true");
});

it("Sim launch keeps its form with Details hidden, and the course in it when the strip has no room", async () => {
  small = true;
  localStorage.setItem("helios.next.sim.inspector", "false");
  render(<App />);
  await go("sim");
  await place("Launch simulator");
  await waitFor(() => expect(screen.getByRole("heading", { name: "Drive against" })).toBeInTheDocument(), { timeout: 5000 });
  fireEvent.click(screen.getByRole("button", { name: /^Course, / }));
  fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Skidpad" }));
  expect(await screen.findByRole("button", { name: "Course, Skidpad" })).toBeInTheDocument();
});

it("Market: a press on a plugin brings its details back", async () => {
  localStorage.setItem("helios.next.market.details", "false");
  render(<App />);
  await go("marketplace");
  const row = await waitFor(() => { const r = document.querySelector('[data-scene="marketplace"] [data-id]'); if (!r) throw new Error("no row"); return r; }, { timeout: 5000 });
  expect(screen.queryByRole("heading", { name: "What it can do" })).toBeNull();
  fireEvent.click(row);
  expect(await screen.findByRole("heading", { name: "What it can do" })).toBeInTheDocument();
});
