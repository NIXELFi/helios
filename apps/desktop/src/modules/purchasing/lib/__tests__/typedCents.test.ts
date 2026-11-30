import { describe, expect, it } from "vitest";
import { typedCents } from "../money";

describe("typedCents", () => {
  it.each([["$1,234.56", 123456], ["12.5", 1250], ["(3.00)", -300], ["-$5", -500], ["5.00-", -500], ["USD 9.26", 926], ["2.57CR", -257], ["12.50 ea", 1250], ["1,234", 123400], [".5", 50], ["$ 12", 1200]])("reads %s", (t, c) => expect(typedCents(t)).toBe(c));
  it.each(["1,5", "1.234,50", "12abc", "1e3", "1,23,456", "", "$", ".", "12.5.1", "abc"])("asks about %s", (t) => expect(typedCents(t)).toBeNull());
});
