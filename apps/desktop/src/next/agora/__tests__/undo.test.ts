import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Approval, Caps, Item } from "../../../modules/purchasing/lib/api";
import type { Txn } from "../../../modules/purchasing/finance/ledger";
import { changedTxnFields, formOfTxn } from "../../../modules/purchasing/finance/txnForm";

const api = vi.hoisted(() => ({ updateItem: vi.fn(), setStatus: vi.fn() }));
const fin = vi.hoisted(() => ({ fetchTransactions: vi.fn(), fetchEvidence: vi.fn(), fetchResolutions: vi.fn(), updateTxn: vi.fn(), setAllocations: vi.fn(), linkEvidence: vi.fn(), linkItem: vi.fn(), reopenDiscrepancy: vi.fn(), resolveDiscrepancy: vi.fn() }));
vi.mock("../../../modules/purchasing/lib/api", async (orig) => ({ ...(await orig<object>()), ...api }));
vi.mock("../../../modules/purchasing/finance/api", async (orig) => ({ ...(await orig<object>()), ...fin }));

import { act as write, LOST, errText, isLost, resetAct, savingNow, useAgoraNote } from "../act";
import { NOT_LOOKED, planBack, putBack, restartsOf, sameSplit, sameValue, undoFine, undoLink, undoSplit, undoStatusNow, undoTxn, writeParts, wroteBy, type Back } from "../undo";
import { putAgora, type AgoraServices } from "../services";
import { usePartGrid } from "../sheet/usePartGrid";
import { setUi, useUi } from "../ui";
import { NOT_THERE, resetLost, useLost } from "../lost";
import { act, renderHook, waitFor } from "@testing-library/react";
import { patchBack, totalBy } from "../../../modules/purchasing/lib/partCells";

const item = (id: string, p: Partial<Item> = {}): Item => ({
  id, code: `SDM-${id}`, title: `Part ${id}`, status: "PLANNED", priority: "Medium", requester_id: "u1", requester_name: "Theo", quantity: 1, unit_price_cents: 984, vendor: "McMaster", product_url: "", part_number: "", notes: "",
  item_allocations: [{ project_id: "ic", subteam_id: "sus", percent: 100 }], finance_txn_id: null, ...p,
} as Item);
const caps: Caps = { org: new Set(["purchasing.approve", "purchasing.override"]), bySubteam: new Map() };
const vote = (id: string): Approval => ({ item_id: id, user_id: "hannah", decision: "approve", note: "", at: "2026-11-29T14:00:00Z" });
const read = vi.fn();
const server = (items: Item[], approvals: Approval[] = []) => read.mockImplementation(async () => ({ items, approvals, caps }));
const svc = (): AgoraServices => ({ client: {}, uid: "u1", me: "Maya", caps, read, reload: vi.fn(async () => {}), rule: { required: 2, selfCounts: false }, byId: new Map(), pur: { items: [] }, fin: { txns: [] }, off: null } as unknown as AgoraServices);
const note = () => renderHook(() => useAgoraNote()).result.current;
const line = () => renderHook(() => useUi()).result.current.back;
const back = (i: Item, sent: Record<string, unknown>, before: Record<string, unknown>): Back => ({ item: i, patch: before, wrote: sent });

beforeEach(() => { for (const f of [...Object.values(api), ...Object.values(fin), read]) f.mockReset(); resetAct(); resetLost(); setUi({ back: null }); putAgora(svc()); });

describe("a lost answer", () => {
  it("never says that nothing was changed", async () => {
    for (const m of ["Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource.", "504 Gateway Time-out"]) {
      expect(await write("k", async () => { throw new TypeError(m); }, { quiet: true })).toBe(LOST);
      expect(errText(new TypeError(m))).not.toMatch(/nothing was changed/i);
    }
    expect(LOST).toMatch(/may or may not/);
    expect(savingNow("k")).toBe(false);
  });
  it("a refusal is the server's own sentence", async () => {
    expect(await write("k", async () => { throw new Error("only execs change a part"); }, { quiet: true })).toBe("Only execs change a part");
    expect(isLost(new Error("violates row-level security"))).toBe(false);
  });
  it("closes the key until the list was read, and finds the one that arrived", async () => {
    const look = vi.fn(async () => null as string | null);
    const found = vi.fn();
    const h = renderHook(() => useLost<{ t: string }, string>("x", { look, found }));
    expect(h.result.current.took("Not yours", new Set(), { t: "a" })).toBe(false);
    act(() => void h.result.current.took(LOST, new Set(["i1"]), { t: "a" }));
    expect(h.result.current.lost).toBe(true);
    // closing the form and opening it again changes nothing
    h.unmount();
    const g = renderHook(() => useLost<{ t: string }, string>("x", { look, found }));
    expect(g.result.current.lost).toBe(true);
    look.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await act(async () => { (g.result.current.button.props as { onClick: () => void }).onClick(); });
    expect(g.result.current.lost).toBe(true);
    // the network is back: it looks by itself
    await act(async () => { window.dispatchEvent(new Event("online")); });
    expect(g.result.current.lost).toBe(false);
    expect(g.result.current.text).toBe(NOT_THERE);
    act(() => void g.result.current.took(LOST, new Set(["i1"]), { t: "a" }));
    look.mockResolvedValueOnce("i2");
    await act(async () => { (g.result.current.button.props as { onClick: () => void }).onClick(); });
    expect(found).toHaveBeenCalledWith("i2", { t: "a" });
    expect(look.mock.calls.at(-1)).toEqual([{ had: new Set(["i1"]), what: { t: "a" } }]);
  });
});

describe("what still holds", () => {
  it("compares values, not how they are written", () => {
    expect(sameValue(null, "")).toBe(true);
    expect(sameValue(4, "4.00")).toBe(true);
    expect(sameValue(0, null)).toBe(false);
    expect(sameValue(" a ", "a")).toBe(true);
    expect(wroteBy({ vendor: "mcm", notes: "x" }, { vendor: "McMaster" })).toEqual({ vendor: "McMaster", notes: "x" });
  });
  it("puts back the fields nobody touched since and names the rest", () => {
    const b = back(item("a"), { unit_price_cents: 99900, notes: "mine" }, { unit_price_cents: 984, notes: "" });
    const p = planBack([b, back(item("gone"), { notes: "x" }, { notes: "" })], new Map([["a", item("a", { unit_price_cents: 55500, notes: "mine" })]]), caps);
    expect(p.changes.map((c) => c.patch)).toEqual([{ notes: "" }]);
    expect(p.left).toEqual([{ name: "Part a", why: "the price changed since" }, { name: "Part gone", why: "is gone" }]);
  });
  it("leaves a part this role may not change any more", () => {
    const p = planBack([back(item("a"), { notes: "x" }, { notes: "" })], new Map([["a", item("a", { status: "ORDERED", notes: "x" })]]), { org: new Set(), bySubteam: new Map([["sus", new Set(["purchasing.request"])]]) });
    expect(p.changes).toEqual([]);
    expect(p.left[0]!.why).toBe("only execs change a part once it is approved");
  });
  it("a vote that came in since is dropped by a voted field on a waiting part, and only there", () => {
    const c = (p: Partial<Item>, patch: Record<string, unknown>) => restartsOf([{ item: item("a", p), patch }], [vote("a")], { required: 2, selfCounts: false }).length;
    expect(c({ status: "READY" }, { unit_price_cents: 1 })).toBe(1);
    expect(c({ status: "READY" }, { notes: "" })).toBe(0);
    expect(c({ status: "APPROVED" }, { unit_price_cents: 1 })).toBe(0);
  });
});

describe("the estimate the server works out from a price", () => {
  const at = (p: Partial<Item> = {}) => item("a", { quantity: 1, unit_price_cents: 1000, tax_shipping_cents: null, total_estimate_cents: 4500, ...p });
  const edit = (): Back => ({ item: at(), patch: patchBack(at(), { quantity: 2 }), wrote: wroteBy({ quantity: 2 }, at({ quantity: 2, total_estimate_cents: 2000 })) });
  it("goes back with the price", () => {
    expect(edit()).toMatchObject({ patch: { quantity: 1, total_estimate_cents: 4500 }, wrote: { quantity: 2, total_estimate_cents: 2000 } });
    const p = planBack([edit()], new Map([["a", at({ quantity: 2, total_estimate_cents: 2000 })]]), caps);
    expect(p).toEqual({ changes: [{ item: expect.anything(), patch: { quantity: 1, total_estimate_cents: 4500 } }], left: [] });
  });
  it("is left to the server when another price field moved since", () => {
    const p = planBack([edit()], new Map([["a", at({ quantity: 2, unit_price_cents: 900, total_estimate_cents: 1800 })]]), caps);
    expect(p).toEqual({ changes: [{ item: expect.anything(), patch: { quantity: 1 } }], left: [] });
  });
  it("is not added to an edit that sets it, or that has no price in it", () => {
    expect(patchBack(at(), { quantity: 2, total_estimate_cents: 5 })).toEqual({ quantity: 1, total_estimate_cents: 4500 });
    expect(patchBack(at(), { notes: "x" })).toEqual({ notes: "" });
    expect(totalBy(at({ tax_shipping_cents: 50 }), { quantity: 3 })).toEqual({ total_estimate_cents: 3050 });
    expect(totalBy(at(), { unit_price_cents: null })).toEqual({ total_estimate_cents: 4500 });
  });
  it("in the sheet: both go back", async () => {
    server([at()]);
    const h = renderHook(() => usePartGrid(svc()));
    api.updateItem.mockImplementation(async (_c: unknown, _id: string, p: object) => ({ ...at(), total_estimate_cents: 2000, ...p }));
    await act(async () => { await h.result.current.send([{ item: at(), patch: { quantity: 2 } }], "Saved."); });
    server([at({ quantity: 2, total_estimate_cents: 2000 })]);
    api.updateItem.mockClear();
    await act(async () => { h.result.current.undoLast(); });
    await waitFor(() => expect(api.updateItem.mock.calls.map((x) => x[2])).toEqual([{ quantity: 1, total_estimate_cents: 4500 }]));
  });
});

describe("clearing a price in the sheet", () => {
  const at = (p: Partial<Item> = {}) => item("a", { quantity: 2, unit_price_cents: 500, tax_shipping_cents: null, total_estimate_cents: 1000, ...p });
  const sent = () => api.updateItem.mock.calls.map((x) => x[2]);
  /** The server as it is today: it works the total out, and keeps the old one when it cannot. */
  let row: Item;
  const serve = () => {
    read.mockImplementation(async () => ({ items: [row], approvals: [], caps }));
    api.updateItem.mockImplementation(async (_c: unknown, _id: string, p: Partial<Item>) => {
      row = { ...row, ...p };
      if (!("total_estimate_cents" in p) && row.quantity !== null && row.unit_price_cents !== null) row = { ...row, total_estimate_cents: row.quantity * row.unit_price_cents };
      return row;
    });
  };
  it("takes the total with it, and Undo brings both back", async () => {
    row = at(); serve();
    const h = renderHook(() => usePartGrid(svc()));
    await act(async () => { await h.result.current.send([{ item: at(), patch: { unit_price_cents: null } }], "Saved."); });
    expect(sent()).toEqual([{ unit_price_cents: null, total_estimate_cents: null }]);
    await act(async () => { h.result.current.undoLast(); });
    await waitFor(() => expect(row).toMatchObject({ unit_price_cents: 500, total_estimate_cents: 1000 }));
  });
  it("counts from the edit before it when that one is still on its way", async () => {
    row = at(); serve();
    const h = renderHook(() => usePartGrid(svc()));
    await act(async () => {
      const first = h.result.current.send([{ item: at(), patch: { unit_price_cents: 700 } }], "Saved.");
      const second = h.result.current.send([{ item: at(), patch: { quantity: null } }], "Saved.");
      await Promise.all([first, second]);
    });
    expect(sent()).toEqual([{ unit_price_cents: 700 }, { quantity: null, total_estimate_cents: null }]);
    await act(async () => { h.result.current.undoLast(); });
    await waitFor(() => expect(row).toMatchObject({ quantity: 2, unit_price_cents: 700, total_estimate_cents: 1400 }));
  });
});

describe("undo of a part", () => {
  it("leaves another person's price alone and says so", async () => {
    server([item("a", { unit_price_cents: 55500 })]);
    await putBack([back(item("a"), { unit_price_cents: 99900 }, { unit_price_cents: 984 })], writeParts);
    expect(api.updateItem).not.toHaveBeenCalled();
    expect(note()).toMatchObject({ tone: "error", text: "Part a was left alone: the price changed since." });
  });
  it("opens a line when a vote would be dropped, and sends only after it", async () => {
    server([item("a", { status: "READY", unit_price_cents: 99900 })], [vote("a")]);
    api.updateItem.mockResolvedValue({});
    const keep = vi.fn();
    await putBack([back(item("a"), { unit_price_cents: 99900 }, { unit_price_cents: 984 })], writeParts, keep);
    expect(api.updateItem).not.toHaveBeenCalled();
    expect(line()).toMatchObject({ rows: ["Part a"], drops: [{ title: "Part a", votes: 1 }] });
    line()!.run();
    await waitFor(() => expect(api.updateItem).toHaveBeenCalledWith({}, "a", { unit_price_cents: 984 }));
    await waitFor(() => expect(keep).toHaveBeenCalledWith([]));
  });
  it("sends nothing when it could not look, and can be asked again", async () => {
    read.mockRejectedValue(new TypeError("Failed to fetch"));
    await putBack([back(item("a"), { notes: "x" }, { notes: "" })], writeParts);
    expect(api.updateItem).not.toHaveBeenCalled();
    expect(note()).toMatchObject({ text: NOT_LOOKED, tone: "error", action: { label: "Undo" } });
  });
  it("in the sheet: exactly the named edit, and Put back counts what went", async () => {
    server([item("a"), item("b"), item("c")]);
    const a = svc();
    const h = renderHook(() => usePartGrid(a));
    api.updateItem.mockImplementation(async (_c: unknown, _id: string, p: object) => p);
    await act(async () => { await h.result.current.send([{ item: item("a"), patch: { notes: "one" } }], "First saved."); });
    const first = note()!.action!;
    await act(async () => { await h.result.current.send([{ item: item("b"), patch: { notes: "two" } }, { item: item("c"), patch: { notes: "two" } }], "Second saved."); });
    server([item("a", { notes: "one" }), item("b", { notes: "two" }), item("c", { notes: "somebody else" })]);
    api.updateItem.mockClear();
    await act(async () => { first.run(); });
    expect(api.updateItem.mock.calls.map((x) => x.slice(1))).toEqual([["a", { notes: "" }]]);
    await waitFor(() => expect(note()!.text).toBe("Put back 1 row."));
    api.updateItem.mockClear();
    await act(async () => { h.result.current.undoLast(); });
    expect(api.updateItem.mock.calls.map((x) => x.slice(1))).toEqual([["b", { notes: "" }]]);
    await waitFor(() => expect(note()!.text).toBe("Put back 1 row. Part c was left alone: notes changed since."));
    await waitFor(() => expect(h.result.current.canUndo).toBe(false));
  });
  it("in the sheet: a cell somebody changed since is not written over, and it is said", async () => {
    server([item("a", { notes: "theirs" })]);
    const h = renderHook(() => usePartGrid(svc()));
    api.updateItem.mockClear();
    await act(async () => { await h.result.current.send([{ item: item("a"), patch: { notes: "mine" } }], "Saved."); });
    expect(api.updateItem).not.toHaveBeenCalled();
    expect(note()!.text).toContain("Nothing was saved");
    expect(h.result.current.pending.size).toBe(0);
  });
  it("in the sheet: a second cell of the same part is not stopped by the first", async () => {
    server([item("a", { notes: "one" })]);
    const h = renderHook(() => usePartGrid(svc()));
    api.updateItem.mockImplementation(async (_c: unknown, _id: string, p: object) => p);
    api.updateItem.mockClear();
    server([item("a")]);
    await act(async () => { await h.result.current.send([{ item: item("a"), patch: { notes: "one" } }], "Saved."); });
    server([item("a", { notes: "one" })]);
    await act(async () => { await h.result.current.send([{ item: item("a"), patch: { notes: "two" } }], "Saved."); });
    expect(api.updateItem.mock.calls.map((x) => x[2])).toEqual([{ notes: "one" }, { notes: "two" }]);
  });
  it("a refused put back stays undoable", async () => {
    server([item("a"), item("b"), item("c")]);
    const a = svc();
    const h = renderHook(() => usePartGrid(a));
    api.updateItem.mockImplementation(async (_c: unknown, _id: string, p: object) => p);
    await act(async () => { await h.result.current.send([{ item: item("a"), patch: { notes: "one" } }], "Saved."); });
    server([item("a", { notes: "one" })]);
    api.updateItem.mockRejectedValueOnce(new Error("no"));
    await act(async () => { h.result.current.undoLast(); });
    await waitFor(() => expect(note()!.text).toBe("SDM-a: No"));
    expect(h.result.current.canUndo).toBe(true);
  });
  it("a status goes back only where it is still the one that was set", async () => {
    server([item("a", { status: "RECEIVED" }), item("b", { status: "RECONCILED" })]);
    api.setStatus.mockResolvedValue(undefined);
    await undoStatusNow(svc(), [item("a", { status: "SHIPPED" }), item("b", { status: "SHIPPED" })], "RECEIVED", "SHIPPED");
    expect(api.setStatus).toHaveBeenCalledWith({}, ["a"], "SHIPPED");
    expect(note()!.text).toBe("Part a: shipped again. Part b was left alone: it is reconciled now.");
  });
});

describe("undo in the books", () => {
  const txn = (p: Partial<Txn> = {}): Txn => ({ id: 7, account_id: 1, date: "2026-11-02", amount_cents: -5000, kind: "charge", description: "x", vendor: null, category: "Parts", reference: null, cleared_date: null, status: "posted", notes: "", needs_review: false, review_note: "", allocation_basis: "manual", txn_allocations: [], ...p } as Txn);
  const al = (c: number, s = "sus") => ({ project_id: "ic", subteam_id: s, amount_cents: c });
  it("a field somebody changed since is left, the others go back", async () => {
    fin.fetchTransactions.mockResolvedValue([txn({ category: "Tools", notes: "theirs" })]);
    await undoTxn(svc(), txn(), { category: "Tools", notes: "mine" });
    expect(fin.updateTxn).toHaveBeenCalledWith({}, 7, { category: "Parts" });
    expect(note()!.text).toBe("Put back. Notes changed since and was left alone.");
    fin.updateTxn.mockClear();
    fin.fetchTransactions.mockResolvedValue([txn({ category: "Travel" })]);
    await undoTxn(svc(), txn(), { category: "Tools" });
    expect(fin.updateTxn).not.toHaveBeenCalled();
    expect(note()!.text).toMatch(/left alone/);
  });
  it("the bank's date goes back with the date", async () => {
    const was = txn({ post_date: "2026-11-02" });
    const sent = changedTxnFields(was, formOfTxn(was), { ...formOfTxn(was), date: "2026-11-20" });
    fin.fetchTransactions.mockResolvedValue([{ ...was, ...sent }]);
    await undoTxn(svc(), was, sent);
    expect(fin.updateTxn).toHaveBeenCalledWith({}, 7, { date: "2026-11-02", post_date: "2026-11-02" });
  });
  it("amount and kind go together", async () => {
    fin.fetchTransactions.mockResolvedValue([txn({ amount_cents: -9000, kind: "deposit" })]);
    await undoTxn(svc(), txn(), { amount_cents: -6000, kind: "deposit" });
    expect(fin.updateTxn).not.toHaveBeenCalled();
  });
  it("a split another person saved is not overwritten", async () => {
    fin.fetchTransactions.mockResolvedValue([txn({ txn_allocations: [al(5000, "aero")] })]);
    await undoSplit(svc(), txn({ txn_allocations: [al(2500), al(2500, "aero")] }), [al(5000)], "manual");
    expect(fin.setAllocations).not.toHaveBeenCalled();
    fin.fetchTransactions.mockResolvedValue([txn({ txn_allocations: [al(5000)] })]);
    await undoSplit(svc(), txn(), [al(5000)], "rule");
    expect(fin.setAllocations).toHaveBeenCalledWith({}, 7, [], "rule");
    fin.setAllocations.mockClear();
    fin.fetchTransactions.mockResolvedValue([txn({ amount_cents: -4000, txn_allocations: [al(5000)] })]);
    await undoSplit(svc(), txn(), [al(5000)], "rule");
    expect(fin.setAllocations).not.toHaveBeenCalled();
    expect(sameSplit([al(1), al(2, "b")], [al(2, "b"), al(1)])).toBe(true);
  });
  it("an attachment and a reason are looked at first", async () => {
    fin.fetchEvidence.mockResolvedValue([{ id: 3, txn_id: 9 }]);
    await undoLink(svc(), "k", { id: 3 }, 7, null);
    expect(fin.linkEvidence).not.toHaveBeenCalled();
    fin.fetchEvidence.mockResolvedValue([{ id: 3, txn_id: 7 }]);
    await undoLink(svc(), "k", { id: 3 }, 7, null);
    expect(fin.linkEvidence).toHaveBeenCalledWith({}, 3, null);
    fin.fetchResolutions.mockResolvedValue([{ key: "x", note: "theirs", resolved_by_name: "Amara" }, { key: "y", note: "mine", resolved_by_name: "Maya" }]);
    await undoFine(svc(), "k", ["x", "y"], "mine");
    expect(fin.reopenDiscrepancy.mock.calls.map((c) => c[1])).toEqual(["y"]);
  });
  it("without a look nothing is sent, and it can be asked again", async () => {
    fin.fetchTransactions.mockRejectedValue(new TypeError("Failed to fetch"));
    await undoTxn(svc(), txn(), { category: "Tools" });
    expect(fin.updateTxn).not.toHaveBeenCalled();
    expect(note()).toMatchObject({ text: NOT_LOOKED, action: { label: "Undo" } });
  });
});

describe("an undo whose look never answers", () => {
  it("lets the next one in after ten seconds, and a press meanwhile says why nothing happens", async () => {
    vi.useFakeTimers();
    try {
      read.mockImplementationOnce(() => new Promise(() => {}));
      const b = [back(item("a", { notes: "x" }), { notes: "x" }, { notes: "" })];
      void putBack(b, writeParts);
      expect(note()!.text).toBe("Looking first");
      await putBack(b, writeParts);
      expect(note()!.text).toMatch(/Still looking/);
      await vi.advanceTimersByTimeAsync(10_001);
      expect(note()!.text).toBe(NOT_LOOKED);
      expect(note()!.action!.label).toBe("Undo");
      server([item("a", { notes: "x" })]);
      api.updateItem.mockResolvedValue({});
      await putBack(b, writeParts);
      expect(api.updateItem).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });
});
