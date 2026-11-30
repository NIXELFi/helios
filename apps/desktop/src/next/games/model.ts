import type { GameId, LeaderboardEntry } from "../../modules/games/api";
import { ageText, count } from "../kit";

export interface GameKey {
  keys: string[];
  act: string;
}
/** What each game listens to, as it is. Written out; the games own their keys. */
export const GAME_KEYS: Record<GameId, GameKey[]> = {
  snake: [{ keys: ["Arrows"], act: "Turn" }, { keys: ["W", "A", "S", "D"], act: "Turn" }],
  breakout: [{ keys: ["Pointer"], act: "Move the paddle" }, { keys: ["Left", "Right"], act: "Move the paddle" }],
  flappy: [{ keys: ["Space"], act: "Flap" }, { keys: ["Click"], act: "Flap" }],
  "2048": [{ keys: ["Arrows"], act: "Slide the tiles" }],
  tetris: [{ keys: ["Left", "Right", "Down"], act: "Move" }, { keys: ["Up", "X"], act: "Turn right" }, { keys: ["Z"], act: "Turn left" }, { keys: ["Space"], act: "Drop" }, { keys: ["C", "Shift"], act: "Hold" }],
  blackjack: [{ keys: ["H"], act: "Hit" }, { keys: ["S"], act: "Stand" }, { keys: ["D"], act: "Double" }, { keys: ["Enter"], act: "Deal, next hand" }],
  plinko: [{ keys: ["Click"], act: "Drop a ball" }],
};

export const ordinal = (n: number): string => {
  const t = n % 100;
  const s = t >= 11 && t <= 13 ? "th" : n % 10 === 1 ? "st" : n % 10 === 2 ? "nd" : n % 10 === 3 ? "rd" : "th";
  return `${n}${s}`;
};

/** The board holds the first fifty. Past that nobody here knows where someone is. */
export const BOARD_LIMIT = 50;

/** Where I stand on a board, only as far as the board goes. */
export function standing(entries: readonly LeaderboardEntry[] | null, me: string | null): string | null {
  if (!entries) return null;
  if (entries.length === 0) return "No scores yet.";
  const mine = entries.find((e) => e.userId === me);
  if (!mine) return entries.length >= BOARD_LIMIT ? "You are not in the first fifty." : "You have not played it.";
  const above = entries.filter((e) => e.best > mine.best).sort((a, b) => a.best - b.best)[0];
  if (!above) {
    const same = entries.some((e) => e.userId !== me && e.best === mine.best);
    return same ? "You share the lead." : "You lead.";
  }
  return `${count(above.best - mine.best + 1)} to pass ${above.displayName.split(" ")[0]}.`;
}

/** Under a cabinet: my best and place, or that there is none. Null is unknown. */
export function cabinetFact(entries: readonly LeaderboardEntry[] | null, me: string | null): string | null {
  if (!entries) return null;
  const mine = entries.find((e) => e.userId === me);
  if (!mine) return entries.length >= BOARD_LIMIT ? "Not in the first fifty" : "Not played";
  return `${count(mine.best)}, ${ordinal(mine.rank)}`;
}

/** What a finished run was worth, once the board has it. */
export function runFact(score: number, entries: readonly LeaderboardEntry[] | null, me: string | null): string | null {
  const mine = entries?.find((e) => e.userId === me);
  if (!mine || mine.best < score) return null; // the board has not caught up
  return mine.best === score ? `Your best. ${ordinal(mine.rank)}.` : `Your best is ${count(mine.best)}. ${ordinal(mine.rank)}.`;
}

/** `+18`, `-25`, `0`. */
export const signed = (n: number): string => (n > 0 ? `+${count(n)}` : n < 0 ? `-${count(-n)}` : "0");

/** `just now`, `36 minutes ago`. */
export const agoText = (at: string, now: Date = new Date()): string => {
  const t = ageText(at, now);
  return / s$/.test(t) ? "just now" : `${t} ago`;
};

/** What the lobby can say about the purse without opening a table: the board's row of this subteam. */
export function purseOf(rows: readonly { subteam: string; balance: number }[] | null, team: string | null): { subteam: string; balance: number } | null {
  return team ? (rows?.find((r) => r.subteam === team) ?? null) : null;
}
