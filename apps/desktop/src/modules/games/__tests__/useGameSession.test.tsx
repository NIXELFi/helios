import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GAMES } from "../registry";
import type { BjTable } from "../api";

const api = vi.hoisted(() => ({
  fetchBudget: vi.fn(), bjDeal: vi.fn(), bjStand: vi.fn(), dropBall: vi.fn(), submitScore: vi.fn(), forfeitOpenBet: vi.fn(),
}));
vi.mock("../api", async (real) => ({ ...(await real<object>()), ...api }));
vi.mock("../components/standings", () => ({ prefetchBoards: vi.fn() }));
import { prefetchBoards } from "../components/standings";
import { useGameSession } from "../useGameSession";

const client = {} as never;
const table = (p: Partial<BjTable>): BjTable => ({ betId: "b", state: "player", player: [], dealer: [], stake: 25, outcome: null, payout: null, balance: 900, maxBet: 45, cardsLeft: 100, reshuffled: false, replay: false, ...p }) as BjTable;
const game = (id: string) => GAMES.find((g) => g.id === id)!;

beforeEach(() => {
  for (const f of Object.values(api)) f.mockReset();
  api.fetchBudget.mockResolvedValue({ subteam: "Suspension", balance: 1000, maxBet: 50 });
  localStorage.clear();
});

describe("useGameSession", () => {
  it("knows when leaving would forfeit a hand", async () => {
    const { result } = renderHook(() => useGameSession(client, false));
    act(() => result.current.play(game("blackjack")));
    await waitFor(() => expect(result.current.money).toBeTruthy());
    expect(result.current.hand).toBeNull();
    api.bjDeal.mockResolvedValue(table({ stake: 25 }));
    await act(async () => void (await result.current.money!.deal(25, "n1")));
    expect(result.current.hand).toEqual({ stake: 25, pending: false });
    expect(result.current.budget?.balance).toBe(900);
    api.bjStand.mockResolvedValue(table({ state: "settled", outcome: "win", payout: 50, balance: 950 }));
    await act(async () => void (await result.current.money!.stand("b", "n2")));
    expect(result.current.hand).toBeNull();
  });

  it("a refused deal leaves nothing at stake, a lost one keeps the guard", async () => {
    const { result } = renderHook(() => useGameSession(client, false));
    act(() => result.current.play(game("blackjack")));
    await waitFor(() => expect(result.current.money).toBeTruthy());
    api.bjDeal.mockRejectedValueOnce(new Error("max bet is 45"));
    await act(async () => void (await result.current.money!.deal(60, "n").catch(() => {})));
    expect(result.current.hand).toBeNull();
    api.bjDeal.mockRejectedValueOnce(new Error("TypeError: Failed to fetch"));
    await act(async () => void (await result.current.money!.deal(25, "n").catch(() => {})));
    expect(result.current.hand).toEqual({ stake: 25, pending: false });
  });

  it("asks again with the same nonce when the answer to a drop was lost", async () => {
    const { result } = renderHook(() => useGameSession(client, false));
    act(() => result.current.play(game("plinko")));
    await waitFor(() => expect(result.current.money).toBeTruthy());
    const req = { rows: 12, risk: "med", stake: 25 } as never;
    api.dropBall.mockRejectedValueOnce(new Error("Failed to fetch"));
    await act(async () => void (await result.current.money!.place(req, "first").catch(() => {})));
    api.dropBall.mockResolvedValue({ balance: 980, maxBet: 49 });
    await act(async () => void (await result.current.money!.place(req, "second")));
    await act(async () => void (await result.current.money!.place(req, "third")));
    expect(api.dropBall.mock.calls.map((c) => c[2])).toEqual(["first", "first", "third"]);
  });

  it("play moves only the board on screen, every 10 s at most; leaving warms them all", async () => {
    const { result } = renderHook(() => useGameSession(client, false));
    act(() => result.current.play(game("plinko")));
    await waitFor(() => expect(result.current.money).toBeTruthy());
    vi.useFakeTimers();
    try {
      vi.mocked(prefetchBoards).mockClear();
      const start = result.current.refreshToken;
      api.dropBall.mockResolvedValue({ balance: 980, maxBet: 49 });
      for (let s = 0; s < 19; s++) {
        await act(async () => void (await result.current.money!.place({ rows: 12, risk: "med", stake: 25 } as never, `n${s}`)));
        await act(async () => void (await vi.advanceTimersByTimeAsync(1000)));
      }
      expect(result.current.refreshToken - start).toBe(2);
      expect(prefetchBoards).not.toHaveBeenCalled();
      act(() => result.current.leave());
      expect(result.current.refreshToken - start).toBe(3);
      expect(prefetchBoards).toHaveBeenCalledTimes(1);
      await act(async () => void (await vi.advanceTimersByTimeAsync(20_000)));
      expect(result.current.refreshToken - start).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaving a game where no chips moved reads nothing again", async () => {
    const { result } = renderHook(() => useGameSession(client, false));
    act(() => result.current.play(game("snake")));
    const token = result.current.refreshToken;
    act(() => result.current.leave());
    expect(result.current.refreshToken).toBe(token);
  });

  it("says why the chips did not load, and tries again", async () => {
    api.fetchBudget.mockRejectedValueOnce(new Error("fetch budget: you have no subteam"));
    const { result } = renderHook(() => useGameSession(client, false));
    act(() => result.current.play(game("plinko")));
    await waitFor(() => expect(result.current.budgetError).toMatch(/no subteam/));
    expect(result.current.gate).toBe("budget");
    act(() => result.current.retryBudget());
    await waitFor(() => expect(result.current.gate).toBeNull());
  });

  it("hands a score in once, with one nonce through a retry", async () => {
    const { result } = renderHook(() => useGameSession(client, false));
    act(() => result.current.play(game("snake")));
    api.submitScore.mockRejectedValueOnce(new Error("Failed to fetch"));
    await act(async () => result.current.onGameOver(120));
    await waitFor(() => expect(result.current.over?.status).toBe("error"));
    expect(result.current.over?.error).toBe("Failed to fetch");
    api.submitScore.mockResolvedValue(undefined);
    await act(async () => result.current.retrySubmit());
    await waitFor(() => expect(result.current.over?.status).toBe("submitted"));
    expect(api.submitScore.mock.calls[0]![3]).toBe(api.submitScore.mock.calls[1]![3]);
  });

  it("drops a late answer once another run was started", async () => {
    const { result } = renderHook(() => useGameSession(client, false));
    act(() => result.current.play(game("snake")));
    let fail!: (e: Error) => void;
    api.submitScore.mockReturnValueOnce(new Promise((_, no) => { fail = no; }));
    act(() => result.current.onGameOver(120));
    expect(result.current.over?.status).toBe("submitting");
    act(() => result.current.play(game("tetris")));
    await act(async () => fail(new Error("Failed to fetch")));
    expect(result.current.over).toBeNull();
    let ok!: () => void;
    api.submitScore.mockReturnValueOnce(new Promise<void>((yes) => { ok = yes; }));
    act(() => result.current.onGameOver(50));
    act(() => result.current.restart());
    await act(async () => ok());
    expect(result.current.over).toBeNull();
  });
});
