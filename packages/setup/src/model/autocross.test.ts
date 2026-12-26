import { describe, expect, it } from "vitest";
import { buildTraced2026Map } from "../db/seed";
import { makeBlock, makeTrackMap } from "./factory";
import { validateAutocross } from "./autocross";
import { SWEEP_PARAMS, countConfigs, runStudy } from "./optimize";
import { SDM26_BASELINE } from "./rideroll";

const hairpins = (m: Parameters<typeof validateAutocross>[0]) => validateAutocross(m).find((c) => c.id === "hairpins")!;
describe("course rules", () => {
  it("does not call a slalom's weave a hairpin", () => {
    const line = { rotation_deg: 0, width_m: 5, y: 0 };
    const m = makeTrackMap("autocross", { start_line: { ...line, x: 0 }, finish_line: { ...line, x: 160 }, blocks: [makeBlock("slalom", 80, 0, { spacing_m: 9, cone_count: 5 })] });
    expect(hairpins(m).status).toBe("pass");
  });
  it("still finds a hairpin that is too tight", () => {
    const g = (x: number, y: number, r: number) => makeBlock("gate", x, y, { rotation_deg: r, width_m: 4 });
    const m = makeTrackMap("autocross", { track_width_m: 4, start_line: { x: 0, y: 0, rotation_deg: 0, width_m: 4 }, finish_line: { x: 0, y: 3, rotation_deg: 180, width_m: 4 }, blocks: [g(40, 0, 0), g(41.5, 1.5, 90), g(40, 3, 180)] });
    expect(hairpins(m).status).toBe("fail");
  });
});
describe("study", () => {
  const sweeps = SWEEP_PARAMS.map((p) => ({ path: p.path, enabled: p.path.endsWith("SpringRate"), min: 200, max: 220, step: 10 }));
  it("tries every combination, good ones first", async () => {
    const r = await runStudy(SDM26_BASELINE, sweeps, [{ id: "a", metric: "pitchGradient", kind: { kind: "atMost", value: 0.9 }, scope: { over: "config" }, weight: 1 }]);
    expect(r.total).toBe(9);
    expect(countConfigs(sweeps)).toBe(9);
    const f = r.configs.map((c) => c.feasible);
    expect(f.indexOf(false) === -1 || !f.slice(f.indexOf(false)).includes(true)).toBe(true);
  });
  it("refuses more than the limit", async () => {
    await expect(runStudy(SDM26_BASELINE, sweeps, [], { limits: { maxConfigs: 4 } })).rejects.toThrow("9");
  });
});
