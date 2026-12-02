import { describe, expect, it } from "vitest";
import { moves, pinRow, refill } from "../useHeldGroups";
import type { Row, RowGroup } from "../rows";

const row = (id: string, v = 1) => ({ kind: "file", id, name: id, v }) as unknown as Row;
const g = (id: string, ...ids: string[]): RowGroup => ({ id, title: id, items: ids.map((x) => row(x)) });
const shape = (...gs: RowGroup[]) => ({ key: "k", groups: gs.map((x) => ({ id: x.id, title: x.title, ids: x.items.map((r) => r.id) })) });

describe("held groups", () => {
  it("counts rows that changed group, came, or left", () => {
    expect(moves(shape(g("a", "1", "2"), g("b", "3")), shape(g("a", "1"), g("b", "2", "3")))).toBe(1);
    expect(moves(shape(g("a", "1")), shape(g("a", "1", "2")))).toBe(1);
    expect(moves(shape(g("a", "1", "2")), shape(g("a", "1")))).toBe(1);
    expect(moves(shape(g("a", "1")), shape(g("a", "1")))).toBe(0);
  });
  it("keeps the old order with the new facts", () => {
    const live: RowGroup[] = [{ id: "a", title: "a", items: [] }, { id: "b", title: "b", items: [row("2", 9), row("1", 9), row("new", 9)] }];
    const out = refill(shape(g("a", "1", "gone"), g("b", "2")), live);
    expect(out.map((x) => [x.id, x.items.map((r) => r.id)])).toEqual([["a", ["1"]], ["b", ["2"]]]);
    expect((out[0]!.items[0] as unknown as { v: number }).v).toBe(9);
  });
  it("what was picked stays where it was picked", () => {
    const out = pinRow([g("yours", "x"), g("current", "1", "2")], "x", { id: "current", title: "current", index: 1 });
    expect(out.map((x) => [x.id, x.items.map((r) => r.id)])).toEqual([["current", ["1", "x", "2"]]]);
  });
  it("its group comes back if it was the only one in it", () => {
    const out = pinRow([g("yours", "x")], "x", { id: "current", title: "Current", index: 0 });
    expect(out.map((x) => x.id)).toEqual(["current"]);
  });
});
