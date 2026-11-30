import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ fetchBudget: vi.fn(), bjDeal: vi.fn(), bjStand: vi.fn(), forfeitOpenBet: vi.fn(), submitScore: vi.fn(), fetchLedger: vi.fn(), fetchBudgets: vi.fn(), fetchAllTime: vi.fn(), fetchWeekly: vi.fn(), fetchSubteams: vi.fn() }));
vi.mock("../../../modules/games/api", async (real) => ({ ...(await real<object>()), ...api }));
vi.mock("../Blackjack", () => ({ Blackjack: ({ money }: { money: { deal: (n: number, k: string) => Promise<unknown> } }) => <button onClick={() => void money.deal(25, "n").catch(() => {})}>fake deal</button> }));
vi.mock("../../../modules/games/games/blackjack", () => ({ BlackjackGame: () => null }));
vi.mock("../../../modules/games/games/snake", () => ({ SnakeGame: ({ onGameOver, paused }: { onGameOver: (n: number) => void; paused: boolean }) => <button onClick={() => onGameOver(99)}>{paused ? "snake still" : "snake moves"}</button> }));
const auth = vi.hoisted(() => ({ value: { client: {} as unknown, user: { id: "me", user_metadata: { subteam: "Suspension" } } } }));
vi.mock("../../../auth/AuthShell", () => ({ useHeliosAuth: () => auth.value, userSubteam: () => "Suspension" }));
vi.mock("@pm/lib/pmStore", () => ({ usePmStore: (f: (s: { subteams: never[] }) => unknown) => f({ subteams: EMPTY }) }));
const EMPTY: never[] = [];
let place: unknown = { room: "arcade" };
const go = vi.fn((p: unknown) => {
  place = p;
  bump();
});
let bump = () => {};
vi.mock("../../shell", async () => {
  const React = await import("react");
  const busy = await vi.importActual<object>("../../../shell/busy");
  return {
    ...busy,
    useModuleActive: () => true,
    useModuleKeys: () => {},
    useCommands: () => {},
    useModulePlace: () => {
      const [, set] = React.useState(0);
      bump = () => set((n) => n + 1);
      return [place, go, false];
    },
    ModuleBar: ({ commands, title }: { commands?: React.ReactNode; title: string }) => <div><h1>{title}</h1>{commands}</div>,
    ModulePlaces: () => null,
    Place: () => null,
  };
});

import { NxScope, __resetLayers } from "../../kit";
import { __resetBusy, busyReasons } from "../../../shell/busy";
import { cabinetFact, ordinal, purseOf, runFact, signed, standing } from "../model";
import { View } from "../View";

const e = (userId: string, best: number, rank: number) => ({ userId, displayName: userId === "me" ? "Maya Okafor" : `P${userId} X`, subteam: null, best, rank });
beforeEach(() => {
  __resetBusy();
  __resetLayers();
  localStorage.clear();
  place = { room: "arcade" };
  go.mockClear();
  for (const f of Object.values(api)) f.mockReset().mockResolvedValue([]);
  api.fetchBudget.mockResolvedValue({ subteam: "Suspension", balance: 1000, maxBet: 50 });
  api.forfeitOpenBet.mockResolvedValue(null);
  auth.value.client = { auth: { getSession: async () => ({ data: { session: { user: { id: "me" } } } }) } };
});

describe("games words", () => {
  it("says where I stand only as far as the board goes", () => {
    expect(standing(null, "me")).toBeNull();
    expect(standing([], "me")).toBe("No scores yet.");
    expect(standing([e("a", 90, 1), e("me", 50, 2)], "me")).toBe("41 to pass Pa.");
    expect(standing([e("me", 90, 1)], "me")).toBe("You lead.");
    expect(standing([e("a", 90, 1), e("me", 90, 1)], "me")).toBe("You share the lead.");
    expect(standing([e("a", 90, 1)], "me")).toBe("You have not played it.");
    expect(standing(Array.from({ length: 50 }, (_, i) => e(String(i), 50 - i, i + 1)), "me")).toBe("You are not in the first fifty.");
    expect(cabinetFact([e("me", 1200, 11)], "me")).toBe("1,200, 11th");
    expect([1, 2, 3, 4, 11, 12, 13, 21, 112].map(ordinal)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "112th"]);
  });
  it("says what a run was worth once the board has it", () => {
    expect(runFact(120, [e("me", 90, 3)], "me")).toBeNull();
    expect(runFact(120, [e("me", 120, 3)], "me")).toBe("Your best. 3rd.");
    expect(runFact(10, [e("me", 120, 3)], "me")).toBe("Your best is 120. 3rd.");
  });
  it("chips", () => {
    expect([18, -25, 0].map(signed)).toEqual(["+18", "-25", "0"]);
    expect(purseOf([{ subteam: "Engine", balance: 1 }], "Suspension")).toBeNull();
  });
});

describe("games frame", () => {
  const show = () => render(<NxScope><View /></NxScope>);
  it("the lobby never opens an account of chips", async () => {
    place = { room: "casino" };
    show();
    await screen.findByText("What moved");
    expect(api.fetchBudget).not.toHaveBeenCalled();
  });
  it("asks before a hand is lost, and stays when told to", async () => {
    place = { play: "blackjack" };
    show();
    const deal = await screen.findByText("fake deal");
    api.bjDeal.mockResolvedValue({ state: "player", stake: 25, balance: 975, maxBet: 48 });
    await act(async () => fireEvent.click(deal));
    await waitFor(() => expect(busyReasons()).toContain("A blackjack hand is open"));
    await act(async () => fireEvent.click(screen.getByLabelText("All games")));
    expect(await screen.findByText("Leave and lose 25 chips")).toBeTruthy();
    expect(screen.getByText("fake deal")).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByText("Stay")));
    expect(go).toHaveBeenLastCalledWith({ play: "blackjack" });
    expect(screen.getByText("fake deal")).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByLabelText("All games")));
    await act(async () => fireEvent.click(await screen.findByText("Leave and lose 25 chips")));
    await waitFor(() => expect(screen.queryByText("fake deal")).toBeNull());
    expect(busyReasons()).toEqual([]);
  });
  it("pauses a run, and says when a score was not sent", async () => {
    place = { play: "snake" };
    show();
    await screen.findByText("snake moves");
    fireEvent.click(screen.getByLabelText("Pause"));
    expect(await screen.findByText("Paused")).toBeTruthy();
    expect(screen.getByText("snake still")).toBeTruthy();
    expect(busyReasons().join()).toMatch(/is paused$/);
    fireEvent.click(screen.getByText("Go on"));
    api.submitScore.mockRejectedValueOnce(new Error("Failed to fetch"));
    await act(async () => fireEvent.click(await screen.findByText("snake moves")));
    expect(await screen.findByText("It was not sent. Going on now loses it.")).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByText("Send it again")));
    expect(await screen.findByText("Saved.")).toBeTruthy();
  });
});
