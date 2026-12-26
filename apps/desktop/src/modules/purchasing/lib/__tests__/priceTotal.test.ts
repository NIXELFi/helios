import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { Item } from "../api";
import { patchBack, totalBy, withTotal } from "../partCells";

// The same table the migration is held to (infra/pdm-supabase/tests/agora-money.harness.mjs).
interface Case { name: string; from: { quantity: number | null; unit: number | null; tax: number | null; total: number | null }; patch: Record<string, unknown>; total: number | null }
const cases = JSON.parse(readFileSync(resolve(process.cwd(), "../../infra/pdm-supabase/tests/price-total.fixture.json"), "utf8")) as Case[];
const part = (f: Case["from"]) => ({ id: "a", quantity: f.quantity, unit_price_cents: f.unit, tax_shipping_cents: f.tax, total_estimate_cents: f.total, notes: "" }) as Item;
/** What a server that still keeps the old total leaves behind. */
const oldServer = (i: Item, p: Record<string, unknown>): number | null => {
  if ("total_estimate_cents" in p) return p.total_estimate_cents as number | null;
  const at = { ...i, ...p } as Item;
  return ["quantity", "unit_price_cents", "tax_shipping_cents"].some((k) => k in p) && at.quantity !== null && at.unit_price_cents !== null
    ? Math.round(at.quantity * at.unit_price_cents) + (at.tax_shipping_cents ?? 0) : i.total_estimate_cents;
};

describe("the total that goes with a price", () => {
  it.each(cases)("$name", (c) => {
    const i = part(c.from), sent = withTotal(i, c.patch);
    expect({ total_estimate_cents: i.total_estimate_cents, ...totalBy(i, c.patch), ...("total_estimate_cents" in c.patch ? c.patch : {}) }.total_estimate_cents).toBe(c.total);
    expect(oldServer(i, sent)).toBe(c.total);
    // and Undo puts back what was there
    const back = patchBack(i, sent);
    expect({ ...i, ...sent, ...totalBy(i, sent), ...back }).toMatchObject({ quantity: i.quantity, unit_price_cents: i.unit_price_cents, tax_shipping_cents: i.tax_shipping_cents, total_estimate_cents: i.total_estimate_cents });
  });
  it("adds nothing to a change that needs nothing", () => {
    const p = { unit_price_cents: 700 };
    expect(withTotal(part({ quantity: 2, unit: 500, tax: null, total: 1000 }), p)).toBe(p);
  });
});
