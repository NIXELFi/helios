/** What was typed and not saved stays when another row is picked, and still cannot run over somebody else's change. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import type { Item } from "../../../modules/purchasing/lib/api";
import type { Txn } from "../../../modules/purchasing/finance/ledger";

const h = vi.hoisted(() => ({ updateTxn: vi.fn(), updateItem: vi.fn(), setAllocations: vi.fn(), server: [] as unknown[] }));
vi.mock("../../shell", async () => ({
  ModuleBar: ({ title, sub }: { title: string; sub?: ReactNode }) => <header>{title} {sub}</header>,
  useBusy: (await import("../../../shell/busy")).useBusy, useFocusOnShow: () => {}, useModuleKeys: () => {},
}));
vi.mock("../../../modules/purchasing/finance/api", async (orig) => ({ ...(await orig<object>()), fetchTransactions: async () => h.server, updateTxn: h.updateTxn, setAllocations: h.setAllocations }));
vi.mock("../../../modules/purchasing/lib/api", async (orig) => ({ ...(await orig<object>()), updateItem: h.updateItem }));
vi.mock("../requests/PartPane", () => ({ PartPane: ({ item }: { item: Item }) => <p>Pane of {item.title}</p>, BulkPane: () => null }));

import { LedgerPage } from "../books/LedgerPage";
import { PartsPage } from "../PartsPage";
import { resetDrafts, useDraftsBusy } from "../drafts";
import { resetAct } from "../act";
import { putAgora, type AgoraServices } from "../services";
import { setUi } from "../ui";
import { NxScope } from "../../kit";
import { busyReasons } from "../../../shell/busy";

const txn = (id: number, p: Partial<Txn> = {}) => ({ id, account_id: 1, date: "2026-11-02", post_date: null, amount_cents: -5000, kind: "charge", description: `Line ${id}`, vendor: null, category: "Parts", reference: null, cleared_date: null, status: "posted", notes: "", needs_review: false, review_note: "", source: "manual", txn_allocations: [{ project_id: "ic", subteam_id: "sus", amount_cents: 5000 }], ...p }) as unknown as Txn;
const item = (id: string): Item => ({
  id, code: `SDM-${id}`, title: `Part ${id}`, status: "PLANNED", priority: "Medium", requester_id: "u1", requester_name: "Theo", quantity: 4, unit_price_cents: 3600, tax_shipping_cents: null, total_estimate_cents: null, actual_total_cents: null,
  vendor: null, product_url: "", part_number: "", notes: "", justification: "", needed_by: null, funding_source: null, vendor_order_id: null, created_at: "2026-11-01T00:00:00Z", item_allocations: [{ project_id: "ic", subteam_id: "sus", percent: 100 }], finance_txn_id: null,
} as unknown as Item);
let txns: Txn[];
let items: Item[];
const svc = (): AgoraServices => ({
  client: {}, uid: "u1", me: "Maya", purAt: 1, finAt: 1, off: null, taxPct: null, names: null, caps: { org: new Set(["purchasing.approve"]), bySubteam: new Map() }, rule: { required: 2, selfCounts: false },
  pur: { items, approvals: [], budgets: [], subteams: [{ id: "sus", name: "Suspension", code: "SUS", sort_order: 0 }], projects: [{ id: "ic", name: "IC", car_code: "IC27", status: "active" }], carSubteams: [], vendors: [], views: [] },
  fin: { txns, accounts: [{ id: 1, name: "Checking", kind: "checking" }], balances: [], evidence: [], statements: [], reimbursements: [], categories: [], resolutions: [] },
  byId: new Map(items.map((i) => [i.id, i])), reload: async () => {}, read: async () => ({ items, approvals: [] }), can: { approve: true, order: true, override: false, books: true, editBooks: true, structure: false, ask: [], mine: [] },
} as unknown as AgoraServices);
const props = (at: "ledger" | "requests") => ({ a: svc(), place: { at } as never, go: () => {}, cold: false, stale: null, shown: true, setShown: () => {} });
const Busy = ({ a }: { a: AgoraServices }) => { useDraftsBusy(a); return null; };
const ledger = () => { const p = props("ledger"); putAgora(p.a); return <NxScope><Busy a={p.a} /><LedgerPage {...p} /></NxScope>; };
const requests = () => { const p = props("requests"); putAgora(p.a); return <NxScope><Busy a={p.a} /><PartsPage {...p} onNew={() => {}} /></NxScope>; };
const row = (re: RegExp) => screen.getAllByRole("row").find((o) => re.test(o.textContent ?? ""))!;
let y = 0;
const pick = async (re: RegExp) => { await act(async () => { fireEvent(row(re), new MouseEvent("pointerdown", { bubbles: true, button: 0, clientY: (y += 50) })); }); };
const type = (label: string, v: string) => fireEvent.change(screen.getByLabelText(label), { target: { value: v } });
const value = (label: string) => (screen.getByLabelText(label) as HTMLInputElement).value;
const press = async (name: string | RegExp) => { await act(async () => { fireEvent.click(screen.getByRole("button", { name })); }); };

beforeEach(() => {
  for (const f of [h.updateTxn, h.updateItem, h.setAllocations]) { f.mockReset(); f.mockResolvedValue({}); }
  localStorage.clear(); resetAct(); resetDrafts(); setUi({ line: null, edit: null });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 600 });
  txns = [txn(1), txn(2), txn(3)]; h.server = txns; items = [item("a"), item("b")];
});
afterEach(cleanup);

it("a ledger line keeps what was typed while others are looked at, and says so", async () => {
  render(ledger());
  await pick(/Line 1/);
  type("Notes", "For the dyno");
  await pick(/Line 2/);
  expect(value("Notes")).toBe("");
  expect(row(/Line 1/).textContent).toContain("Not saved yet");
  expect(row(/Line 2/).textContent).not.toContain("Not saved yet");
  expect(busyReasons()).toEqual(["A ledger line has changes that are not saved"]);
  type("Notes", "Another");
  expect(busyReasons()).toEqual(["2 ledger lines have changes that are not saved"]);
  await press("Put back");
  await pick(/Line 1/);
  expect(value("Notes")).toBe("For the dyno");
  await press("Save");
  expect(h.updateTxn.mock.calls.map((c) => c.slice(1))).toEqual([[1, { notes: "For the dyno" }]]);
  expect(row(/Line 1/).textContent).not.toContain("Not saved yet");
  expect(busyReasons()).toEqual([]);
});

it("what somebody else changed meanwhile is still not run over", async () => {
  const r = render(ledger());
  await pick(/Line 1/);
  type("Notes", "Mine");
  await pick(/Line 2/);
  txns = [txn(1, { notes: "Theirs" }), txn(2), txn(3)]; h.server = txns;
  r.rerender(ledger());
  await pick(/Line 1/);
  expect(value("Notes")).toBe("Mine");
  await press("Save");
  expect(h.updateTxn).not.toHaveBeenCalled();
  expect(screen.getByRole("alert").textContent).toMatch(/changed by someone else/);
});

it("a split is kept the same way, and one saved while another line is up is not left as unsaved", async () => {
  render(ledger());
  await pick(/Line 1/);
  await press("Clear");
  await pick(/Line 2/);
  expect(row(/Line 1/).textContent).toContain("Not saved yet");
  await pick(/Line 1/);
  expect(screen.getByText("No subteam yet.")).toBeTruthy();
  let land = () => {};
  h.setAllocations.mockReturnValue(new Promise<void>((ok) => { land = ok; }));
  await press("Save the split");
  await pick(/Line 2/);
  await act(async () => { land(); });
  expect(h.setAllocations.mock.calls[0]!.slice(1)).toEqual([1, []]);
  expect(row(/Line 1/).textContent).not.toContain("Not saved yet");
});

it("a part comes back in editing, and Cancel lets it go", async () => {
  render(requests());
  await pick(/Part a/);
  await act(async () => setUi({ edit: "a" }));
  type("Why", "For the dyno");
  await pick(/Part b/);
  expect(screen.getByText("Pane of Part b")).toBeTruthy();
  expect(row(/Part a/).textContent).toContain("Not saved yet");
  expect(busyReasons()).toEqual(["A request has changes that are not saved"]);
  await pick(/Part a/);
  expect(value("Why")).toBe("For the dyno");
  // Typed back to what it was: still open, nothing kept.
  type("Why", "");
  expect(value("Why")).toBe("");
  type("Why", "Again");
  await press("Cancel");
  expect(screen.getByText("Pane of Part a")).toBeTruthy();
  expect(row(/Part a/).textContent).not.toContain("Not saved yet");
  expect(busyReasons()).toEqual([]);
});

it("a line that is gone takes its draft along", async () => {
  const r = render(ledger());
  await pick(/Line 1/);
  type("Notes", "Mine");
  txns = [txn(2), txn(3)];
  await act(async () => r.rerender(ledger()));
  expect(busyReasons()).toEqual([]);
});
