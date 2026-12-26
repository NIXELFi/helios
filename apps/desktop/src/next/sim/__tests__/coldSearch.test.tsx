/** Sim runs on this computer are found by Search before Sim was ever opened. */
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SearchSource } from "../../shell";

const h = vi.hoisted(() => ({ sources: [] as SearchSource[], open: vi.fn(), list: vi.fn() }));
vi.mock("../../shell", async (o) => ({ ...(await o() as object), useShell: () => ({ open: h.open }), useCommands: () => {}, useSearchSource: (s: SearchSource) => { h.sources.push(s); } }));
vi.mock("../../../modules/sim/api", async (o) => ({ ...(await o() as object), simListRuns: h.list }));

import { SimProvider, forgetDiskRuns } from "../Provider";

const run = { runId: "r1", driver: "Tess Holloway", driverId: "t", track: "autocross", startedAt: "2026-11-20T18:00:00Z", laps: [], stats: { bestLapS: 61.2 } };
beforeEach(() => { h.sources = []; h.open.mockReset(); h.list.mockReset().mockResolvedValue([run]); forgetDiskRuns(); });
afterEach(cleanup);

it("finds a driver's run from this disk, and opens it in Sim", async () => {
  render(<SimProvider enabled visited={new Set()} active="today">{null}</SimProvider>);
  const src = h.sources.find((s) => s.id === "sim")!;
  const hits = await src.search("tess", new AbortController().signal);
  const hit = hits.find((x) => x.kind === "run")!;
  expect(hit.title).toMatch(/^Tess Holloway/);
  hit.open();
  expect(h.open).toHaveBeenCalledWith("sim", { at: "run", run: "r1" });
  // The disk is read once for many keystrokes.
  await src.search("tes", new AbortController().signal);
  expect(h.list).toHaveBeenCalledTimes(1);
});

it("leaves it to Sim's own source once Sim was opened", () => {
  render(<SimProvider enabled visited={new Set(["sim"])} active="sim">{null}</SimProvider>);
  expect(h.sources.some((s) => s.id === "sim")).toBe(false);
});
