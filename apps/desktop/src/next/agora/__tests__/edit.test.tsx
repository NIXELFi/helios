import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Approval, Item } from "../../../modules/purchasing/lib/api";

const api = vi.hoisted(() => ({ updateItem: vi.fn(), addItems: vi.fn() }));
vi.mock("../../../modules/purchasing/lib/api", async (orig) => ({ ...(await orig<object>()), ...api }));
const busy = vi.hoisted(() => ({ text: null as string | null }));
vi.mock("../../shell", async (orig) => ({ ...(await orig<object>()), useBusy: (_: string, t: string | null) => { busy.text = t; } }));

import { EditRequest, NewRequest, followDraft, patchOfDraft } from "../requests/RequestForm";
import { resetAct, useAgoraNote } from "../act";
import { putAgora, type AgoraServices } from "../services";
import { renderHook } from "@testing-library/react";

const item = (p: Partial<Item> = {}): Item => ({
  id: "a", code: "SDM-0163", title: "Thermocouple", status: "READY", priority: "Medium", requester_id: "u1", requester_name: "Theo", quantity: 4, unit_price_cents: 3600, tax_shipping_cents: null, total_estimate_cents: null, actual_total_cents: null,
  vendor: "Omega", product_url: "", part_number: "", notes: "", justification: "", needed_by: null, funding_source: null, item_allocations: [{ project_id: "ic", subteam_id: "sus", percent: 100 }], finance_txn_id: null, ...p,
} as unknown as Item);
const moved = { quantity: 12, unit_price_cents: 9900, vendor: "Omega Engineering", notes: "Use the ungrounded tip" };
const vote: Approval = { item_id: "a", user_id: "hannah", decision: "approve", note: "", at: "2026-11-29T14:00:00Z" };
let server: { items: Item[]; approvals: Approval[] };
const read = vi.fn(async () => server);
const svc = (): AgoraServices => ({
  client: {}, uid: "u1", me: "Maya", caps: { org: new Set(["purchasing.approve"]), bySubteam: new Map() }, read, reload: vi.fn(async () => {}), rule: { required: 2, selfCounts: false },
  byId: new Map(server.items.map((i) => [i.id, i])), pur: { ...server, vendors: [], subteams: [], projects: [], carSubteams: [], budgets: [] }, fin: { txns: [] }, off: null, can: { approve: true },
} as unknown as AgoraServices);
const note = () => renderHook(() => useAgoraNote()).result.current;
const el = () => <EditRequest a={svc()} item={server.items[0]!} onClose={() => {}} />;
const type = (label: string, v: string) => fireEvent.change(screen.getByLabelText(label), { target: { value: v } });
const value = (label: string) => (screen.getByLabelText(label) as HTMLInputElement).value;
const press = async (name: string | RegExp) => { await act(async () => { fireEvent.click(screen.getByRole("button", { name })); }); };

beforeEach(() => { server = { items: [item()], approvals: [] }; api.updateItem.mockReset(); api.updateItem.mockResolvedValue({}); read.mockClear(); resetAct(); putAgora(svc()); });
afterEach(cleanup);

describe("editing a part somebody else changes meanwhile", () => {
  it("the patch holds only what was typed", async () => {
    const r = render(el());
    server = { items: [item(moved)], approvals: [vote] };
    r.rerender(el());
    expect(screen.queryByText(/restarts approval/)).toBeNull();
    expect(busy.text).toBeNull();
    expect(value("Quantity")).toBe("12");
    expect(value("Each")).toBe("99.00");
    type("Why", "For the dyno");
    await press("Save");
    expect(api.updateItem.mock.calls).toEqual([[{}, "a", { justification: "For the dyno" }]]);
    expect(note()!.action!.label).toBe("Undo");
  });
  it("a field both changed is asked about before it is sent", async () => {
    const r = render(el());
    type("Each", "40");
    server = { items: [item(moved)], approvals: [] };
    r.rerender(el());
    expect(screen.getByText(/99\.00 now, it was 36\.00/)).toBeTruthy();
    await press(/^Save/);
    expect(api.updateItem).not.toHaveBeenCalled();
    await press("Use mine");
    await press("Save");
    expect(api.updateItem.mock.calls.map((x) => x[2])).toEqual([{ unit_price_cents: 4000 }]);
  });
  it("theirs can be taken instead", async () => {
    const r = render(el());
    type("Each", "40");
    server = { items: [item(moved)], approvals: [] };
    r.rerender(el());
    await press("Keep theirs");
    expect(value("Each")).toBe("99.00");
    expect(busy.text).toBeNull();
  });
  it("looks once more before it sends: a vote or a price the list did not show yet stops it", async () => {
    render(el());
    type("Each", "40");
    server = { items: [item()], approvals: [vote] };
    await press("Save");
    expect(api.updateItem).not.toHaveBeenCalled();
    expect(screen.getByText(/vote came in/i)).toBeTruthy();
    server = { items: [item({ unit_price_cents: 9900 })], approvals: [] };
    await press(/^Save/);
    expect(api.updateItem).not.toHaveBeenCalled();
  });
  it("sends nothing when it could not look", async () => {
    render(el());
    type("Why", "For the dyno");
    read.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await press("Save");
    expect(api.updateItem).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toMatch(/could not look first/i);
  });
});

describe("clearing the price in the form", () => {
  it("takes the total that came from it along", async () => {
    server = { items: [item({ status: "PLANNED", total_estimate_cents: 14400 })], approvals: [] };
    render(el());
    type("Each", "");
    await press("Save");
    expect(api.updateItem.mock.calls.map((x) => x[2])).toEqual([{ unit_price_cents: null, total_estimate_cents: null }]);
  });
});

describe("a copy to a new request", () => {
  const KEY = "helios.next.draft.agora:new:u1";
  const copy = () => <NewRequest a={{ ...svc(), can: { approve: true, ask: [] } } as unknown as AgoraServices} seed={{ title: "Copied part" }} home={{ car: "ic", team: "sus" }} onDraft={() => {}} onDone={() => {}} onClose={() => {}} />;
  it("does not write over words kept for another request", () => {
    const kept = JSON.stringify({ title: "Half typed" });
    localStorage.setItem(KEY, kept);
    render(copy());
    expect(value("Item")).toBe("Copied part");
    type("Item", "Copied part 2");
    expect(localStorage.getItem(KEY)).toBe(kept);
    localStorage.removeItem(KEY);
  });
  it("Ctrl+Enter saves a draft and tells nobody; Send for approval asks first", async () => {
    localStorage.removeItem(KEY);
    api.addItems.mockReset();
    api.addItems.mockResolvedValue(["n1"]);
    render(copy());
    expect(screen.getByText(/Two execs must approve/)).toBeTruthy();
    await act(async () => { fireEvent.keyDown(screen.getByLabelText("Item"), { key: "Enter", ctrlKey: true, metaKey: true }); });
    expect(api.addItems.mock.calls.map((c) => c[4])).toEqual([false]);
    cleanup();
    api.addItems.mockClear();
    render(copy());
    await press("Send for approval...");
    expect(api.addItems).not.toHaveBeenCalled();
    await press("Send");
    expect(api.addItems.mock.calls.map((c) => c[4])).toEqual([true]);
    localStorage.removeItem(KEY);
  });
  it("is kept itself when nothing else is", () => {
    localStorage.removeItem(KEY);
    render(copy());
    expect(JSON.parse(localStorage.getItem(KEY)!)).toMatchObject({ title: "Copied part" });
    localStorage.removeItem(KEY);
  });
});

describe("followDraft", () => {
  it("is pure: untouched follows, touched stays, the same answer is no clash", () => {
    const b = { title: "A", unit: "36.00", why: "" } as never, d = { title: "A", unit: "40.00", why: "x" } as never, live = { title: "B", unit: "40.00", why: "" } as never;
    const f = followDraft(b, d, live);
    expect(f.d).toMatchObject({ title: "B", unit: "40.00", why: "x" });
    expect(f.base).toMatchObject({ title: "B", unit: "40.00", why: "" });
    expect(f.clash).toEqual([]);
    expect(Object.keys(patchOfDraft(f.base, f.d, []))).toEqual(["justification"]);
  });
});
