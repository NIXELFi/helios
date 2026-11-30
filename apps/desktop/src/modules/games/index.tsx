import "./games.css";
import { useHeliosAuth } from "../../auth/AuthShell";
import { isMoney } from "./api";
import { GAMES, categoryOf, gamesInCategory, type GameCategory } from "./registry";
import { GameCard } from "./components/GameCard";
import { LobbyStandings } from "./components/LobbyStandings";
import { GameStandings } from "./components/GameStandings";
import { GameOverOverlay } from "./components/GameOverOverlay";
import { useGameSession } from "./useGameSession";

export interface GamesModuleProps {
  /** True while another module is the active tab — games must halt their
   *  loops so a hidden game doesn't burn CPU or rack up time-based score. */
  paused: boolean;
}

/** Lobby copy per section — same room, different corner of it. */
const SECTIONS: { id: GameCategory; label: string; tagline: string }[] = [
  { id: "arcade", label: "ARCADE", tagline: "Sun Devil Motorsports · after hours" },
  { id: "casino", label: "CASINO", tagline: "Sun Devil Motorsports · house chips only" },
];

export function GamesModule({ paused }: GamesModuleProps) {
  const { client } = useHeliosAuth();
  const {
    active, run, over, carried, gate, money, refreshToken, boardGame, section,
    play, leave, restart, retrySubmit, selectBoard, selectSection, onGameOver,
  } = useGameSession(client, paused);

  if (!client) return null; // module is auth-gated by the shell; belt-and-braces

  const ActiveGame = active?.component;

  return (
    <div className="games-root games-bg flex h-full">
      <div className="relative flex min-w-0 flex-1 flex-col items-center justify-center gap-3 p-4">
        {active && ActiveGame ? (
          /* In-game the standings wrap the surface vertically (podium strip
           * above, rest of the field below) instead of a side tower — the
           * games are small, so the vertical room is where the space is. */
          <div className="flex h-full min-h-0 w-fit max-w-full flex-col justify-center gap-2">
            <div className="flex shrink-0 items-center justify-between">
              <div className="games-display text-sm text-helios-text">{active.title}</div>
              <button
                type="button"
                onClick={leave}
                className="rounded-sm px-2 py-1 text-xs text-helios-dim transition-colors hover:text-asu-gold"
              >
                ← All games
              </button>
            </div>
            <GameStandings client={client} gameId={active.id} refreshToken={refreshToken}>
              {/* games-screen: the dark display of the cabinet — canvas, table AND
                  overlays share the dark tokens in both themes (games.css). */}
              <div className="games-screen relative shrink-0 self-center">
                {gate ? (
                  /* A rated cabinet can't open until we know what rating the
                   * session is continuing from, and a money cabinet can't open
                   * until we know what the subteam can afford. Sized to the
                   * table so the layout doesn't jump when it lands. */
                  <div className="games-crt">
                    <div
                      className={
                        "games-display flex w-[400px] items-center justify-center text-[10px] tracking-[0.2em] text-helios-dim " +
                        // Sized to the cabinet it stands in for, so the layout
                        // doesn't jump when the real table lands.
                        (isMoney(active.id) ? "h-[510px]" : "h-[420px]")
                      }
                    >
                      <span className="games-pulse">
                        {gate === "budget"
                          ? "OPENING THE SUBTEAM BUDGET…"
                          : "LOADING YOUR RATING…"}
                      </span>
                    </div>
                  </div>
                ) : (
                  <ActiveGame
                    key={run}
                    onGameOver={onGameOver}
                    paused={paused}
                    rating={carried ?? undefined}
                    money={money}
                  />
                )}
                {over && (
                  <GameOverOverlay
                    score={over.score}
                    status={over.status}
                    rated={over.rated}
                    delta={over.delta}
                    onRetrySubmit={retrySubmit}
                    onRestart={restart}
                    onBack={leave}
                  />
                )}
              </div>
            </GameStandings>
          </div>
        ) : (
          /* Lobby: one centered column — header, cabinet grid, and the
           * standings board beneath at the same width (with its own game
           * switcher), instead of a side tower fighting for horizontal room. */
          <div className="max-h-full w-full max-w-2xl overflow-y-auto px-1">
            <div className="mb-6">
              <div className="games-hazard mb-3 h-1 w-12 rounded-sm" />
              {/* The heading IS the section switcher: active section in gold,
               * the other room a dim click away. */}
              <div className="flex items-baseline gap-5">
                {SECTIONS.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => selectSection(s.id)}
                    className={
                      "games-display-heavy text-2xl tracking-[0.22em] transition-colors " +
                      (section === s.id
                        ? "text-asu-gold"
                        : "text-helios-muted hover:text-helios-dim")
                    }
                  >
                    {s.label}
                  </button>
                ))}
              </div>
              <p className="mt-1 text-xs text-helios-dim">
                {SECTIONS.find((s) => s.id === section)!.tagline}
              </p>
            </div>
            <div className="grid grid-cols-2 gap-4">
              {GAMES.filter((g) => g.category === section).map((g, i) => (
                <GameCard key={g.id} game={g} index={i} onPlay={() => play(g)} />
              ))}
            </div>
            <div className="mt-4 pb-2">
              {/* Each room has its own standings board: if the remembered
               * board game belongs to the other room, fall back to this
               * room's first game rather than showing a cross-room board. */}
              <LobbyStandings
                client={client}
                game={
                  categoryOf(boardGame) === section
                    ? boardGame
                    : gamesInCategory(section)[0]!.id
                }
                onGameChange={selectBoard}
                refreshToken={refreshToken}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
