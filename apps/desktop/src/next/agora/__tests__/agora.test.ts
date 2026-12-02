import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BudgetRow, Caps, Item, ItemEvent } from "../../../modules/purchasing/lib/api";

const decide = vi.hoisted(() => vi.fn());
vi.mock("../../../modules/purchasing/lib/api", async (orig) => ({ ...(await orig<typeof import("../../../modules/purchasing/lib/api")>()), decide }));

import { NOT_READ, afterOf, ballotNow, clearMarks, cycleMark, pruneMarks, resetBallot, retryMark, segmentsOf, sendBallot, setMark, whyNotVote } from "../votes/ballot";
import { homePlace, placeOfItem, placeWhy, readPlace, splitTeams } from "../place";
import { approversText, draftOf, draftProblem, draftTotal, emptyDraft, patchOfDraft, rowOfDraft } from "../requests/RequestForm";
import { eventText, leftWords, requestGroups, roundMoney, signedMoney } from "../model/words";
import { flowLayout, incomeBy } from "../model/season";
import { needsLine, undoStatus } from "../verbs";
import { putAgora, type AgoraServices } from "../services";

const item = (id: string, p: Partial<Item> = {}): Item => ({
  id, code: `SDM-${id}`, title: `Part ${id}`, status: "READY", priority: "Medium", requester_id: "u1", requester_name: "Theo", justification: "", needed_by: null, vendor: null,
  product_url: "", part_number: "", quantity: 1, unit_price_cents: 10000, tax_shipping_cents: null, total_estimate_cents: null, notes: "", ready_at: null, vendor_order_id: null,
  actual_total_cents: null, payment_method: "", ordered_at: null, carrier: "", tracking_number: "", est_delivery: null, created_at: "2026-11-01T00:00:00Z",
  item_allocations: [{ project_id: "ic", subteam_id: "sus", percent: 100 }], ...p,
} as Item);
const line = (p: Partial<BudgetRow> = {}): BudgetRow => ({ budget_line_id: "b1", project_id: "ic", project_code: "SDM27", name: "Suspension", subteam_ids: ["sus"], budget_cents: 100000, spent_cents: 60000, committed_cents: 10000, planned_cents: 0, ...p });
const caps = (org: string[], by: Record<string, string[]> = {}): Caps => ({ org: new Set(org), bySubteam: new Map(Object.entries(by).map(([k, v]) => [k, new Set(v)])) });

describe("the ballot", () => {
  beforeEach(() => { resetBallot(); decide.mockReset(); });

  it("walks none, yes, no, none", () => {
    cycleMark("a"); expect(ballotNow().marks.get("a")).toBe("yes");
    cycleMark("a"); expect(ballotNow().marks.get("a")).toBe("no");
    cycleMark("a"); expect(ballotNow().marks.has("a")).toBe(false);
  });

  it("marking tells nobody, and sending says what the server said on each", async () => {
    setMark("a", "yes"); setMark("b", "no"); setMark("c", "yes");
    expect(decide).not.toHaveBeenCalled();
    decide.mockResolvedValueOnce("APPROVED").mockResolvedValueOnce("DENIED").mockRejectedValueOnce(new Error("not yours"));
    const after = vi.fn(async () => {});
    await sendBallot({} as never, [item("a"), item("b"), item("c")], new Map([["b", "Use the stock first"]]), after);
    expect(decide.mock.calls.map((x) => x.slice(1))).toEqual([["a", "approve", ""], ["b", "deny", "Use the stock first"], ["c", "approve", ""]]);
    expect([...ballotNow().results].map(([k, r]) => [k, r.ok, r.text])).toEqual([["a", true, "Approved"], ["b", true, "Declined"], ["c", false, "Not yours"]]);
    expect([...ballotNow().marks.keys()]).toEqual(["c"]);
    expect([...ballotNow().kept.keys()]).toEqual(["a", "b", "c"]);
    expect(after).toHaveBeenCalledOnce();
    // a refused one stays as it is until it is tried again
    setMark("c", "no"); expect(ballotNow().marks.get("c")).toBe("yes");
    retryMark("c"); setMark("c", "no"); expect(ballotNow().marks.get("c")).toBe("no");
  });

  it("sign out in the middle of Send: the next votes do not go, also when somebody else signs in", async () => {
    const as = (uid: string) => putAgora({ uid, byId: new Map(), pur: { items: [], budgets: [] } } as unknown as AgoraServices);
    for (const next of [null, "u2"]) {
      resetBallot(); decide.mockReset();
      as("u9");
      setMark("a", "yes"); setMark("b", "yes");
      let answer!: (v: string) => void;
      decide.mockImplementationOnce(() => new Promise((r) => { answer = r; })).mockResolvedValue("READY");
      const after = vi.fn(async () => {});
      const run = sendBallot({} as never, [item("a"), item("b")], new Map(), after);
      await Promise.resolve();
      putAgora(null); resetBallot();
      if (next) as(next);
      answer("READY");
      expect(await run).toBeNull();
      expect(decide).toHaveBeenCalledTimes(1);
      expect(after).not.toHaveBeenCalled();
      expect(ballotNow()).toMatchObject({ sending: false });
      expect(ballotNow().results.size).toBe(0);
    }
    putAgora(null);
  });

  it("a lost answer stops the ballot, is never called not sent, and is looked up", async () => {
    putAgora({ uid: "u9", byId: new Map(), pur: { items: [], budgets: [] } } as unknown as AgoraServices);
    const items = [item("a"), item("b")];
    const seen = (approvals: unknown[]) => vi.fn(async () => ({ items, budgets: [line()], approvals }) as never);
    setMark("a", "yes"); setMark("b", "yes");
    decide.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const no = await sendBallot({} as never, items, new Map(), async () => {}, seen([]));
    expect(decide).toHaveBeenCalledTimes(1);
    expect(no).toBe("No answer on Part a. It may or may not be counted, and it is not on the list. 1 more was not sent.");
    expect(ballotNow().results.get("a")).toMatchObject({ ok: false, lost: true });
    expect([...ballotNow().marks.keys()]).toEqual(["a", "b"]);
    expect(ballotNow().sending).toBe(false);
    // it was counted after all
    resetBallot(); setMark("a", "yes"); setMark("b", "yes");
    decide.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const fresh = vi.fn().mockResolvedValueOnce({ items, budgets: [line()], approvals: [] }).mockResolvedValueOnce({ items, budgets: [line()], approvals: [{ item_id: "a", user_id: "u9", decision: "approve", note: "", at: "2026-11-29T14:00:00Z" }] });
    expect(await sendBallot({} as never, items, new Map(), async () => {}, fresh)).toBe("The server stopped answering after Part a, which is counted. 1 more was not sent.");
    expect(ballotNow().results.get("a")).toMatchObject({ ok: true, text: "Voted" });
    expect([...ballotNow().marks.keys()]).toEqual(["b"]);
    putAgora(null);
  });

  it("a request that stopped waiting drops its mark and says so", () => {
    setMark("a", "yes"); setMark("b", "yes"); setMark("c", "yes");
    pruneMarks([item("a"), item("b", { status: "APPROVED" })]);
    expect([...ballotNow().marks.keys()]).toEqual(["a"]);
    expect([...ballotNow().lifted.keys()]).toEqual(["b", "c"]);
    clearMarks(); expect(ballotNow().lifted.size).toBe(0);
  });

  const publish = (items: Item[], budgets: BudgetRow[]) => putAgora({ byId: new Map(items.map((i) => [i.id, i])), pur: { items, budgets } } as unknown as AgoraServices);
  it("a mark is taken off when its price, its payer or what its budget had left got worse", () => {
    publish([item("a"), item("b"), item("c"), item("d"), item("e")], [line()]);
    for (const id of ["a", "b", "c", "d", "e"]) setMark(id, id === "d" ? "no" : "yes");
    const cheaper = item("e", { unit_price_cents: 9000 });
    const now = [item("a", { unit_price_cents: 31000 }), item("b", { item_allocations: [{ project_id: "ev", subteam_id: "sus", percent: 100 }] as Item["item_allocations"] }), item("c"), item("d"), cheaper];
    pruneMarks(now, [line()]);
    expect([...ballotNow().marks.keys()]).toEqual(["c", "d", "e"]);
    expect(ballotNow().lifted.get("a")).toBe("The price changed from $100.00 to $310.00");
    expect(ballotNow().lifted.get("b")).toBe("Who pays for it changed");
    // Somebody else spent the line: only the yes marks depended on it.
    pruneMarks([item("c"), item("d"), cheaper], [line({ spent_cents: 94000 })]);
    expect([...ballotNow().marks.keys()]).toEqual(["d"]);
    expect(ballotNow().lifted.get("c")).toContain("dropped to");
    putAgora(null);
  });
  it("looks again before each vote, and what the ballot itself spent is not news", async () => {
    const items = [item("a"), item("b"), item("c")];
    publish(items, [line()]);
    for (const i of items) setMark(i.id, "yes");
    decide.mockImplementation(async (_c: unknown, id: string) => {
      // a is approved and costs the line 100; then somebody else doubles c's price
      if (id === "a") publish(items, [line({ committed_cents: 20000 })]);
      if (id === "b") publish([items[0]!, items[1]!, item("c", { unit_price_cents: 20000 })], [line({ committed_cents: 30000 })]);
      return "APPROVED";
    });
    const fresh = vi.fn(async () => ({ items, budgets: [line()] }));
    await sendBallot({} as never, items, new Map(), async () => {}, fresh);
    expect(fresh).toHaveBeenCalledOnce();
    expect(decide.mock.calls.map((x) => x[1])).toEqual(["a", "b"]);
    expect(ballotNow().lifted.get("c")).toContain("The price changed");
    expect(ballotNow().marks.size).toBe(0);
    putAgora(null);
  });

  it("sends nothing when the read before it fails, and keeps the marks", async () => {
    const items = [item("a"), item("b")];
    publish(items, [line()]);
    setMark("a", "yes"); setMark("b", "no");
    const after = vi.fn(async () => {});
    expect(await sendBallot({} as never, items, new Map(), after, async () => { throw new Error("canceling statement due to statement timeout"); })).toBe(NOT_READ);
    expect(decide).not.toHaveBeenCalled();
    expect([...ballotNow().marks]).toEqual([["a", "yes"], ["b", "no"]]);
    expect(ballotNow().seen.size).toBe(2);
    expect(ballotNow()).toMatchObject({ sending: false });
    expect(ballotNow().kept.size).toBe(0);
    expect(after).not.toHaveBeenCalled();
    putAgora(null);
  });
  it("compares with what the read answered, not with a list that is not drawn yet", async () => {
    const items = [item("a"), item("b")];
    publish(items, [line()]);
    setMark("a", "yes"); setMark("b", "yes");
    decide.mockResolvedValue("OPEN");
    // The database says ten times the price; the published list still says the old one and never changes.
    expect(await sendBallot({} as never, items, new Map(), async () => {}, async () => ({ items: [item("a", { unit_price_cents: 100000 }), item("b")], budgets: [line()] }))).toBeNull();
    expect(decide.mock.calls.map((x) => x[1])).toEqual(["b"]);
    expect(ballotNow().lifted.get("a")).toContain("The price changed from $100.00 to $1,000.00");
    putAgora(null);
  });
  it("a request the read no longer has is not voted on", async () => {
    publish([item("a")], [line()]);
    setMark("a", "yes");
    await sendBallot({} as never, [item("a")], new Map(), async () => {}, async () => ({ items: [], budgets: [line()] }));
    expect(decide).not.toHaveBeenCalled();
    expect(ballotNow().lifted.get("a")).toBe("It is gone");
    putAgora(null);
  });

  it("counts what is left after the marks above it", () => {
    const xs = [item("a"), item("b"), item("c", { item_allocations: [{ project_id: "ic", subteam_id: "sus", percent: 50 }, { project_id: "ic", subteam_id: "aero", percent: 50 }] as Item["item_allocations"] })];
    const b = [line()];
    const marks = new Map<string, "yes" | "no">([["a", "yes"], ["b", "no"]]);
    expect(afterOf(xs[0]!, xs, marks, b)).toMatchObject({ left: 30000, after: 20000 });
    expect(afterOf(xs[1]!, xs, marks, b)).toMatchObject({ after: 10000 });
    expect(afterOf(xs[2]!, xs, marks, b)).toMatchObject({ after: 15000 });
    expect(afterOf(item("z", { item_allocations: [] }), xs, marks, b)).toBeNull();
    expect(afterOf(xs[0]!, xs, marks, [])!.line).toBeUndefined();
    expect(segmentsOf(b[0]!, xs, marks, b, "c")).toEqual([{ id: "a", label: "Part a", cents: 10000, on: true }, { id: "c", label: "Part c", cents: 5000, on: false }]);
  });

  it("nobody votes on their own, unless the team said so", () => {
    expect(whyNotVote(item("a"), "u1", false)).toBeTruthy();
    expect(whyNotVote(item("a"), "u1", true)).toBeNull();
    expect(whyNotVote(item("a", { requester_id: null }), null, false)).toBeNull();
  });
});

const services = (can: Partial<AgoraServices["can"]>, items: Item[] = [], c: Caps = caps([])): AgoraServices => ({
  uid: "u1", caps: c, can: { approve: false, order: false, override: false, books: false, mine: [], ...can }, byId: new Map(items.map((i) => [i.id, i])),
  pur: { items, subteams: [{ id: "sus" }, { id: "aero" }] },
} as unknown as AgoraServices);

describe("places", () => {
  it("falls back when a place is not for this person", () => {
    const a = services({});
    for (const at of ["votes", "order", "orders", "ledger", "season", "files"] as const) { expect(placeWhy(a, at)).toBeTruthy(); expect(readPlace({ at }, a).at).toBe("requests"); }
    expect(readPlace({ at: "nowhere" }, a).at).toBe("requests");
    expect(readPlace(null, a).at).toBe("requests");
    expect(readPlace({ at: "team", team: "gone" }, a).at).toBe("all");
    expect(readPlace({ txn: 4 }, a).at).toBe("requests");
    expect(readPlace({ txn: 4 }, services({ books: true }))).toEqual({ at: "ledger", sel: "4" });
    expect(readPlace({ new: true }, a)).toEqual({ at: "requests", form: true });
  });
  it("opens where there is something to do", () => {
    expect(homePlace(services({ approve: true, order: true }, [item("a")])).at).toBe("votes");
    expect(homePlace(services({ order: true }, [item("a", { status: "APPROVED" })])).at).toBe("order");
    expect(homePlace(services({ mine: [{ id: "sus" }] as never }, [item("a", { requester_id: "x" })]))).toEqual({ at: "team", team: "sus" });
  });
  it("takes a part to where it can be acted on", () => {
    expect(placeOfItem(services({ approve: true }), item("a"))).toEqual({ at: "votes", sel: "a" });
    expect(placeOfItem(services({}), item("a"))).toEqual({ at: "requests", sel: "a" });
    expect(placeOfItem(services({}), item("a", { requester_id: "x" }))).toEqual({ at: "all", sel: "a" });
    expect(readPlace({ item: "gone" }, services({}))).toEqual({ at: "requests", sel: "gone" });
  });
  it("folds a person's later subteams under one row, and loses none", () => {
    expect(splitTeams(["a", "b"])).toEqual({ shown: ["a", "b"], more: [] });
    expect(splitTeams(["a", "b", "c", "d", "e"])).toEqual({ shown: ["a", "b", "c"], more: ["d", "e"] });
  });
});

describe("the request form", () => {
  const d = { ...emptyDraft("ic", "sus"), title: "Rod end ", quantity: "1,200", unit: "9.84", extra: "6.50", vendor: "Aurora" };
  it("adds up, and refuses before it is sent", () => {
    expect(draftTotal(d)).toBe(1200 * 984 + 650);
    expect(draftTotal({ ...d, unit: "" })).toBeNull();
    expect(draftProblem(d)).toBeNull();
    expect(draftProblem({ ...d, title: " " })!.field).toBe("title");
    expect(draftProblem({ ...d, quantity: "-1" })!.field).toBe("quantity");
    expect(draftProblem({ ...d, unit: "abc" })!.field).toBe("unit");
    expect(draftProblem({ ...d, team: null })!.field).toBe("team");
    expect(rowOfDraft(d, [])).toMatchObject({ title: "Rod end", quantity: 1200, unit_price_cents: 984, tax_shipping_cents: 650 });
  });
  it("sends only what changed", () => {
    const i = item("a", { vendor: "Aurora", unit_price_cents: 984, quantity: 12 });
    const base = { ...emptyDraft("ic", "sus"), title: "Part a", quantity: "12", unit: "9.84", vendor: "Aurora" };
    expect(draftOf(i)).toMatchObject({ title: "Part a", quantity: "12", unit: "9.84", vendor: "Aurora" });
    expect(patchOfDraft(base, base, [])).toEqual({});
    expect(patchOfDraft(base, { ...base, unit: "10", vendor: "" }, [])).toEqual({ unit_price_cents: 1000, vendor: "" });
  });
  it("says who a request goes to before it is sent", () => {
    expect(approversText(1)).toBe("One exec must approve. Every exec is told.");
    expect(approversText(3)).toBe("3 execs must approve. Every exec is told.");
  });
});

describe("requests and their words", () => {
  it("puts what needs this person first, and only if they can act", () => {
    const xs = [item("a", { status: "DELIVERED" }), item("b", { status: "DENIED" }), item("c", { status: "PLANNED" }), item("d", { status: "RECEIVED" })];
    expect(requestGroups(xs, "u1", new Set()).map((g) => [g.id, g.items.map((i) => i.id)])).toEqual([["you", ["a", "b"]], ["draft", ["c"]], ["done", ["d"]]]);
    expect(requestGroups(xs, "u1", new Set(["b"]), () => false).map((g) => g.id)).toEqual(["draft", "way", "declined", "done"]);
  });
  it("reads the history out", () => {
    const e = (p: Partial<ItemEvent>) => ({ field: "", old_value: null, new_value: null, ...p }) as ItemEvent;
    expect(eventText(e({ field: "approval", new_value: "deny Too dear" }))).toBe("Declined: Too dear");
    expect(eventText(e({ field: "unit_price_cents", old_value: "984", new_value: "1000" }))).toBe("Each, $9.84 to $10.00");
    expect(eventText(e({ field: "vendor", old_value: "", new_value: "ARP" }))).toBe("Vendor, nothing to ARP");
    expect(eventText(e({ field: "shipped_at", new_value: "x" }))).toBeNull();
  });
  it("money in words", () => {
    expect(leftWords(-5)).toBe("$0.05 over");
    expect(roundMoney(-1234567)).toBe("-$12,346");
    expect(signedMoney(100)).toBe("+$1.00");
  });
});

describe("undo of a status", () => {
  const a = { caps: caps(["purchasing.approve", "purchasing.override"]) };
  it("is there when the server would take it and nobody is told", () => {
    expect(undoStatus(a, [item("a", { status: "SHIPPED" }), item("b", { status: "SHIPPED" })], "RECEIVED")).toBe("SHIPPED");
  });
  it("is not there when they differed, when it would tell people, or for a requester", () => {
    expect(undoStatus(a, [item("a", { status: "SHIPPED" }), item("b", { status: "ORDERED" })], "RECEIVED")).toBeNull();
    expect(undoStatus(a, [item("a", { status: "DELIVERED" })], "RECEIVED")).toBeNull();
    expect(undoStatus({ caps: caps([], { sus: ["purchasing.request"] }) }, [item("a", { status: "DELIVERED" })], "RECEIVED")).toBeNull();
  });
  it("what reaches people opens a line", () => {
    for (const s of ["READY", "DELIVERED", "DENIED", "CANCELLED"] as const) expect(needsLine({ caps: caps(["purchasing.approve"]) }, [item("a", { status: "ORDERED" })], s)).toBe(true);
    expect(needsLine({ caps: caps(["purchasing.approve"]) }, [item("a", { status: "ORDERED" })], "RECEIVED")).toBe(false);
  });
});

describe("the season drawing", () => {
  it("keeps one scale and never runs off the page", () => {
    const lines = Array.from({ length: 14 }, (_, i) => line({ budget_line_id: `b${i}`, name: `L${i}`, budget_cents: (i + 1) * 100000 }));
    const L = flowLayout(900, 420, [{ name: "Sponsorship", cents: 4000000 }], lines)!;
    const given = lines.reduce((s, b) => s + b.budget_cents, 0);
    expect(L.left.map((n) => n.name)).toEqual(["Sponsorship", "Not in yet"]);
    for (const n of L.right) { expect(n.h).toBeCloseTo(n.cents * L.k, 6); expect(n.y).toBeGreaterThanOrEqual(-1); expect(n.y + n.h).toBeLessThanOrEqual(421); }
    expect(L.hub.h).toBeCloseTo(given * L.k, 6);
    const free = flowLayout(900, 420, [{ name: "S", cents: given + 500 }], lines)!;
    expect(free.right.at(-1)!.line).toBeNull();
    expect(flowLayout(900, 420, [], [])).toBeNull();
    expect(flowLayout(200, 420, [{ name: "S", cents: 5 }], lines)).toBeNull();
  });
  it("puts the smallest incomes together", () => {
    const t = (category: string, amount_cents: number, p = {}) => ({ kind: "deposit", status: "posted", date: "2026-09-01", category, amount_cents, ...p }) as never;
    const xs = incomeBy([t("A", 5), t("B", 4), t("C", 3), t("D", 2), t("A", 1), t("X", 99, { status: "expected" }), t("Y", 99, { date: "2025-01-01" })], "2026-07-01", "2027-06-01", 3);
    expect(xs).toEqual([{ name: "A", cents: 6 }, { name: "B", cents: 4 }, { name: "2 more", cents: 5 }]);
  });
});
