import { describe, expect, it } from "vitest";
import { cornerModel } from "./corners";
import { makeSetup } from "./factory";
import { SDM26_BASELINE } from "./rideroll";
import type { Setup } from "./types";

const base = { ...SDM26_BASELINE, cgHeight: 10.4 };
const car = (o: { f?: number; r?: number; front?: [number, number] | null; rear?: [number, number] | null } = {}): Setup => {
  const s = makeSetup("car");
  const { f = 204, r = 228, front = [2, 2], rear = [5, 6] } = o;
  s.corners.fl.spring_lbs_in = s.corners.fr.spring_lbs_in = f;
  s.corners.rl.spring_lbs_in = s.corners.rr.spring_lbs_in = r;
  s.chassis.arb_front = front ? "connected" : "disconnected";
  s.chassis.arb_rear = rear ? "connected" : "disconnected";
  if (front) [s.corners.fl.arb_setting, s.corners.fr.arb_setting] = front;
  if (rear) [s.corners.rl.arb_setting, s.corners.rr.arb_setting] = rear;
  return s;
};
const MASS = 570 * 0.45359237, G = 9.80665;

describe("cornerModel", () => {
  it("moves exactly the weight the height, track and wheelbase call for", () => {
    const m = cornerModel(car(), base);
    const roll = (m.transfer[0].total * 47.5 + m.transfer[1].total * 47) * 0.0254;
    expect(roll).toBeCloseTo(MASS * G * 10.4 * 0.0254, 3);
    expect(m.forward.load_n[2] + m.forward.load_n[3]).toBeCloseTo((MASS * G * 10.4) / 60.125, 3);
    for (const a of [m.left, m.forward]) expect(a.load_n.reduce((x, y) => x + y)).toBeCloseTo(0, 6);
    expect(m.air.load_n.reduce((x, y) => x + y)).toBeCloseTo(0.5 * 3.66 * 11.4 * 0.3048 ** 2 * 0.0797 * 16.018463 * 400, 1);
    expect(m.air.load_n[0] / (m.air.load_n[0] + m.air.load_n[2])).toBeCloseTo(0.52, 4);
    expect(m.still_n[0]).toBeCloseTo((MASS * G * 0.485) / 2, 6);
  });
  it("gives each spring's own rate and standing load", () => {
    const m = cornerModel(car(), base);
    expect(m.spring_n_per_mm[0]).toBeCloseTo((204 * 4.4482216) / 25.4, 6);
    // What the spring holds, back at the wheel, is the corner less its own wheel.
    expect(m.spring_still_n[2] * base.rearMotionRatio).toBeCloseTo(m.still_n[2] - ((base.totalUnsprung - base.frontUnsprung) * 0.45359237 * G) / 2, 6);
  });
  it("splits each axle's share into springs, bar, links and wheels", () => {
    for (const t of cornerModel(car(), base).transfer) {
      expect(t.springs + t.bar + t.links + t.wheels).toBeCloseTo(t.total, 9);
      expect(Math.min(t.springs, t.bar, t.links, t.wheels)).toBeGreaterThan(0);
    }
  });
  it("lets one blade or spring change the load everywhere", () => {
    const a = cornerModel(car(), base), b = cornerModel(car({ rear: [7, 7] }), base), c = cornerModel(car({ f: 275 }), base);
    // A stiffer rear bar: more on the rear axle, less in the front bar, springs and tires.
    expect(b.transfer[1].total).toBeGreaterThan(a.transfer[1].total);
    expect(b.transfer[0].total).toBeLessThan(a.transfer[0].total);
    expect(b.left.link_n[0]).toBeLessThan(a.left.link_n[0]);
    expect(b.left.link_n[1]).toBeGreaterThan(a.left.link_n[1]);
    // Stiffer front springs take work off both bars.
    expect(c.left.link_n[0]).toBeLessThan(a.left.link_n[0]);
    expect(c.left.link_n[1]).toBeLessThan(a.left.link_n[1]);
  });
  it("counts one blade changed on its own, whichever side it is on", () => {
    const a = cornerModel(car(), base), l = cornerModel(car({ front: [3, 2] }), base), r = cornerModel(car({ front: [2, 3] }), base);
    expect(l.left.link_n[0]).toBeGreaterThan(a.left.link_n[0]);
    expect(l.left.link_n[0]).toBeCloseTo(r.left.link_n[0], 9);
  });
  it("gives a bar that is off nothing, and its force follows the dampers", () => {
    const m = cornerModel(car({ front: null }), base);
    expect(m.left.link_n[0]).toBe(0);
    expect(m.transfer[0].bar).toBe(0);
    expect(m.left.link_n[1]).toBeCloseTo(m.bars[1].n_per_mm * Math.abs(m.left.damper_mm[2] - m.left.damper_mm[3]), 6);
  });
  it("says when the sheet leaves a setting open, and uses the one asked for", () => {
    const s = car(); s.corners.rl.arb_setting = s.corners.rr.arb_setting = null;
    const soft = cornerModel(s, base, { rear: [1, 1] }), stiff = cornerModel(s, base, { rear: [7, 7] });
    expect(soft.bars[1].known).toBe(false);
    expect(soft.left.link_n[1]).toBeLessThan(stiff.left.link_n[1]);
    expect(cornerModel(car(), base, { rear: [1, 1] }).bars[1].blades).toEqual([5, 6]);
  });
  it("pushes the outside dampers in, the front ones in braking, and rolls toward the outside", () => {
    const m = cornerModel(car(), base);
    expect(m.left.damper_mm[1]).toBeGreaterThan(0);
    expect(m.left.damper_mm[0]).toBeCloseTo(-m.left.damper_mm[1], 6);
    expect(m.forward.damper_mm[0]).toBeLessThan(0);
    expect(m.forward.damper_mm[2]).toBeGreaterThan(0);
    expect(m.left.roll_deg).toBeGreaterThan(0.5);
    // With the springs alone, what they hold is the whole of what is held.
    const off = cornerModel(car({ front: null, rear: null }), base);
    const held = [0, 1].reduce((t, a) => t + off.spring_nm_per_mm[a]! * (off.left.damper_mm[2 * a + 1]! - off.left.damper_mm[2 * a]!), 0);
    expect(held).toBeCloseTo(off.held_nm, 3);
  });
});
