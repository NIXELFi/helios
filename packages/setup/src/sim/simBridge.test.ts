import { describe, expect, it } from "vitest";
import { makeSetup } from "../model/factory";
import type { Setup } from "../model/types";
import { applySimSetup, bestMatch, diffAgainst, fmtLap, simValues } from "./simBridge";

function setupWith(bias: number, fd: number, toeF: number, camF: number): Setup {
  const s = makeSetup("veh");
  return {
    ...s,
    brakes: { ...s.brakes, balance_pct_front: bias },
    drivetrain: { ...s.drivetrain, final_drive: fd, diff_preload_nm: 30 },
    corners: {
      ...s.corners,
      fl: { ...s.corners.fl, toe_deg: toeF, camber_deg: camF },
      fr: { ...s.corners.fr, toe_deg: toeF, camber_deg: camF },
    },
  };
}

const SIM = {
  "roll.rsdFront": 0.55, brakeBiasFront: 0.62, "diff.preloadNm": 30, "diff.powerLock": 0.4,
  finalDrive: 3.692, "dt.toeInFrontDeg": -0.1, "dt.staticCamberFrontDeg": 2.5, "dt.ackermann": 0.3,
};

describe("simBridge", () => {
  it("formats lap times", () => {
    expect(fmtLap(4.9123)).toBe("4.912");
    expect(fmtLap(62.3456)).toBe("1:02.346");
    expect(fmtLap(null)).toBe("—");
  });

  it("drops alignment params on the bicycle model", () => {
    expect(simValues(SIM, 2).some((x) => x.p.key.startsWith("dt."))).toBe(false);
    expect(simValues(SIM, 3).some((x) => x.p.key === "dt.toeInFrontDeg")).toBe(true);
  });

  it("compares camber given as a magnitude as negative camber", () => {
    const d = diffAgainst(SIM, 3, setupWith(62, 3.692, -0.1, -2.5), undefined);
    expect(d.find((x) => x.p.key === "dt.staticCamberFrontDeg")?.match).toBe(true);
    // No ride/roll result → RSD has nothing to compare against.
    expect(d.find((x) => x.p.key === "roll.rsdFront")?.match).toBeNull();
  });

  it("suggests the setup the run was driven on", () => {
    const a = setupWith(58, 3.9, 0, -2.0);
    const b = setupWith(62, 3.692, -0.1, -2.5);
    const m = bestMatch(SIM, 3, [a, b], new Map());
    expect(m?.setup.id).toBe(b.id);
    expect(m?.matched).toBe(m?.compared);
  });

  it("writes writable sim values and reports the rest", () => {
    const { setup, applied, skipped } = applySimSetup(setupWith(50, 4, 0, -1), SIM, 3);
    expect(setup.brakes.balance_pct_front).toBe(62);
    expect(setup.drivetrain.final_drive).toBe(3.692);
    expect(setup.corners.fr.toe_deg).toBe(-0.1);
    expect(setup.corners.fl.camber_deg).toBe(-2.5);
    expect(applied.map((p) => p.key)).toContain("finalDrive");
    expect(skipped.map((p) => p.key).sort()).toEqual(["diff.powerLock", "dt.ackermann", "roll.rsdFront"]);
  });
});
