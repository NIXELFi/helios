import { beforeEach, describe, expect, it } from "vitest";
import { placeFile, recordOpened, rollDay } from "../data/local";
import { arriving, budgetLeft, mineMoved, toOrder, toVote } from "../data/agora";
import type { Item } from "../../../modules/purchasing/lib/api";
import type { PurchasingData } from "../../../modules/purchasing/lib/usePurchasing";

beforeEach(() => localStorage.clear());

describe("on this computer", () => {
  it("rolls the day once", () => {
    expect(rollDay(null, "2026-11-29")).toEqual({ day: "2026-11-29", prev: null });
    expect(rollDay({ day: "2026-11-27", prev: null }, "2026-11-29")).toEqual({ day: "2026-11-29", prev: "2026-11-27" });
    expect(rollDay({ day: "2026-11-29", prev: "2026-11-27" }, "2026-11-29")).toEqual({ day: "2026-11-29", prev: "2026-11-27" });
    expect(rollDay({} as never, "2026-11-29").prev).toBeNull();
  });
  it("finds the file in a place and keeps the newest first", () => {
    expect(placeFile({ kind: "file", fileId: "a" })).toBe("a");
    expect(placeFile({ kind: "folder", folderId: "x", file: "b" })).toBe("b");
    expect(placeFile({ kind: "yours" })).toBeNull();
    expect(placeFile(null)).toBeNull();
    recordOpened("u", "a");
    recordOpened("u", "b");
    recordOpened("u", "a");
    expect(JSON.parse(localStorage.getItem("helios.next.today.opened.u")!)).toEqual(["a", "b"]);
  });
});

const NOW = new Date(2026, 10, 29, 14);
const item = (o: Partial<Item> & Record<string, unknown>): Item => ({ id: "i", code: "SDM-1", title: "Rod end", status: "READY", requester_id: "theo", requester_name: "Theo", ready_at: "2026-11-27T10:00:00", vendor: null, needed_by: null, total_estimate_cents: 11808, actual_total_cents: null, est_delivery: null, item_allocations: [{ project_id: "p", subteam_id: "s", percent: 100 }], ...o }) as unknown as Item;
const data = (items: Item[], over: Partial<PurchasingData> = {}): PurchasingData => ({ items, approvals: [], subteams: [], projects: [], budgets: [], notifications: [], caps: null, vendors: [], carSubteams: [], views: [], ...over });

describe("purchasing on Today", () => {
  it("votes: ready and not voted by me, longest first", () => {
    const d = data([item({ id: "a", ready_at: "2026-11-28T10:00:00" }), item({ id: "b" }), item({ id: "c" }), item({ id: "x", status: "APPROVED" })], { approvals: [{ item_id: "c", user_id: "me", decision: "approve", note: "", at: "" }] });
    expect(toVote(d, "me", NOW).map((r) => r.id)).toEqual(["b", "a"]);
    expect(toOrder(d, NOW).map((r) => r.id)).toEqual(["x"]);
  });
  it("mine: declined with its words, arrived, arriving soon", () => {
    const d = data([item({ id: "a", status: "DENIED", denied_reason: "Use SDM26 stock" }), item({ id: "b", status: "DELIVERED", delivered_at: "2026-11-27T10:00:00" }), item({ id: "c", status: "SHIPPED", est_delivery: "2026-12-01" }), item({ id: "d", status: "SHIPPED", est_delivery: "2026-12-20" }), item({ id: "e", status: "DENIED", requester_id: "x" })]);
    expect(mineMoved(d, "theo", NOW).map((r) => r.facts.map((f) => f.text).join(", "))).toEqual(["Declined, Use SDM26 stock", "Arrived Friday", "Arrives Dec 1"]);
    expect(arriving(d, "theo", new Set(), NOW).map((r) => r.id)).toEqual(["c", "d"]);
  });
  it("a budget line only when one is mine", () => {
    const b = (id: string, spent: number) => ({ budget_line_id: id, project_id: "p", project_code: "", name: "Suspension", subteam_ids: ["s"], budget_cents: 200000, spent_cents: spent, committed_cents: 0, planned_cents: 0 });
    expect(budgetLeft(data([], { budgets: [b("1", 81580)] }), new Set(["s"]), "p")).toBe("Suspension has $1,184.20 left");
    expect(budgetLeft(data([], { budgets: [b("1", 200100)] }), new Set(["s"]), "p")).toBe("Suspension is $1.00 over");
    expect(budgetLeft(data([], { budgets: [b("1", 0), b("2", 0)] }), new Set(["s"]), "p")).toBeNull();
  });
});
