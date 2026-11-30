// A job's first events may arrive before the call that started it answers (C23),
// the last config survives a start without one (C13), tuning is kept per car (C4b).
import { act, render } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { CfdProvider, reducer, initialState, useCfd, type CfdContextValue } from "../state/CfdContext";
import { SDM25_VEHICLE, SDM26_VEHICLE } from "../lib/performance/vehicle";
import type { CfdBridge } from "../lib/tauriBridge";
import type { JobEvent, SingleRpmParams } from "../state/types";

describe("CfdProvider", () => {
  beforeEach(() => localStorage.clear());
  it("replays events that came before the study existed", async () => {
    let emit: (e: JobEvent) => void = () => {};
    const bridge = {
      subscribe: async (h: (e: JobEvent) => void) => { emit = h; return async () => {}; },
      listJobs: async () => [],
      startJob: async () => {
        emit({ name: "cfd:job-progress", payload: { jobId: "j", kind: "single-rpm", payload: { kind: "single-rpm", cycle: 1, total: 4, cycleStats: { cycle: 1 } as never } } });
        return { jobId: "j" };
      },
    } as unknown as CfdBridge;
    let ctx: CfdContextValue | null = null;
    const Grab = () => { ctx = useCfd(); return null; };
    render(<CfdProvider bridge={bridge}><Grab /></CfdProvider>);
    await act(async () => { await ctx!.startSingleRpm("/c.json", { nCyclesMax: 4 } as SingleRpmParams, { config: { a: 1 }, runNo: 3 }); });
    const s = ctx!.state.studies.j!;
    expect(s.kind === "single-rpm" && s.cycles.length).toBe(1);
    expect(s.runNo).toBe(3);
    expect(s.config).toEqual({ a: 1 });
  });
  it("keeps the last config and each car's tuning", () => {
    let s = reducer(initialState, { type: "rehydrate", studies: [], lastConfigPath: "/last.json" });
    expect(s.lastConfigPath).toBe("/last.json");
    s = reducer(s, { type: "setVehicleConfig", config: { ...SDM25_VEHICLE, muLat: 1.7 } });
    s = reducer(s, { type: "setVehicleConfig", config: { ...SDM26_VEHICLE, muLat: 1.5 } });
    expect(s.vehicles!.SDM25!.muLat).toBe(1.7);
    expect(s.vehicles!.SDM26!.muLat).toBe(1.5);
  });
});
