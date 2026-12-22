import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import type { BudgetRow, Item, Subteam } from "../../../modules/purchasing/lib/api";
import type { Account, Txn } from "../../../modules/purchasing/finance/ledger";

vi.mock("../../shell", () => ({
  ModuleBar: ({ title, sub }: { title: string; sub?: ReactNode }) => <header>{title} {sub}</header>,
  useBusy: () => {}, useFocusOnShow: () => {}, useModuleKeys: () => {},
}));
vi.mock("../../../modules/purchasing/finance/api", async (orig) => ({ ...(await orig<object>()), fetchBudgetDetail: async () => [] }));
vi.mock("../../../modules/purchasing/lib/api", async (orig) => ({ ...(await orig<object>()), fetchSeasons: async () => [] }));
vi.mock("../requests/PartPane", () => ({ PartPane: () => null, BulkPane: () => null }));
vi.mock("../books/TxnPane", async (orig) => ({ ...(await orig<object>()), TxnPane: () => null }));

import { BalancesPage } from "../books/BalancesPage";
import { LedgerPage } from "../books/LedgerPage";
import { BudgetsPage } from "../budgets/BudgetsPage";
import { SheetPage } from "../sheet/SheetPage";
import { putAgora, type AgoraServices } from "../services";
import { NxScope } from "../../kit";
import { readPlace, type Place } from "../place";

const team = (id: string, name: string) => ({ id, name, code: id.toUpperCase(), sort_order: 0 }) as unknown as Subteam;
const TEAMS = [team("fab", "Fabrication"), team("cha", "Chassis"), team("aero", "Aero")];
const item = (id: string, t: string): Item => ({
  id, code: `SDM-${id}`, title: `Part for ${t}`, status: "PLANNED", priority: "Medium", requester_id: null, requester_name: "", justification: "", needed_by: null, vendor: null, product_url: "", part_number: "",
  quantity: 1, unit_price_cents: 100, tax_shipping_cents: null, total_estimate_cents: 100, notes: "", actual_total_cents: null, vendor_order_id: null, item_allocations: [{ project_id: "ic", subteam_id: t, percent: 100 }],
} as unknown as Item);
const txn = (id: number, t: string, account_id = 1) => ({ id, account_id, date: "2026-11-02", post_date: null, amount_cents: -5000, kind: "charge", description: `Line for ${t}`, vendor: null, category: "Parts", reference: null, cleared_date: null, status: "posted", notes: "", needs_review: false, review_note: "", txn_allocations: [{ project_id: "ic", subteam_id: t, amount_cents: 5000 }] }) as unknown as Txn;
const account = (id: number, name: string) => ({ id, name, kind: "checking", last4: null, holder: null, credit_limit_cents: null, paid_from_account_id: null, project_id: null, active: true, notes: "" }) as Account;
const budget = (ids: string[]): BudgetRow => ({ budget_line_id: "b1", project_id: "ic", project_code: "IC27", name: "Shop", subteam_ids: ids, budget_cents: 100000, spent_cents: 0, committed_cents: 0, planned_cents: 0 });
let svc: AgoraServices;
const services = (b: BudgetRow): AgoraServices => {
  const items = TEAMS.map((t) => item(t.id, t.id));
  return {
    client: {}, uid: "u1", me: "Maya", purAt: 1, finAt: 1, off: null, taxPct: null, names: null, caps: { org: new Set(["purchasing.approve"]), bySubteam: new Map() }, rule: { required: 2, selfCounts: false },
    pur: { items, approvals: [], budgets: [b], subteams: TEAMS, projects: [{ id: "ic", name: "IC", car_code: "IC27", status: "active" }], carSubteams: TEAMS.map((t) => ({ project_id: "ic", subteam_id: t.id })), vendors: [], views: [] },
    fin: { txns: [txn(1, "fab"), txn(2, "cha", 2), txn(3, "aero")], accounts: [account(1, "Checking one"), account(2, "Checking two")], balances: [], evidence: [], statements: [], reimbursements: [], categories: [], resolutions: [] },
    byId: new Map(items.map((i) => [i.id, i])), reload: async () => {}, read: async () => ({}), can: { approve: true, order: true, override: false, books: true, editBooks: true, structure: false, ask: TEAMS, mine: [] },
  } as unknown as AgoraServices;
};
const go = vi.fn();
const props = (place: Place) => ({ a: svc, place, go, cold: false, stale: null, shown: true, setShown: () => {} });
/** Presses it, and gives the place it leads to, as it comes back from Back or a restart. */
const press = async (name: string): Promise<Place> => { go.mockClear(); await act(async () => { fireEvent.click(screen.getByRole("button", { name })); }); return readPlace(JSON.parse(JSON.stringify(go.mock.calls.at(-1)![0])), svc); };
const shows = (what: string) => TEAMS.map((t) => t.id).filter((t) => screen.queryAllByText(new RegExp(`${what} for ${t}`)).length > 0);
const open = async (ids: string[]) => { svc = services(budget(ids)); putAgora(svc); await act(async () => { render(<NxScope><BudgetsPage {...props({ at: "budgets" })} /></NxScope>); }); };
const sheet = (p: Place) => { cleanup(); return render(<NxScope><SheetPage {...props(p)} onNew={() => {}} /></NxScope>); };

beforeEach(() => { localStorage.clear(); Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 600 }); });
afterEach(cleanup);

describe("from a budget two subteams share", () => {
  it("its lines are those of both", async () => {
    await open(["fab", "cha"]);
    const to = await press("Its lines");
    cleanup(); render(<NxScope><LedgerPage {...props(to)} /></NxScope>);
    expect(shows("Line")).toEqual(["fab", "cha"]);
    expect(screen.getByRole("button", { name: "2 subteams" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(shows("Line")).toEqual(["fab", "cha", "aero"]);
  });
  it("its parts are those of both, until the filter is cleared", async () => {
    await open(["fab", "cha"]);
    const r = sheet(await press("Its parts"));
    expect(shows("Part")).toEqual(["fab", "cha"]);
    fireEvent.click(screen.getByRole("button", { name: "Fabrication and Chassis" }));
    go.mockClear();
    fireEvent.click(await screen.findByRole("menuitemradio", { name: /Every subteam/ }).catch(() => screen.getByText("Every subteam")));
    r.rerender(<NxScope><SheetPage {...props(go.mock.calls.at(-1)![0] as Place)} onNew={() => {}} /></NxScope>);
    expect(shows("Part")).toEqual(["fab", "cha", "aero"]);
    // the classic look reads the same saved view: it still holds one subteam or none
    expect(JSON.parse(localStorage.getItem("helios:agora:abacus")!).tab).toBeNull();
  });
});

describe("from a budget of one subteam", () => {
  it("both open on that one", async () => {
    await open(["cha"]);
    const lines = await press("Its lines");
    const parts = await press("Its parts");
    cleanup(); render(<NxScope><LedgerPage {...props(lines)} /></NxScope>);
    expect(shows("Line")).toEqual(["cha"]);
    expect(screen.getByRole("button", { name: "Chassis" })).toBeTruthy();
    sheet(parts);
    expect(shows("Part")).toEqual(["cha"]);
    expect(JSON.parse(localStorage.getItem("helios:agora:abacus")!).tab).toBe("cha");
  });
});

describe("from a balance", () => {
  it("its ledger lines are that account's, and it filters again after it was cleared", async () => {
    svc = services(budget(["fab"])); putAgora(svc);
    render(<NxScope><BalancesPage {...props({ at: "balances" })} /></NxScope>);
    go.mockClear();
    fireEvent.contextMenu(screen.getAllByText(/Checking two/)[0]!);
    fireEvent.click(await screen.findByText("Its ledger lines"));
    const to = readPlace(go.mock.calls.at(-1)![0], svc);
    cleanup();
    const r = render(<NxScope><LedgerPage {...props(to)} /></NxScope>);
    expect(shows("Line")).toEqual(["cha"]);
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(shows("Line")).toEqual(["fab", "cha", "aero"]);
    r.rerender(<NxScope><LedgerPage {...props({ at: "ledger", sel: "1" })} /></NxScope>);
    r.rerender(<NxScope><LedgerPage {...props(to)} /></NxScope>);
    expect(shows("Line")).toEqual(["cha"]);
  });
});
