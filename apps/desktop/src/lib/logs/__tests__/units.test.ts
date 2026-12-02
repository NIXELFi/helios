import { describe, expect, it } from "vitest";
import { ChannelStore, RateGroup } from "@helios/store";
import { parseFileHead, runFacts } from "../file-head";
import { applySourceUnits, converter, plainUnit, sameUnit } from "../source-units";
import { meta } from "../../../next/logs/__tests__/synthetic";

const MOTEC = `"Format","MoTeC CSV File",,,"Workbook",""
"Venue","North Lot",,,"Vehicle","SDM27"
"Log Date","21/11/2026",,,"Driver","Sam Whitlock"
"Log Time","14:05:09"

"Time","Ground Speed","Oil Pressure","Oil Pressure","Mode"
"s","km/h","psi","bar",""

"0.000","36","40","2","1"
`;

describe("the head of a file", () => {
  it("reads the units a MoTeC export states, and its facts", () => {
    const h = parseFileHead(MOTEC);
    expect(h.kind).toBe("motec");
    expect([...h.units]).toEqual([["Time", "s"], ["Ground Speed", "km/h"], ["Oil Pressure", "psi"], ["Oil Pressure_1", "bar"]]);
    const f = runFacts(h);
    expect(f.venue).toBe("North Lot");
    expect(f.driver).toBe("Sam Whitlock");
    expect(f.date?.getDate()).toBe(21);
    expect(f.date?.getMonth()).toBe(10);
    expect(f.date?.getHours()).toBe(14);
  });
  it("reads a Link export", () => {
    const h = parseFileHead(`"Name","ECU Internal Datalog - 2026-05-03 13;33;03"\n"Time","Engine Speed"\n"s","rpm"\n\n"0","1000"\n`);
    expect(h.kind).toBe("link");
    expect(h.units.get("Engine Speed")).toBe("rpm");
    expect(runFacts(h).date?.getFullYear()).toBe(2026);
  });
  it("claims nothing for a plain file", () => {
    const h = parseFileHead("Time,Speed\n0,1\n0.1,2\n");
    expect(h.units.size).toBe(0);
    expect(runFacts(h)).toEqual({ date: undefined, venue: undefined, event: undefined, driver: undefined, car: undefined, session: undefined, comment: undefined });
  });
});

describe("units", () => {
  const store = () => {
    const s = new ChannelStore();
    s.addRateGroup(
      RateGroup.fromColumns({ id: "g", nominalRateHz: 10, time: BigInt64Array.from([0n, 1n]), columns: new Map([["gps.speed", Float64Array.from([36, 36])], ["engine.oil_pressure", Float64Array.from([40, 40])], ["engine.rpm", Float64Array.from([1, 1])]]) }),
      [meta("gps.speed", "m/s", { source_header: "Ground Speed", source_units: undefined }), meta("engine.oil_pressure", "kPa", { source_header: "Oil Pressure", source_units: undefined, warn: 200, alarm: 100 }), meta("engine.rpm", "rpm", { source_header: "Engine Speed", source_units: undefined, warn: 13500 })],
    );
    return s;
  };
  it("are named as the file names them, and the numbers are left alone (N2)", () => {
    const s = store();
    applySourceUnits(s, parseFileHead(MOTEC));
    expect(s.get("gps.speed")!.units).toBe("km/h");
    expect(s.column("gps.speed")!.values[0]).toBe(36);
    const oil = s.get("engine.oil_pressure")!;
    expect(oil.units).toBe("psi");
    expect(oil.warn).toBeCloseTo(29.0, 1);
    expect(s.get("engine.rpm")!.source_units).toBeUndefined();
  });
  it("stay unconfirmed without a head", () => {
    const s = store();
    applySourceUnits(s, null);
    expect(s.get("gps.speed")!.source_units).toBeUndefined();
  });
  it("convert, or say they cannot", () => {
    expect(converter("psi", "kPa")!(29.0075)).toBeCloseTo(200, 1);
    expect(converter("F", "C")!(212)).toBeCloseTo(100, 6);
    expect(converter("C", "F")!(100)).toBeCloseTo(212, 6);
    expect(converter("psi", "rpm")).toBeNull();
    expect(sameUnit("kph", "km/h")).toBe(true);
    expect(sameUnit("\u00b0C", "C")).toBe(true);
    expect(plainUnit("\u00b0 BTDC")).toBe("deg BTDC");
    expect(plainUnit("\u00b0C")).toBe("C");
  });
});
