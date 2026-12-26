import { describe, it, expect } from "vitest";
import { parseTir, writeTir } from "../src";
import { synthModel } from "./fixtures";

describe(".tir I/O", () => {
  it("round-trips every variant exactly", () => {
    for (const v of ["mf52", "mf61", "mf62"] as const) {
      const m = synthModel(v);
      const back = parseTir(writeTir(m)).model;
      expect(back.variant).toBe(v);
      expect(back.coeffs).toEqual(m.coeffs);
    }
  });

  it("reads sections, quoted strings, $ and ! comments, and FITTYP", () => {
    const text = `[MDI_HEADER]
FILE_TYPE = 'tir'
[UNITS]
LENGTH = 'meter'
[MODEL]
FITTYP = 61 $ MF6.1
TYRESIDE = 'LEFT'
! a comment
[DIMENSION]
UNLOADED_RADIUS = 0.25
[VERTICAL]
FNOMIN = 1000 $ nominal
[LATERAL_COEFFICIENTS]
PDY1 = 2.1 $ peak $ still comment
[TURNSLIP_COEFFICIENTS]
PDXP1 = 0.4
`;
    const { model, warnings } = parseTir(text);
    expect(model.variant).toBe("mf61");
    expect(model.coeffs.FNOMIN).toBe(1000);
    expect(model.coeffs.PDY1).toBe(2.1);
    expect(model.strings.TYRESIDE).toBe("LEFT");
    expect(warnings).toEqual([]);
    // Unknown entries keep their section on write.
    expect(writeTir(model)).toMatch(/\[TURNSLIP_COEFFICIENTS\]\nPDXP1\s+= 0\.4/);
  });

  it("converts non-SI units for dimensional entries", () => {
    const text = `[UNITS]
LENGTH = 'mm'
FORCE = 'newton'
PRESSURE = 'kpa'
[MODEL]
FITTYP = 61
LONGVL = 11000
[DIMENSION]
UNLOADED_RADIUS = 260
[OPERATING_CONDITIONS]
NOMPRES = 83
[VERTICAL]
FNOMIN = 1100
VERTICAL_STIFFNESS = 120
`;
    const { model } = parseTir(text);
    expect(model.coeffs.UNLOADED_RADIUS).toBeCloseTo(0.26, 12);
    expect(model.coeffs.NOMPRES).toBeCloseTo(83000, 9);
    expect(model.coeffs.LONGVL).toBeCloseTo(11, 12);
    expect(model.coeffs.VERTICAL_STIFFNESS).toBeCloseTo(120000, 6);
  });

  it("detects MF5.2 from FITTYP 6 and PAC2002 from the format string", () => {
    expect(parseTir("[MODEL]\nFITTYP = 6\n").model.variant).toBe("mf52");
    expect(parseTir("[MODEL]\nPROPERTY_FILE_FORMAT = 'PAC2002'\n").model.variant).toBe("mf52");
  });

  it("rejects text with no entries", () => {
    expect(() => parseTir("hello world")).toThrow(/does not look like a \.tir/);
  });
});
