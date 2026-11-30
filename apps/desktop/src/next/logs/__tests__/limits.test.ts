import { describe, expect, it } from "vitest";
import { placeLimits } from "../plot";

describe("the names of the limits", () => {
  const trace = (left: number, right: number) => (x0: number) => [x0 < 100 ? left : right];
  it("stands on its own line, at the end the trace keeps away from", () => {
    expect(placeLimits([{ y: 40, w: 80 }], 600, 0, 100, 16, trace(42, 90))).toEqual([{ x: 514, y: 40, w: 80 }]);
    expect(placeLimits([{ y: 40, w: 80 }], 600, 0, 100, 16, trace(90, 42))).toEqual([{ x: 6, y: 40, w: 80 }]);
  });
  it("two limits close together stand at different ends, a third has no room", () => {
    const at = placeLimits([{ y: 40, w: 80 }, { y: 48, w: 80 }, { y: 44, w: 80 }], 600, 0, 100, 16, trace(90, 42));
    expect(at.map((a) => a?.x ?? null)).toEqual([6, 514, null]);
  });
  it("never leaves its pane", () => expect(placeLimits([{ y: 1, w: 80 }], 600, 0, 100, 16, () => [])[0]!.y).toBe(9));
});
