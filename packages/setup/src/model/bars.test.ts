import { expect, it } from "vitest";
import { makeSetup } from "./factory";
import { barsOf, setupToRideRollInputs } from "./setupCalc";
it("a setup sheet says which roll bars were on, or says nothing", () => {
  const s = makeSetup("car");
  expect(barsOf(s)).toEqual({ front: { on: null, blade: null }, rear: { on: null, blade: null } });
  expect(setupToRideRollInputs(s).frontArbConnected).toBe(true);
  s.chassis.arb_front = "disconnected"; s.chassis.arb_rear = "connected"; s.corners.rl.arb_setting = 3; s.corners.rr.arb_setting = 5;
  expect(barsOf(s)).toEqual({ front: { on: false, blade: null }, rear: { on: true, blade: 4 } });
  expect(setupToRideRollInputs(s)).toMatchObject({ frontArbConnected: false, rearArbConnected: true });
  // Saved before the question was asked.
  delete s.chassis.arb_front;
  expect(barsOf(s).front.on).toBeNull();
});
