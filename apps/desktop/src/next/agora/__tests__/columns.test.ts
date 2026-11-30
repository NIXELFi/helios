import { describe, expect, it } from "vitest";
import type { Item } from "../../../modules/purchasing/lib/api";
import { drawnColumns, saysNothing, sheetColumns } from "../sheet/columns";

const part = (id: string, p: Partial<Item> = {}): Item => ({ id, code: id, title: `Part ${id}`, status: "READY", priority: "Medium", funding_source: "Season budget", vendor: "ARP", part_number: "", product_url: "", quantity: 1, unit_price_cents: 100, tax_shipping_cents: null, total_estimate_cents: null, actual_total_cents: null, notes: "", justification: "", needed_by: null, item_allocations: [], ...p } as unknown as Item);

describe("the columns of All parts", () => {
  it("leaves out what is empty or the same everywhere, never what a part is", () => {
    const xs = [part("a"), part("b", { vendor: "Mouser" }), part("c", { priority: "HIGH" })];
    const out = saysNothing(xs);
    expect(out).toContain("funding_source");
    expect(out).toContain("product_url");
    expect(out).not.toContain("vendor");
    expect(out).not.toContain("priority");
    for (const k of ["title", "status", "quantity", "unit_price_cents", "total"]) expect(out).not.toContain(k);
    expect(saysNothing(xs.slice(0, 2))).toEqual([]);
  });
  it("draws Status after the item, and pastes in the sheet's own order", () => {
    expect(drawnColumns(["funding_source"]).map((c) => c.key).slice(0, 3)).toEqual(["title", "status", "quantity"]);
    expect(drawnColumns(["status"]).map((c) => c.key)).not.toContain("status");
    const sheet = sheetColumns([]).map((c) => c.key);
    expect(sheet.slice(0, 4)).toEqual(["title", "quantity", "unit_price_cents", "tax_shipping_cents"]);
    expect(sheet.indexOf("status")).toBeGreaterThan(sheet.indexOf("product_url"));
  });
});
