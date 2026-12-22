import { describe, expect, it } from "vitest";
import { cornersOf, loadsAt, type CarAnswer, type CarModel, type Four } from "./corners";
import { damageAt, noLoads, type BarLink } from "./fatigue";
import type { Corners, Pot } from "./types";
import type { CountedRun } from "./compute";

const ans = (load_n: Four, damper_mm: Four, link_n: [number, number] = [0, 0], roll_deg = 0): CarAnswer => ({ load_n, damper_mm, link_n, roll_deg });
const part = { springs: 1, bar: 1, links: 1, wheels: 1, total: 4 };
const model: CarModel = {
  still_n: [600, 600, 700, 700],
  left: ans([-300, 300, -300, 300], [-5, 5, -4, 4], [100, 200], 0.7), forward: ans([-200, -200, 200, 200], [-4, -4, 4, 4]), air: ans([250, 250, 250, 250], [6, 6, 5, 5]),
  transfer: [part, part], bars: [{ on: true, known: true, blades: [2, 3], n_per_mm: 10 }, { on: true, known: true, blades: [5, 6], n_per_mm: 25 }], held_nm: 600, spring_nm_per_mm: [25, 25], spring_n_per_mm: [36, 36, 40, 40], spring_still_n: [500, 500, 550, 550],
};
const pot = (lat: number, long: number, aero: number): Pot => ({ lat, long, aero, fits: 0.95 });
const corners = (o: Partial<Corners> = {}): Corners => ({
  time: [[0, 0, 100, 400], [15, 0, 4, 100], [-10, 0, 3, 100], [0, -12, 2, 400], [29, 0, 0.1, 100]],
  pots: [pot(-6, -5, 2), pot(6, -5, 2), pot(-6, 5, 3), pot(6, 5, 3)], frontSwapped: false, gyro: { perG: 1, fits: 0.8 }, fitS: 100, ...o,
});
const run = (c: Corners | null, o: Partial<CountedRun> = {}) => ({ run: { metrics: { corners: c } }, km: 1, counted: true, ...o }) as unknown as CountedRun;

describe("corner loads", () => {
  it("adds g and air onto what the tire stands on", () => {
    expect(loadsAt(model, 1, 0, 400)).toEqual([550, 1150, 650, 1250]);
  });
  it("gives a lifted tire's load to the one beside it", () => {
    const w = loadsAt(model, 3, 0, 0);
    expect(w[0]).toBe(0);
    expect(w[0] + w[1]).toBe(1200);
  });
  it("takes the most a tire held for half a second, not a single bump", () => {
    const c = cornersOf([run(corners())], model)!;
    expect(c.most_left_g).toBeCloseTo(1.5);
    expect(c.most_right_g).toBeCloseTo(1);
    expect(c.most_brake_g).toBeCloseTo(1.2);
    expect(c.most_n![1]).toBeCloseTo(600 + 450 + 62.5);
    expect(c.most_n![3]).toBeCloseTo(700 + 450 + 62.5);
    expect(c.least_n![0]).toBeCloseTo(600 - 450 + 62.5);
  });
  it("sets the setup's answer beside the dampers' and the gyro's", () => {
    const c = cornersOf([run(corners())], model)!;
    const by = Object.fromEntries(c.checks.map((x) => [x.key, [x.car, x.model]]));
    expect(by).toEqual({ rollFront: [12, 10], rollRear: [12, 8], dive: [5, 4], squat: [5, 4], sinkFront: [2, 6], sinkRear: [3, 5], body: [1, 0.7] });
    expect(c.link_n).toEqual([150, 300]);
    expect(c.link_car_n[0]).toBeCloseTo(180);
    expect(c.link_car_n[1]).toBeCloseTo(450);
    expect(c.springs_share).toBeCloseTo(1);
  });
  it("still reports the car without a setup sheet, and nothing without a log", () => {
    const c = cornersOf([run(corners())], null)!;
    expect(c.most_n).toBeNull();
    expect(c.link_n).toEqual([null, null]);
    expect(c.checks.every((x) => x.model == null)).toBe(true);
    expect(cornersOf([run(null), run(corners(), { counted: false })], model)).toBeNull();
    expect(cornersOf([run(corners({ pots: null, gyro: null }))], model)!.checks).toEqual([]);
  });
  it("weighs runs by how long they drove", () => {
    const quiet = corners({ pots: [pot(-3, -5, 2), pot(3, -5, 2), pot(-6, 5, 3), pot(6, 5, 3)], fitS: 300 });
    expect(cornersOf([run(corners()), run(quiet)], model)!.checks[0]!.car).toBeCloseTo(7.5);
  });
});
it("a blade's stress follows the force both blades set and its own setting", () => {
  const p = { name: "Root", roll_mpa_per_mm: [40], link_mpa_per_n: [2, 1.9, 1.8, 1.7, 1.6, 1.5, 1.4] };
  const curve: [number, number][] = [[1e3, 400], [1e6, 200]];
  const l = { ...noLoads(), rollFront: Array(10).fill(0).concat(100) };
  const d = (side: "" | "left" | "right", link: BarLink | null, roll_per_g?: number) => damageAt(p, curve, l, { bar: "front", side, link, roll_per_g });
  const link: BarLink = { n_per_g: 200, n_per_mm: 20, blades: [2, 6] };
  expect(d("left", link)).toBeGreaterThan(d("right", link));
  expect(d("", link)).toBe(d("left", link));
  expect(d("left", { ...link, n_per_mm: 25 })).toBeGreaterThan(d("left", link));
  // Settings nobody wrote down take the worst of them; no sheet takes the damper figure.
  expect(d("right", { ...link, blades: null })).toBeGreaterThan(d("left", link));
  expect(d("left", null)).toBe(damageAt({ name: "Root", roll_mpa_per_mm: [40] }, curve, l, { bar: "front" }));
  // A car that rolls further per g does not put more force in the link for it.
  expect(d("left", link, 10)).toBeCloseTo(d("left", link), 12);
  expect(d("left", link, 14)).toBeLessThan(d("left", link));
});
