import { describe, expect, it } from "vitest";
import { allocate, extrasOf, parseOrderText, splitOrder } from "../orderText";

// Made-up orders, laid out the way the vendors' pages and emails come out.
const AMAZON = `Order Summary
Order placed March 3, 2026   Order # 111-0000000-0000001
Item(s) Subtotal: $50.00
Shipping & Handling: $4.99
Free Shipping: -$4.99
Total before tax: $50.00
Estimated tax to be collected: $4.05
Grand Total: $54.05`;

const MOUSER = `Web Order #: 12345678
Order Date: 04/10/2026
Merchandise Total
$120.00
Freight
$8.50
Tariff Charge
$3.10
Sales Tax
$9.72
Invoice Total
$141.32`;

describe("parseOrderText", () => {
  it("reads an Amazon order page, with free shipping cancelling the shipping", () => {
    const o = parseOrderText(AMAZON, ["Amazon", "Mouser"]);
    expect(o).toMatchObject({ orderId: "111-0000000-0000001", date: "2026-03-03", subtotal: 5000, shipping: 0, tax: 405, total: 5405 });
    expect(extrasOf(o)).toBe(405);
  });

  it("takes an amount from the next line when the label stands alone", () => {
    const o = parseOrderText(MOUSER, ["Amazon", "Mouser"]);
    expect(o).toMatchObject({ orderId: "12345678", date: "2026-04-10", subtotal: 12000, shipping: 850, fees: 310, tax: 972, total: 14132 });
    expect(o.vendor).toBeNull();   // the text never names the vendor
  });

  it("works out the total from the parts when the page has no total", () => {
    const o = parseOrderText("Subtotal $20.00\nShipping $5.00\nTax $2.00", []);
    expect(o.total).toBe(2700);
  });

  it("finds nothing in text that isn't an order", () => {
    const o = parseOrderText("Hi team, see you at the shop", []);
    expect([o.subtotal, o.total, o.tax, o.shipping]).toEqual([null, null, null, null]);
  });
});

describe("allocate", () => {
  it("splits by weight and adds up to the cent", () => {
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocate(1001, [200, 100])).toEqual([667, 334]);
    expect(allocate(-10, [1, 2])).toEqual([-3, -7]);
    expect(allocate(9, [0, 0, 0])).toEqual([3, 3, 3]);
  });
});

describe("splitOrder", () => {
  const order = { orderId: "A1", date: null, vendor: null, subtotal: 10000, shipping: 1000, tax: 810, fees: null, discount: null, total: 11810 };
  it("spreads shipping and tax over the whole cart by price", () => {
    const s = splitOrder([{ id: "a", price: 7500 }, { id: "b", price: 2500 }], order, "whole");
    expect(s).toEqual([{ id: "a", price: 7500, extra: 1358, total: 8858 }, { id: "b", price: 2500, extra: 452, total: 2952 }]);
    expect(s.reduce((t, x) => t + x.total, 0)).toBe(11810);
  });
  it("keeps the charged total when prices changed since the estimate", () => {
    const s = splitOrder([{ id: "a", price: 6000 }, { id: "b", price: 3000 }], order, "whole");
    expect(s.reduce((t, x) => t + x.total, 0)).toBe(11810);
  });
  it("a typed subtotal and tax are the total when the total is blank", () => {
    const s = splitOrder([{ id: "a", price: 6000 }, { id: "b", price: 3000 }], { ...order, shipping: null, tax: 800, total: null }, "whole");
    expect(s.reduce((t, x) => t + x.total, 0)).toBe(10800);
    expect(s.reduce((t, x) => t + x.extra, 0)).toBe(800);
  });
  it("without a subtotal each part keeps its own price", () => {
    const s = splitOrder([{ id: "a", price: 6000 }, { id: "b", price: 3000 }], { ...order, subtotal: null, shipping: null, tax: 900, total: null }, "whole");
    expect(s).toEqual([{ id: "a", price: 6000, extra: 600, total: 6600 }, { id: "b", price: 3000, extra: 300, total: 3300 }]);
  });
  it("gives parts only their fraction when the order had other things in it", () => {
    const s = splitOrder([{ id: "a", price: 2500 }], order, "share");
    expect(s).toEqual([{ id: "a", price: 2500, extra: 453, total: 2953 }]);
  });

  it("a dash between the label and the amount isn't a minus sign", () => {
    const o = parseOrderText("Subtotal - $20.00\nShipping - $5.00\nTax - $1.62\nTotal - $26.62", []);
    expect(o).toMatchObject({ subtotal: 2000, shipping: 500, tax: 162, total: 2662 });
  });

  it("ignores free-shipping banners and savings summaries on a cart page", () => {
    const o = parseOrderText(
      "Free shipping on orders over $35.00\nYou're $15.00 away from free shipping\nSubtotal $20.00\nYour Savings: $12.00\nShipping $5.99\nTax $1.62\nTotal $27.61", []);
    expect(o).toMatchObject({ subtotal: 2000, shipping: 599, tax: 162, discount: null, total: 2761 });
    // a real free-shipping credit still cancels the charge
    expect(parseOrderText("Subtotal $20.00\nShipping $5.99\nFree Shipping: -$5.99\nTotal $20.00", [])).toMatchObject({ shipping: 0, total: 2000 });
  });

  it("reads a total that mentions tax as the total, and the tax as the tax", () => {
    expect(parseOrderText("Subtotal $100.00\nShipping $10.00\nTotal (incl. tax) $118.10", [])).toMatchObject({ tax: null, total: 11810 });
    expect(parseOrderText("Subtotal $100.00\nTotal tax $8.10\nEstimated total $108.10", [])).toMatchObject({ tax: 810, total: 10810 });
  });
});
