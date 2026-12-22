import { describe, expect, it } from "vitest";
import { fetchBudgetDetail, type BudgetShare } from "../api";

/** The API: answers in the order asked for, at most 1000 rows at a time, and ties in any order it likes. */
function api(rows: BudgetShare[]) {
  let turn = 0;
  const rpc = () => {
    const keys: string[] = [];
    const answer = (from: number, to: number) => {
      const mixed = [...rows.slice(turn), ...rows.slice(0, turn)];
      turn = (turn + 700) % rows.length;
      const by = (r: BudgetShare, k: string) => String((r as unknown as Record<string, unknown>)[k] ?? "\uffff");
      mixed.sort((a, b) => { for (const k of keys) { const c = by(a, k) < by(b, k) ? -1 : by(a, k) > by(b, k) ? 1 : 0; if (c) return c; } return 0; });
      return { data: mixed.slice(from, Math.min(to + 1, from + 1000)), error: null };
    };
    const q = { order: (k: string) => { keys.push(k); return q; }, range: async (a: number, b: number) => answer(a, b), then: (ok: (v: unknown) => unknown) => Promise.resolve(answer(0, 999)).then(ok) };
    return q;
  };
  return { schema: () => ({ rpc }) } as never;
}
const share = (k: number, p: Partial<BudgetShare> = {}): BudgetShare => ({ bucket: "spent", source: "part", ref: `SDM-${k}`, on_date: "2026-11-02", label: "x", cents: k, txn_id: null, item_id: `i${k}`, ...p });

describe("what is in a budget", () => {
  it("is all there past a thousand rows, each once", async () => {
    const all = Array.from({ length: 1500 }, (_, k) => share(k));
    const got = await fetchBudgetDetail(api(all), "ic", ["fab"]);
    expect(got).toHaveLength(1500);
    expect(new Set(got.map((r) => r.ref)).size).toBe(1500);
  });
  it("keeps the order: spent, on order, on the list, the newest first and no date last", async () => {
    const rows = [share(1, { bucket: "planned", on_date: null }), share(2, { on_date: null }), share(3, { on_date: "2026-11-01" }), share(4, { bucket: "committed" }), share(5, { on_date: "2026-11-09" })];
    expect((await fetchBudgetDetail(api(rows), "ic", ["fab"])).map((r) => r.cents)).toEqual([5, 3, 2, 4, 1]);
  });
});
