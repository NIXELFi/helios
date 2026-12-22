import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Item } from "../api";

const api = vi.hoisted(() => ({ recordOrderLines: vi.fn(async () => {}), updateItem: vi.fn(async () => ({})) }));
vi.mock("../api", async (orig) => ({ ...(await orig<object>()), ...api }));
import { useOrderSplit } from "../orderSplit";

const part = (id: string, unit: number) => ({ id, code: id, title: id, status: "APPROVED", quantity: 1, unit_price_cents: unit, tax_shipping_cents: null, total_estimate_cents: unit, actual_total_cents: null, vendor_order_id: null, ordered_at: null, payment_method: "" }) as unknown as Item;
const open = () => renderHook(() => useOrderSplit({ client: {} as never, items: [part("a", 6000), part("b", 3000)], canOrder: true, vendorNames: [], reload: async () => {}, say: () => {}, onClose: () => {} }));
const lines = () => (api.recordOrderLines.mock.calls[0] as unknown as [unknown, { actual_total_cents: number }[], string, string, string, number | null]);
beforeEach(() => { api.recordOrderLines.mockClear(); api.updateItem.mockClear(); });

describe("an order typed in without its total", () => {
  it("spreads the typed subtotal and tax, and sends their sum to be checked", async () => {
    const h = open();
    act(() => h.result.current.setF((f) => ({ ...f, orderId: "A-1", subtotal: "100", tax: "8", total: "" })));
    await act(async () => { await h.result.current.save(); });
    expect(lines()[1].reduce((n, l) => n + l.actual_total_cents, 0)).toBe(10800);
    expect(lines()[5]).toBe(10800);
  });
  it("only spread on the estimates, each part keeps its price", async () => {
    const h = open();
    act(() => { h.result.current.setAsOrder(false); h.result.current.setF((f) => ({ ...f, subtotal: "85", tax: "9" })); });
    await act(async () => { await h.result.current.save(); });
    expect(api.updateItem.mock.calls.map((c) => (c as unknown[])[2])).toEqual([{ tax_shipping_cents: 600, total_estimate_cents: 6600 }, { tax_shipping_cents: 300, total_estimate_cents: 3300 }]);
  });
});
