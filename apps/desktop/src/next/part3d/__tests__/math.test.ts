import { describe, expect, it } from "vitest";
import { fit, fromView, mix, rotation, screenBox, slerp, turn, turnAbout, upAxis, VIEWS, zoomAt, type Quat, type Vec3 } from "../math";

const ISO = [Math.SQRT1_2, -Math.sqrt(1 / 6), Math.sqrt(1 / 3), 0, Math.sqrt(2 / 3), Math.sqrt(1 / 3), -Math.SQRT1_2, -Math.sqrt(1 / 6), Math.sqrt(1 / 3)];
const box = Float32Array.from([0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 3, 1, 2, 3, 1, 2, 0, 1, 0, 3, 0, 2, 3]);
const same = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 6));

describe("camera", () => {
  it("keeps a saved view: columns right, up, toward", () => {
    const r = rotation(fromView(ISO));
    same(r, [ISO[0]!, ISO[3]!, ISO[6]!, ISO[1]!, ISO[4]!, ISO[7]!, ISO[2]!, ISO[5]!, ISO[8]!]);
    for (const q of Object.values(VIEWS)) {
      const m = rotation(q);
      same(rotation(fromView([m[0]!, m[3]!, m[6]!, m[1]!, m[4]!, m[7]!, m[2]!, m[5]!, m[8]!])), m);
    }
    // Front looks along z with y up; top looks down.
    same(rotation(VIEWS.front), [1, 0, 0, 0, 1, 0, 0, 0, 1]);
    same(rotation(VIEWS.top).slice(6), [0, 1, 0]);
    same(rotation(VIEWS.iso), rotation(fromView(ISO)));
  });

  it("finds which way is up", () => {
    expect(upAxis(fromView(ISO))).toEqual([0, 1, 0]);
    expect(upAxis(fromView([0, 0, 1, 1, 0, 0, 0, 1, 0]))).toEqual([0, 0, 1]);
    expect(upAxis(fromView([1, 0, 0, 0, -1, 0, 0, 0, -1]))).toEqual([0, -1, 0]);
  });

  it("turns like a turntable and stops at the poles", () => {
    const up: Vec3 = [0, 1, 0];
    let q: Quat = VIEWS.front;
    for (let i = 0; i < 300; i++) q = turn(q, up, 0.3, 0.2);
    const r = rotation(q);
    expect(r[4]!).toBeGreaterThan(0);
    expect(Math.abs(r[1]!)).toBeLessThan(1e-3); // no roll
    for (let i = 0; i < 300; i++) q = turn(q, up, 0, -0.2);
    expect(rotation(q)[4]!).toBeGreaterThan(0);
  });

  it("fits with clear space on each side", () => {
    const q = VIEWS.front;
    const c = fit(box, q, 400, 300, 20);
    expect(c.scale).toBeCloseTo(130, 6);
    const b = screenBox(box, q);
    const px = (x: number, y: number) => [200 + (x - c.x) * c.scale, 150 - (y - c.y) * c.scale];
    expect(px(b[0], b[3])[1]).toBeCloseTo(20, 4);
    const d = fit(box, q, 400, 300, [10, 20, 90, 20]);
    expect(150 - (b[1] - d.y) * d.scale).toBeCloseTo(210, 4);
    expect(150 - (b[3] - d.y) * d.scale).toBeCloseTo(10, 4);
    expect(Number.isFinite(fit(new Float32Array(0), q, 0, 0, 16).scale)).toBe(true);
  });

  it("zooms about the pointer", () => {
    const c = fit(box, VIEWS.front, 400, 300, 20);
    const under = (k: typeof c) => [k.x + 50 / k.scale, k.y - -30 / k.scale];
    const z = zoomAt(c, 2, 50, -30, 1, 1e6);
    expect(z.scale).toBeCloseTo(c.scale * 2);
    same(under(z), under(c));
    expect(zoomAt(c, 1e9, 0, 0, 1, 500).scale).toBe(500);
  });

  it("turns about the middle and mixes views", () => {
    const c = fit(box, VIEWS.front, 400, 300, 20);
    const t = turnAbout(c, VIEWS.right, [0.5, 1, 1.5]);
    const r = rotation(t.q);
    expect(r[0]! * 0.5 + r[1]! * 1 + r[2]! * 1.5 - t.x).toBeCloseTo(0.5 - c.x, 6);
    same(mix(c, t, 1).q, t.q);
    same(slerp([0, 0, 0, 1], [0, 0, 0, -1], 0.5), [0, 0, 0, 1]);
  });
});
