import { expect, it } from "vitest";
import { alsoCalled } from "../ChannelSearch";

it("finds a channel by what people call it", () => {
  expect(alsoCalled("engine.water_temp")).toMatch(/coolant.*ect/);
  expect(alsoCalled("engine.battery_voltage")).toContain("volts");
});
it("keeps the plate and the pedal apart", () => {
  expect(alsoCalled("engine.tps")).not.toMatch(/aps|pedal/);
  expect(alsoCalled("engine.aps")).not.toMatch(/tps|throttle/);
});
