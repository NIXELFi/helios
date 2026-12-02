import { useCallback, useEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@helios/auth";
import { prefetchBoards } from "./components/standings";
import type { SubmitStatus } from "./components/GameOverOverlay";
import {
  bjDeal, bjDouble, bjHit, bjStand, dropBall, fetchBudget, fetchRating,
  forfeitOpenBet, isMoney, isRated, submitRatedSession, submitScore,
  type BjTable, type Budget, type DropRequest, type DropResult, type GameId,
  type Rating,
} from "./api";
import type { MoneyTable, RatedSession } from "./games/types";
import { GAMES, type GameCategory, type GameDef } from "./registry";

/**
 * A visit to the games: which one is on screen, its run, the score hand-in and
 * the subteam's chips. Both interfaces draw this; neither has its own rules.
 */

/** Trailing-edge window for coalescing money-driven board refreshes. The
 *  player's own chips come back on every bet, so the standings can be slower:
 *  the money boards add up every bet ever made on each read. */
const BOARD_REFRESH_MS = 10_000;
const LAST_GAME_KEY = "helios:games:lastGame";
const LAST_SECTION_KEY = "helios:games:lastSection";

const words = (e: unknown): string => (e instanceof Error ? e.message : String(e));
/** The answer was lost, so nobody here knows whether the server acted. A refusal has words of its own. */
export const lostAnswer = (e: unknown): boolean => /failed to fetch|networkerror|load failed|fetch failed|network request failed|timed? ?out|aborted/i.test(words(e));

export interface GameOver {
  score: number;
  status: SubmitStatus;
  rated?: boolean;
  delta?: number;
  /** Why the hand-in failed, in the server's words. */
  error?: string;
}

/** A hand the chips have already left for. Walking away forfeits them. */
export interface OpenHand {
  stake: number;
  /** An answer is still on its way: a card may be coming, or the result. */
  pending: boolean;
}

export function useGameSession(client: SupabaseClient | null, paused: boolean) {
  const [active, setActive] = useState<GameDef | null>(null);
  const [run, setRun] = useState(0); // key bump remounts the game = restart
  const [over, setOver] = useState<GameOver | null>(null);
  // Rated games continue a carried rating, so it has to be in hand before the
  // cabinet mounts. `null` means "still loading" for a rated game.
  const [carried, setCarried] = useState<Rating | null>(null);
  // Money games spend the subteam's shared budget, which likewise has to be
  // resolved before the cabinet mounts. `null` means "still loading".
  const [budget, setBudget] = useState<Budget | null>(null);
  /** Why there is no budget, when there is none. */
  const [budgetError, setBudgetError] = useState<string | null>(null);
  const [hand, setHand] = useState<OpenHand | null>(null);
  const handRef = useRef(hand);
  handRef.current = hand;
  // Idempotency nonce for the current game-over submission: generated once when
  // the game ends, then reused on every retry so a duplicate-insert can never
  // occur on a flaky network.
  const submitNonceRef = useRef<string | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);
  const [boardGame, setBoardGame] = useState<GameId>(() => {
    try {
      const saved = localStorage.getItem(LAST_GAME_KEY) as GameId | null;
      return saved && GAMES.some((g) => g.id === saved) ? saved : GAMES[0]!.id;
    } catch {
      return GAMES[0]!.id;
    }
  });
  const [section, setSection] = useState<GameCategory>(() => {
    try {
      const saved = localStorage.getItem(LAST_SECTION_KEY);
      return saved === "casino" ? "casino" : "arcade";
    } catch {
      return "arcade";
    }
  });

  function selectSection(s: GameCategory) {
    setSection(s);
    try {
      localStorage.setItem(LAST_SECTION_KEY, s);
    } catch {
      // ignore (private mode / quota)
    }
  }

  // Warm every standings board on mount (and re-warm after each submit) so
  // the first click on any tab or game chip renders instantly from cache
  // instead of cold-loading.
  // A money-driven bump (chips moved on the open cabinet) warms nothing: the
  // board on screen reads itself on the new token, and any other one when it is
  // looked at. Everything else, leaving the cabinet included, re-warms the lot.
  // The scope rides on a ref set by whoever bumps the token, so this effect
  // stays keyed on the token.
  const visibleOnly = useRef(false);
  useEffect(() => {
    if (!client) return;
    const skip = visibleOnly.current;
    visibleOnly.current = false;
    if (!skip) prefetchBoards(client, refreshToken);
  }, [client, refreshToken]);

  /** Lobby board game switch - persisted like play() so the choice sticks. */
  function selectBoard(g: GameId) {
    setBoardGame(g);
    try {
      localStorage.setItem(LAST_GAME_KEY, g);
    } catch {
      // ignore (private mode / quota)
    }
  }

  // Answers for a game that has since been left must not land on the next one.
  const visit = useRef(0);
  // The same for one run's score. Apart from the visit: starting again does not
  // leave the table, and its chips must still load.
  const attempt = useRef(0);
  const loadBudget = useCallback(() => {
    if (!client) return;
    const mine = visit.current;
    setBudgetError(null);
    // Gate the cabinet until the budget lands, and DON'T fall back to a
    // made-up balance the way the rating does: a wrong rating misdraws a
    // projection, but a wrong balance would invite bets the budget can't
    // cover. Leaving it null keeps the cabinet on its loading state.
    void fetchBudget(client)
      .then((b) => {
        if (visit.current === mine) setBudget(b);
      })
      .catch((e: unknown) => {
        if (visit.current !== mine) return;
        setBudget(null);
        setBudgetError(words(e));
      });
  }, [client]);

  function play(game: GameDef) {
    if (!client) return; // unreachable: the shell auth-gates this module
    visit.current++;
    attempt.current++;
    submitNonceRef.current = null; // fresh game \u2192 fresh submission nonce
    lostDrops.current = [];
    setActive(game);
    setOver(null);
    setHand(null);
    setRun((n) => n + 1);
    setBoardGame(game.id);
    setCarried(null);
    setBudget(null);
    setBudgetError(null);
    // These are two independent ifs, not a chain. No game is rated today, so
    // only the money branch fires - but chaining them was a real bug once
    // (blackjack was briefly both, and an `else if` left the cabinet gated
    // forever on a budget nobody fetched). Keep them independent.
    if (isRated(game.id)) {
      // gate the cabinet until the rating lands
      void fetchRating(client, game.id)
        // A failed load must not lock anyone out of the table. The stored
        // rating is computed server-side from the server's own row, so a wrong
        // baseline here only misdraws the live projection - it cannot corrupt
        // what actually gets saved.
        .catch(() => ({ rating: 1000, handsRated: 0 }))
        .then(setCarried);
    }
    if (isMoney(game.id)) loadBudget();
    selectSection(game.category); // back-nav lands in the section you played from
    try {
      localStorage.setItem(LAST_GAME_KEY, game.id);
    } catch {
      // ignore (private mode / quota)
    }
  }

  function leave() {
    visit.current++;
    attempt.current++;
    setActive(null);
    setOver(null);
    setHand(null);
    if (!boardBump.current.moved) return;
    // Chips moved on this visit: the lobby shows every board, now.
    if (boardBump.current.timer) clearTimeout(boardBump.current.timer);
    boardBump.current = { last: Date.now(), timer: null, moved: false };
    visibleOnly.current = false;
    setRefreshToken((n) => n + 1);
  }

  function restart() {
    attempt.current++;
    submitNonceRef.current = null; // fresh game \u2192 fresh nonce
    setOver(null);
    setRun((n) => n + 1);
  }

  async function handleGameOver(score: number, session?: RatedSession) {
    if (!active || !client) return;
    // A money game has nothing to SUBMIT: its chips were already spent one
    // ledger row at a time while it was being played, and there is no score.
    // But "game over" on a money table means CASH OUT / LEAVE TABLE, so it
    // still has to do something - returning here silently is what made the
    // blackjack cash-out button dead. Close the cabinet and let the boards
    // pick up the chips that moved.
    if (isMoney(active.id) && !isRated(active.id)) {
      boardBump.current.moved = true;
      leave();
      return;
    }
    // Lazily mint the nonce the first time this game-over fires, then reuse it
    // on every retry so we never insert duplicate rows for the same play.
    if (!submitNonceRef.current) {
      submitNonceRef.current = crypto.randomUUID();
    }
    const rated = isRated(active.id) && session !== undefined;
    const mine = attempt.current;
    const stale = () => attempt.current !== mine;
    setOver({ score, status: "submitting", rated });
    try {
      if (rated) {
        // The server owns the arithmetic; show what it decided, not what the
        // client projected, so the two can never appear to disagree.
        const applied = await submitRatedSession(client, active.id, session, submitNonceRef.current);
        if (!stale()) {
          setCarried({ rating: applied.rating, handsRated: applied.handsRated });
          setOver({
            score: Math.round(applied.rating),
            status: "submitted",
            rated: true,
            delta: applied.delta,
          });
        }
      } else {
        await submitScore(client, active.id, score, submitNonceRef.current);
        if (!stale()) setOver({ score, status: "submitted" });
      }
      setRefreshToken((n) => n + 1);
    } catch (e) {
      // Not on the next game: trying again there would post this score to its board.
      if (!stale()) setOver({ score, status: "error", rated, error: words(e) });
    }
  }

  // The boards are wrapped AROUND a live cabinet, so a money game has to move
  // them while it is being played: its chips never pass through the game-over
  // path that bumps refreshToken for every other game, which is why the
  // standings only changed on a full app reload. Coalesced on a trailing edge
  // so a burst of plinko drops refetches the boards once, not once per ball.
  const boardBump = useRef<{ last: number; timer: ReturnType<typeof setTimeout> | null; moved: boolean }>({
    last: 0,
    timer: null,
    moved: false,
  });
  const playing = useRef(false);
  playing.current = active !== null;
  function refreshBoards() {
    boardBump.current.moved = true;
    if (boardBump.current.timer) return; // a trailing refresh is already due
    const wait = Math.max(0, BOARD_REFRESH_MS - (Date.now() - boardBump.current.last));
    boardBump.current.timer = setTimeout(() => {
      // An answer that came after leaving: the lobby is on screen, warm it all.
      boardBump.current = { last: Date.now(), timer: null, moved: playing.current };
      visibleOnly.current = playing.current;
      setRefreshToken((n) => n + 1);
    }, wait);
  }
  useEffect(
    () => () => {
      if (boardBump.current.timer) clearTimeout(boardBump.current.timer);
    },
    [],
  );

  // ---------------------------------------------------------- shared money
  // The cabinet never touches the network: it calls `place`, we place the bet
  // and hand back what the server decided. The balance it renders is always
  // the server's, never one we worked out here.
  // Every one of these ends the same way: take the server's balance, never
  // compute one here.
  const bank = <T extends { balance: number; maxBet: number }>(res: T): T => {
    setBudget((b) => (b ? { ...b, balance: res.balance, maxBet: res.maxBet } : b));
    // Chips moved, so every money board that shows them is now stale.
    refreshBoards();
    return res;
  };
  /** What a blackjack answer means for walking away. */
  const follow = async (stake: number, ask: Promise<BjTable>): Promise<BjTable> => {
    const before = handRef.current;
    setHand({ stake: before?.stake ?? stake, pending: true });
    try {
      const res = await ask;
      setHand(res.state === "settled" ? null : { stake: res.stake, pending: false });
      return res;
    } catch (e) {
      // Not answered is not refused: the chips may have left. Keep the guard up.
      const lost = lostAnswer(e);
      setHand((h) => (lost && h ? { ...h, pending: false } : before));
      throw e;
    }
  };
  // A drop whose answer was lost may have been charged. The server plays one
  // nonce once, so asking again with the same one replays that ball instead of
  // paying for a second.
  const lostDrops = useRef<{ key: string; nonce: string }[]>([]);
  const dropKey = (r: DropRequest) => `${r.rows}|${r.risk}|${r.stake}`;
  // Reassigned every render so the closures always see the current client and
  // cabinet - a ref initialiser would freeze the first render's forever.
  const moneyOps = useRef<{
    drop: (req: DropRequest, nonce: string) => Promise<DropResult>;
    deal: (stake: number, nonce: string) => Promise<BjTable>;
    hit: (betId: string, nonce: string) => Promise<BjTable>;
    stand: (betId: string, nonce: string) => Promise<BjTable>;
    double: (betId: string, nonce: string) => Promise<BjTable>;
    forfeitOpen: () => Promise<{ stake: number } | null>;
  } | null>(null);
  moneyOps.current = {
    drop: async (req, fresh) => {
      if (!client) throw new Error("no table open");
      const key = dropKey(req);
      const i = lostDrops.current.findIndex((d) => d.key === key);
      const nonce = i >= 0 ? lostDrops.current.splice(i, 1)[0]!.nonce : fresh;
      try {
        return bank(await dropBall(client, req, nonce));
      } catch (e) {
        if (lostAnswer(e)) lostDrops.current.push({ key, nonce });
        throw e;
      }
    },
    deal: async (stake, nonce) => {
      if (!client) throw new Error("no table open");
      return bank(await follow(stake, bjDeal(client, stake, nonce)));
    },
    hit: async (betId, nonce) => {
      if (!client) throw new Error("no table open");
      return bank(await follow(0, bjHit(client, betId, nonce)));
    },
    stand: async (betId, nonce) => {
      if (!client) throw new Error("no table open");
      return bank(await follow(0, bjStand(client, betId, nonce)));
    },
    double: async (betId, nonce) => {
      if (!client) throw new Error("no table open");
      return bank(await follow(0, bjDouble(client, betId, nonce)));
    },
    forfeitOpen: async () => {
      if (!client || !active) return null;
      const lost = await forfeitOpenBet(client, active.id);
      // Forfeiting doesn't move the balance (those chips left when the hand
      // was dealt) but it does free the table, so re-read what's affordable.
      if (lost) void fetchBudget(client).then(setBudget).catch(() => undefined);
      refreshBoards();
      return lost;
    },
  };
  // Stable identities, same reasoning as stableOnGameOver below: a re-render
  // must not churn the cabinet's effects mid-hand.
  const stableMoney = useRef({
    place: (req: DropRequest, nonce: string) => moneyOps.current!.drop(req, nonce),
    deal: (stake: number, nonce: string) => moneyOps.current!.deal(stake, nonce),
    hit: (betId: string, nonce: string) => moneyOps.current!.hit(betId, nonce),
    stand: (betId: string, nonce: string) => moneyOps.current!.stand(betId, nonce),
    double: (betId: string, nonce: string) => moneyOps.current!.double(betId, nonce),
    forfeitOpen: () => moneyOps.current!.forfeitOpen(),
  }).current;

  // Shared money is only shared if you can watch it move. While a money
  // cabinet is open, re-read the budget so a teammate spending at another desk
  // shows up as a falling number rather than as a surprise rejection when you
  // next press DROP. Paused (tab hidden) stops it, like every other loop here.
  useEffect(() => {
    if (!client || !active || !isMoney(active.id) || paused) return;
    const mine = visit.current;
    const id = setInterval(() => {
      void fetchBudget(client)
        .then((b) => {
          if (visit.current !== mine) return;
          setBudget(b);
          setBudgetError(null);
        })
        .catch(() => undefined); // a flaky poll must never disturb the table
    }, 6000);
    return () => clearInterval(id);
  }, [client, active, paused]);

  const money: MoneyTable | undefined =
    active && isMoney(active.id) && budget
      ? { ...budget, ...stableMoney }
      : undefined;

  // Keep the latest closure in a ref but hand the games a stable identity, so
  // a re-render (e.g. leaderboard refresh) can't churn their input-listener
  // effects mid-play.
  const handleGameOverRef = useRef(handleGameOver);
  handleGameOverRef.current = handleGameOver;
  const onGameOver = useRef((score: number, session?: RatedSession) => {
    void handleGameOverRef.current(score, session);
  }).current;

  /** Not ready: a rated cabinet waits for its rating, a money cabinet for the chips. */
  const gate: "rating" | "budget" | null = !active ? null : isRated(active.id) && !carried ? "rating" : isMoney(active.id) && !budget ? "budget" : null;

  return {
    active, run, over, carried, budget, budgetError, hand, gate, money,
    refreshToken, boardGame, section,
    play, leave, restart, selectBoard, selectSection, onGameOver,
    retrySubmit: () => {
      if (over) void handleGameOver(over.score);
    },
    retryBudget: loadBudget,
    /** Boards were refreshed for everyone, such as after `Try again`. */
    refreshAll: () => setRefreshToken((n) => n + 1),
  };
}

export type GameSession = ReturnType<typeof useGameSession>;
