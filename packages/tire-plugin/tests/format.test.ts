import { describe, expect, it } from "vitest";
import { errorText, r2Text } from "../src/lib/format";

describe("fit quality text", () => {
  it("R² never rounds up to a perfect 1", () => {
    expect([0.99996, 1, 0.9641, 0.5, -0.2, NaN].map(r2Text)).toEqual(["0.9999", "1", "0.9641", "0.5", "-0.2", "—"]);
  });
  it("errors carry the unit of what was fitted", () => {
    expect(errorText(162.4, 14.21, "FY")).toBe("162 → 14.2 N");
    expect(errorText(3.2, 0.41, "MZ")).toBe("3.2 → 0.41 N·m");
  });
});
