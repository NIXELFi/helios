import { describe, expect, it } from "vitest";
import { gapOf } from "../Lap";

const lap = (shiftAt: number, pace = 0.05) => {
  const distM: number[] = [], tS: number[] = [];
  let t = 0;
  for (let x = 0; x <= 400; x++) { if (x === shiftAt) t += 0.08; distM.push(x); tS.push(t); t += pace; }
  return { distM, tS };
};
describe("the time trace of two laps", () => {
  it("does not draw a shift three meters later as a gain and a loss", () => {
    const g = gapOf(lap(200), lap(203));
    expect(Math.max(...g.map((p) => Math.abs(p.y)))).toBeLessThan(1e-9);
  });
  it("keeps a step that lasts, and ends on the true difference", () => {
    const a = lap(200), b = lap(1000);
    const g = gapOf(a, b);
    expect(g[g.length - 1]!.y).toBeCloseTo(a.tS[400]! - b.tS[400]!, 9);
    expect(g.find((p) => p.x >= 100)!.y).toBeCloseTo(0, 9);
    expect(g.find((p) => p.x >= 300)!.y).toBeCloseTo(0.08, 9);
  });
  it("ends on the difference of the two lap times, also when the solver counts a shift across the line", () => {
    const a = lap(200), b = lap(1000);
    const g = gapOf(a, b, -0.334);
    expect(g[g.length - 1]).toEqual({ x: 400, y: -0.334 });
    expect(g.find((p) => p.x >= 300)!.y).toBeCloseTo(0.08, 9);
  });
});
