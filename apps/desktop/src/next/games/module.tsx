/**
 * Games: the lobby and a calm frame around the games as they are. Place type:
 *   { room: "arcade" | "casino", game?: GameId }   the lobby
 *   { play: GameId }                               that game
 */
import { lazy } from "react";
import type { NextModule } from "../shell";
import { GamesProvider } from "./Provider";

export const module: NextModule = {
  id: "games",
  component: lazy(() => import("./View").then((m) => ({ default: m.View }))),
  Provider: GamesProvider,
  rank: 70,
};
