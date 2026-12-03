import { describe, it, expect } from "vitest";
import { autoAddSkipReason } from "../auto-add-ignore";

describe("autoAddSkipReason", () => {
  it("skips everything an installer unpacked beside itself (2026-12-02 MATLAB)", () => {
    const base = "Engine/Intake System/SDM27Intake/VRLI/V1";
    for (const rel of [
      `${base}/matlab_R2026b_Windows.exe`,
      `${base}/_temp_matlab_R2026b_Windows/bin/win64/libmwCEF.dll`,
      `${base}/_temp_matlab_R2026b_Windows/bin/win64/cef_locales/lv_NEUTER.pak`,
      `${base}/_temp_matlab_R2026b_Windows/bin/win64/cppms_cache_manifests/cefappimpl.bpf`,
      `${base}/_temp_matlab_R2026b_Windows/archives/readme.json`,
      `${base}/_temp_matlab_R2026b_Windows/license.rights`,
    ]) expect(autoAddSkipReason(rel), rel).not.toBeNull();
  });

  it("skips programs, half downloads and OS clutter anywhere", () => {
    for (const rel of [
      "setup.msi",
      "Suspension/x.STEP.f981885c-dd8f-482e-bdfc-4de7c1f74378.part",
      "Aero/wing.sldprt.crdownload",
      "Chassis/Thumbs.db",
      "Chassis/desktop.ini",
      "$RECYCLE.BIN/a.sldprt",
      "__MACOSX/Aero/._wing.sldprt",
      "tools/node_modules/x/index.js",
      "Aero/Shortcut to wing.lnk",
    ]) expect(autoAddSkipReason(rel), rel).not.toBeNull();
  });

  it("leaves a team's real work alone", () => {
    for (const rel of [
      "Chassis/frame.SLDPRT",
      "Chassis/frame.SLDASM",
      "Chassis/frame.SLDDRW",
      "Suspension/Kinematics/run.m",
      "Suspension/Tire Model/2356 Summary Tables.xlsx",
      "Engine/Intake System/Helios CFD — Engineering Report.pdf",
      "Aero/CFD/wing.step",
      "Aero/OptimumDynamics.zip",
      "Temp parts/bracket.sldprt", // a folder called Temp is somebody's choice
      "_Templates/A3.slddrt", // drawing templates, not an installer
      "Engine/_temperature/log.csv",
      "Drawings/_Template Parts/plate.sldprt",
      "Electronics/firmware.hex",
      "Engine/temperature log.csv",
      "README",
    ]) expect(autoAddSkipReason(rel), rel).toBeNull();
  });

  it("only looks at folders for folder rules, and at the last dot for extensions", () => {
    expect(autoAddSkipReason("Aero/_temp wing.sldprt")).toBeNull();
    expect(autoAddSkipReason("Aero/my.exe.notes.txt")).toBeNull();
    expect(autoAddSkipReason("Aero\\_temp_x\\wing.sldprt")).not.toBeNull();
    expect(autoAddSkipReason("Aero/_temp/wing.sldprt")).not.toBeNull();
    expect(autoAddSkipReason("Aero/_TEMP-1234/wing.sldprt")).not.toBeNull();
  });
});
