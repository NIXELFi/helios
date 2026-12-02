import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ fetchSeasons: vi.fn(), fetchBudgetLines: vi.fn(), upsertBudgetLine: vi.fn(), upsertSeason: vi.fn() }));
vi.mock("../api", async (orig) => ({ ...(await orig<object>()), ...api }));

import { followLine, useBudgetSetup } from "../budgetSetup";
import type { BudgetLine, Season } from "../api";

const season: Season = { id: "s", name: "2026-27", starts_on: "2026-06-01", ends_on: null, is_current: true };
const line = (p: Partial<BudgetLine> = {}): BudgetLine => ({ id: "l", season_id: "s", project_id: "ic", name: "Brakes", amount_cents: 10_000, notes: "", budget_line_subteams: [{ subteam_id: "br" }], ...p }) as unknown as BudgetLine;
const draft = (p = {}) => ({ id: "l", project_id: "ic", name: "Brakes", amount: "100.00", subteam_ids: ["br"], ...p });
const flash = vi.fn();
async function setup() {
  const h = renderHook(() => useBudgetSetup({ client: {} as never, reload: async () => {}, flash }));
  await waitFor(() => expect(h.result.current.lines.length).toBe(1));
  return h;
}

beforeEach(() => {
  for (const f of [...Object.values(api), flash]) f.mockReset();
  api.fetchSeasons.mockResolvedValue([season]);
  api.fetchBudgetLines.mockResolvedValue([line()]);
});

describe("a budget line somebody else changed meanwhile", () => {
  it("keeps what this person did not touch as it is now", async () => {
    const h = await setup();
    api.fetchBudgetLines.mockResolvedValue([line({ amount_cents: 25_000 })]);
    let ok = false;
    await act(async () => { ok = await h.result.current.saveLine(draft({ name: "Brakes and pedals" })); });
    expect(ok).toBe(true);
    expect(api.upsertBudgetLine.mock.calls[0]![1]).toMatchObject({ name: "Brakes and pedals", amount_cents: 25_000, subteam_ids: ["br"] });
  });
  it("a field both changed is not written over", async () => {
    const h = await setup();
    api.fetchBudgetLines.mockResolvedValue([line({ amount_cents: 25_000 })]);
    let ok = true;
    await act(async () => { ok = await h.result.current.saveLine(draft({ amount: "300.00" })); });
    expect(ok).toBe(false);
    expect(api.upsertBudgetLine).not.toHaveBeenCalled();
    expect(flash.mock.calls.at(-1)![0]).toContain("Nothing was saved");
  });
  it("one that is gone is not made again", async () => {
    const h = await setup();
    api.fetchBudgetLines.mockResolvedValue([]);
    await act(async () => { await h.result.current.saveLine(draft({ name: "X" })); });
    expect(api.upsertBudgetLine).not.toHaveBeenCalled();
  });
});

describe("the row of a line that came in new", () => {
  it("takes what was not touched and keeps what was", () => {
    const from = draft(), now = draft({ amount: "250.00", subteam_ids: ["br", "sus"] });
    expect(followLine(draft({ name: "Pedals" }), from, now)).toEqual(draft({ name: "Pedals", amount: "250.00", subteam_ids: ["br", "sus"] }));
    expect(followLine(draft({ amount: "300" }), from, now).amount).toBe("300");
  });
  it("what this person saved is not a change any more, however it was typed", () => {
    const saved = draft({ amount: "300.00", subteam_ids: ["br", "sus"] });
    expect(followLine(draft({ amount: "300", subteam_ids: ["sus", "br"] }), draft(), saved)).toEqual(saved);
  });
});

describe("a season", () => {
  it("is saved over what the server has now, and not over the same field", async () => {
    const h = await setup();
    api.fetchSeasons.mockResolvedValue([{ ...season, ends_on: "2027-06-30" }]);
    await act(async () => { await h.result.current.saveSeason({ starts_on: "2026-07-01" }); });
    expect(api.upsertSeason.mock.calls[0]![1]).toMatchObject({ starts_on: "2026-07-01", ends_on: "2027-06-30" });
    api.upsertSeason.mockReset();
    api.fetchSeasons.mockResolvedValue([{ ...season, starts_on: "2026-09-09" }]);
    await act(async () => { await h.result.current.saveSeason({ starts_on: "2026-08-01" }); });
    expect(api.upsertSeason).not.toHaveBeenCalled();
    // and what it is now is on screen
    expect(h.result.current.season!.starts_on).toBe("2026-09-09");
  });
});
