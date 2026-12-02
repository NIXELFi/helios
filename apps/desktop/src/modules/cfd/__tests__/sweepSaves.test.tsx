// A cycle in flight is not saved, so it must not rewrite the archive.
import { act, render } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { CfdProvider, useCfd, type CfdContextValue } from "../state/CfdContext";
import { loadPersisted } from "../lib/cfdStorage";
import type { CfdBridge } from "../lib/tauriBridge";
import type { JobEvent, SweepParams } from "../state/types";

beforeEach(() => localStorage.clear());

it("writes the archive when a speed is done, not on every cycle", async () => {
  let emit: (e: JobEvent) => void = () => {};
  const bridge = {
    subscribe: async (h: (e: JobEvent) => void) => { emit = h; return async () => {}; },
    listJobs: async () => [],
    startJob: async () => ({ jobId: "j" }),
  } as unknown as CfdBridge;
  let ctx: CfdContextValue | null = null;
  const Grab = () => { ctx = useCfd(); return null; };
  render(<CfdProvider bridge={bridge}><Grab /></CfdProvider>);
  await act(async () => { await ctx!.startSweep("/c.json", {} as SweepParams); });
  const progress = (payload: object) => act(() => emit({ name: "cfd:job-progress", payload: { jobId: "j", kind: "sweep", payload } } as never));
  const write = vi.spyOn(Storage.prototype, "setItem");
  const writes = () => write.mock.calls.filter((c) => c[0] === "helios.cfd.v2").length;
  progress({ kind: "sweep-rpm-started", rpmIdx: 0, rpm: 8000 });
  for (let i = 0; i < 40; i++) progress({ kind: "sweep-cycle", rpmIdx: 0, rpm: 8000, cycleStats: { cycle: i } });
  expect(writes()).toBe(0);
  progress({ kind: "sweep-rpm-done", point: { rpm: 8000 } });
  expect(writes()).toBe(1);
  write.mockRestore();
  const s = loadPersisted().studies[0]!;
  expect(s.kind === "sweep" && s.points[0]!.cycles.length).toBe(40);
});
