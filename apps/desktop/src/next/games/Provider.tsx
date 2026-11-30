import type { GameId } from "../../modules/games/api";
import { useCommands, useShell, type ProviderProps } from "../shell";

/** By name, so the games themselves do not load with the frame. The same as the registry (tested). */
export const GAME_NAMES: readonly (readonly [GameId, string, "arcade" | "casino"])[] = [
  ["snake", "Snake", "arcade"], ["breakout", "Breakout", "arcade"], ["flappy", "Flappy", "arcade"], ["2048", "2048", "arcade"], ["tetris", "Tetris", "arcade"],
  ["blackjack", "Blackjack", "casino"], ["plinko", "Plinko", "casino"],
];

function ColdCommands() {
  const { open } = useShell();
  useCommands(() => GAME_NAMES.map(([id, title, room]) => ({ id: `games.${id}`, title: `Play ${title}`, also: `game ${room}`, module: "games" as const, run: () => open("games", { play: id }) })), [open]);
  return null;
}
/** Both rooms, always. */
function RoomCommands() {
  const { open } = useShell();
  useCommands(() => [
    { id: "games:arcade", title: "Arcade", also: "games", module: "games", run: () => open("games", { room: "arcade" }) },
    { id: "games:casino", title: "Casino", also: "games chips", module: "games", run: () => open("games", { room: "casino" }) },
  ], [open]);
  return null;
}

/** Light: loads with the frame. */
export function GamesProvider({ enabled, visited, children }: ProviderProps) {
  return (
    <>
      {children}
      {enabled && <RoomCommands />}
      {enabled && !visited.has("games") && <ColdCommands />}
    </>
  );
}
