import { describe, expect, it, vi } from "vitest";
import type { Caps, Item } from "../api";
import { PART_COLUMNS } from "../partCells";
import { groupNewRows, planPaste, sendPatches } from "../partPaste";
import { statusOptions, whyNotDelete, whyNotEdit } from "../partRules";
import { rowProblems } from "../pasteImport";
import { groupOrders, orderStatusText, partsAsRows } from "../orders";
import { changedTxnFields, formOfTxn, splitProblem } from "../../finance/txnForm";
import { projectedBankBalance, type Account, type BalanceEntry, type Txn } from "../../finance/ledger";
import { paysIntoLedger, reimbursementProblem } from "../../finance/reimburse";

const item = (id: string, p: Partial<Item> = {}): Item => ({
  id, code: `SDM-${id}`, title: `Part ${id}`, status: "PLANNED", priority: "Medium", requester_id: null, requester_name: "", justification: "", needed_by: null, vendor: null, product_url: "", part_number: "",
  quantity: 2, unit_price_cents: 500, tax_shipping_cents: null, total_estimate_cents: null, notes: "", ready_at: null, vendor_order_id: null, actual_total_cents: null, payment_method: "", ordered_at: null,
  carrier: "", tracking_number: "", est_delivery: null, created_at: "", item_allocations: [{ project_id: "p", subteam_id: "s", percent: 100 }], ...p,
} as Item);
const caps = (org: string[], by: Record<string, string[]> = {}): Caps => ({ org: new Set(org), bySubteam: new Map(Object.entries(by).map(([k, v]) => [k, new Set(v)])) });

describe("pasting over rows", () => {
  const ok = () => null;
  const cols = PART_COLUMNS.filter((c) => c.key !== "tax_shipping_cents");
  it("lands only in the columns on screen", () => {
    const p = planPaste([["4", "12.50"]], "quantity", cols, [item("a")], 0, ok);
    expect(p.patches[0]!.patch).toEqual({ quantity: 4, unit_price_cents: 1250 });
    const key = cols[cols.findIndex((c) => c.key === "unit_price_cents") + 1]!.key;
    expect(key).not.toBe("tax_shipping_cents");
  });
  it("says what will not land", () => {
    const p = planPaste([["many"], ["3"]], "quantity", cols, [item("a"), item("b", { status: "ORDERED" })], 0, (i) => (i.status === "ORDERED" ? "Only execs" : null));
    expect(p.patches).toEqual([]);
    expect(p.misses.map((m) => [m.item!.id, m.why])).toEqual([["a", "Not a valid qty"], ["b", "Only execs"]]);
  });
  it("leaves a charged total alone, and keeps the rows past the end", () => {
    const p = planPaste([["9.00"], ["New", "1"]], "total", cols, [item("a", { actual_total_cents: 700 })], 0, ok);
    expect(p.patches).toEqual([]);
    expect(p.misses[0]!.why).toBe("Already charged");
    expect(p.leftover).toEqual([["New", "1"]]);
  });
  it("stops at the first refusal and says how many landed", async () => {
    const rpc = vi.fn().mockResolvedValueOnce({ data: {}, error: null }).mockResolvedValueOnce({ data: null, error: { message: "no" } });
    const r = await sendPatches({ schema: () => ({ rpc }) } as never, ["a", "b", "c"].map((id) => ({ item: item(id), patch: { notes: "x" } })));
    expect(r).toEqual({ done: 1, error: "SDM-b: no" });
    expect(rpc).toHaveBeenCalledTimes(2);
  });
  it("sends new rows one status at a time", () => {
    expect(groupNewRows([{ title: "a" }, { title: "b", status: "READY" }, { title: "c" }] as never, false).map(([s, r]) => [s, r.length])).toEqual([["PLANNED", 2], ["READY", 1]]);
  });
});

describe("rows on their way in", () => {
  it("names what will not be read", () => {
    expect(rowProblems(["", "2"], ["title", "quantity"], undefined)).toEqual(["No name, left out"]);
    expect(rowProblems(["a", "x", "abc", "soon"], ["title", "quantity", "unit_price", "needed_by"], { title: "a" } as never)).toEqual(["Quantity x left out", "Price abc left out", "Date soon not read"]);
    expect(rowProblems(["a", "2"], ["title", "quantity"], { title: "a", quantity: 2 } as never)).toEqual([]);
  });
});

describe("what a person may do", () => {
  it("statuses", () => {
    expect(statusOptions(caps(["purchasing.approve"]), item("a"))).not.toContain("APPROVED");
    expect(statusOptions(caps(["purchasing.approve"]), item("a"))).not.toContain("ORDERED");
    expect(statusOptions(caps([], { other: ["purchasing.request"] }), item("a"))).toEqual(["PLANNED"]);
    expect(statusOptions(caps([], { s: ["purchasing.request"] }), item("a", { status: "DELIVERED" }))).toContain("RECEIVED");
    expect(statusOptions(null, item("a"))).toEqual(["PLANNED"]);
  });
  it("editing and deleting", () => {
    expect(whyNotEdit(caps([], { s: ["purchasing.request"] }), item("a"))).toBeNull();
    expect(whyNotEdit(caps([], { s: ["purchasing.request"] }), item("a", { status: "APPROVED" }))).toBeTruthy();
    expect(whyNotDelete(caps([]), item("a"))).toBeTruthy();
    expect(whyNotDelete(caps(["purchasing.approve"]), item("a", { finance_txn_id: 4 }))).toBeTruthy();
  });
});

describe("orders", () => {
  it("groups by number and is honest when the parts differ", () => {
    const os = groupOrders([item("a", { status: "ORDERED", vendor_order_id: "9" }), item("b", { status: "SHIPPED", vendor_order_id: "9" }), item("c", { status: "ORDERED" }), item("d")]);
    expect(os.map((o) => [o.ref, o.items.length, o.status, orderStatusText(o)])).toEqual([["9", 2, null, "1 ordered, 1 shipped"], [null, 1, "ORDERED", "Ordered"]]);
    expect(os[0]!.total_cents).toBe(2000);
  });
  it("copies as rows without breaking them", () => {
    expect(partsAsRows([item("a", { notes: "x\ty\nz" })], (c) => (c === null ? "" : String(c))).split("\n")).toHaveLength(2);
  });
});

describe("the ledger and paying people", () => {
  const t = { id: 1, kind: "charge", amount_cents: 500, date: "2026-09-01", account_id: 1, description: "d", vendor: null, category: "Parts", reference: null, cleared_date: null, status: "posted", notes: "", needs_review: false, review_note: "", txn_allocations: [] } as never;
  it("an unrelated edit keeps the sign of a refund", () => {
    const base = formOfTxn(t);
    expect(changedTxnFields(t, base, { ...base, notes: "n" })).toEqual({ notes: "n" });
    expect(changedTxnFields(t, base, { ...base, amount: "6.00" })).toMatchObject({ amount_cents: 600 });
    expect(() => changedTxnFields(t, base, { ...base, amount: "x" })).toThrow();
  });
  it("a new date takes the bank's date along when the two were one, and only then", () => {
    const line = t as Txn;
    const at = (post_date: string | null) => { const x = { ...line, date: "2026-11-02", post_date }; return changedTxnFields(x, formOfTxn(x), { ...formOfTxn(x), date: "2026-11-20" }); };
    expect(at("2026-11-02")).toEqual({ date: "2026-11-20", post_date: "2026-11-20" });
    expect(at("2026-11-04")).toEqual({ date: "2026-11-20" });
    expect(at(null)).toEqual({ date: "2026-11-20" });
    const x = { ...line, date: "2026-11-02", post_date: "2026-11-02" };
    expect(changedTxnFields(x, formOfTxn(x), { ...formOfTxn(x), notes: "n" })).toEqual({ notes: "n" });
    // the bank's balance follows: 5 dollars entered on the 10th, moved past it
    const entry = { id: 1, account_id: x.account_id, as_of: "2026-11-01", balance_cents: 0, measure: "balance", confirmed: true } as BalanceEntry;
    const on = (y: Txn) => projectedBankBalance([y], [entry], { id: x.account_id } as Account, "2026-11-10").balance;
    expect(on(x)).toBe(x.amount_cents);
    expect(on({ ...x, ...at("2026-11-02") } as Txn)).toBe(0);
  });
  it("a split adds up or is not saved", () => {
    const s = (n: number, subteam_id = "s") => ({ project_id: null, subteam_id, amount_cents: n });
    expect(splitProblem([], 500)).toBeNull();
    expect(splitProblem([s(200), s(300)], 500)).toBeNull();
    expect(splitProblem([s(200), s(200)], 500)).toBeTruthy();
    expect(splitProblem([s(500, "")], 500)).toBeTruthy();
    expect(splitProblem([s(0), s(500)], 500)).toBeTruthy();
  });
  it("one check pays one person", () => {
    expect(paysIntoLedger("cash_box", false, false)).toBe(true);
    expect(paysIntoLedger("check", false, true)).toBe(false);
    expect(paysIntoLedger("check", true, true)).toBe(true);
    expect(reimbursementProblem({ amount: "0", reason: "x" })).toBeTruthy();
    expect(reimbursementProblem({ amount: "5", reason: " " })).toBeTruthy();
    expect(reimbursementProblem({ amount: "5", reason: "x" })).toBeNull();
  });
});
