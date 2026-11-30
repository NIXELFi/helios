import { useRef } from "react";
import type { SupabaseClient } from "@helios/auth";
import { isMoney, type Budget, type GameId, type LeaderboardEntry } from "../../modules/games/api";
import { useLeaderboardData, type Tab } from "../../modules/games/components/standings";
import { gamesInCategory, type GameCategory, type GameDef } from "../../modules/games/registry";
import { Button, cx, openContextMenu, useIsDark, count } from "../kit";
import cabinetLight from "./art/cabinet-light.webp";
import cabinetDark from "./art/cabinet-dark.webp";
import tableLight from "./art/table-light.webp";
import tableDark from "./art/table-dark.webp";
import { Attract } from "./Attract";
import { BoardHead, Chips, Moved, People, Teams } from "./Boards";
import { useBudgets, useLedger } from "./data";
import { maxBet } from "../../modules/games/money";
import { cabinetFact, purseOf, standing } from "./model";

export interface LobbyProps {
  client: SupabaseClient;
  room: GameCategory;
  game: GameDef;
  tab: Tab;
  token: number;
  me: string | null;
  myTeam: string | null;
  live: boolean;
  /** What a table said this session. The lobby itself never asks for it: asking opens an account of chips. */
  budget: Budget | null;
  onPick: (g: GameId) => void;
  onPlay: (g: GameDef) => void;
}

/** The room: its games above, who leads them below. */
export function Lobby(p: LobbyProps) {
  const { client, room, game, tab, token, me, myTeam } = p;
  const list = gamesInCategory(room);
  const board = useLeaderboardData(client, tab, game.id, token);
  const teams = useLeaderboardData(client, "subteams", list[0]!.id, token);
  const money = room === "casino";
  const chips = useBudgets(client, token, p.live && money);
  const row = purseOf(chips.load.state === "data" ? chips.load.data : null, myTeam);
  const purse = p.budget ?? (row && { ...row, maxBet: maxBet(row.balance) });
  return (
    <div className="nx-gm">
      <Shelf {...p} list={list} purse={purse} />
      <div className={cx("nx-gm-low", money && "nx-gm-casino")}>
        {money && <CasinoTeams {...p} q={chips} />}
        <section className="nx-gm-st" aria-label={`Standings, ${game.title}`} data-pane>
          <BoardHead title={game.title} fact={money ? (tab === "weekly" ? "Won and lost this week" : "Won and lost") : (tab === "weekly" ? standing(board.entries, me)?.replace("played it", "played it this week") : standing(board.entries, me))}>
            {!money && <Button kind="filled" keys="Enter" onClick={() => p.onPlay(game)}>Play {game.title}</Button>}
          </BoardHead>
          <div className="nx-gm-list nx-scroll">
            <People entries={board.entries} loading={board.loading} error={board.error} retry={board.retry} me={me} money={isMoney(game.id)} narrow={money} />
          </div>
        </section>
        {money ? (
          <CasinoMoved {...p} />
        ) : (
          <section className="nx-gm-tm" aria-label="Subteams" data-pane>
            <BoardHead title="Subteams" fact="Points, all games" />
            <div className="nx-gm-list nx-scroll">
              <Teams list={teams.subteams} loading={teams.loading} error={teams.error} retry={teams.retry} myTeam={myTeam} />
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

function CasinoTeams({ q, myTeam }: LobbyProps & { q: ReturnType<typeof useBudgets> }) {
  return (
    <section className="nx-gm-st" aria-label="Chips" data-pane>
      <BoardHead title="Chips" fact="By subteam" />
      <div className="nx-gm-list nx-scroll"><Chips load={q.load} retry={q.retry} myTeam={myTeam} /></div>
    </section>
  );
}
function CasinoMoved({ client, token, me, live }: LobbyProps) {
  const q = useLedger(client, token, live);
  return (
    <section className="nx-gm-tm" aria-label="What moved" data-pane>
      <BoardHead title="What moved" fact="Everyone" />
      <div className="nx-gm-list nx-scroll"><Moved load={q.load} retry={q.retry} me={me} /></div>
    </section>
  );
}

function Shelf(p: LobbyProps & { list: GameDef[]; purse: Budget | null }) {
  const { list, room, purse } = p;
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div className={cx("nx-stage nx-onstage nx-gm-stage", room === "casino" && "nx-gm-cstage")}>
      {room === "casino" && (
        <div className="nx-gm-purse">
          {purse && (
            <>
              <div className="nx-h-big nx-num">{count(purse.balance)}</div>
              <div className="nx-q">chips, {purse.subteam}.</div>
              <div className="nx-q">{purse.maxBet > 0 ? `One bet is ${count(purse.maxBet)} at most.` : "No bet is possible. An admin can add chips."}</div>
            </>
          )}
        </div>
      )}
      <div
        ref={ref}
        className="nx-gm-row"
        data-pane
        role="listbox"
        aria-label={room === "casino" ? "Casino" : "Arcade"}
        aria-orientation="horizontal"
        onKeyDown={(e) => {
          const i = list.findIndex((g) => g.id === p.game.id);
          const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
          if (e.key === "Enter") p.onPlay(p.game);
          else if (d && list[i + d]) {
            p.onPick(list[i + d]!.id);
            ref.current?.querySelector<HTMLElement>(`[data-game="${list[i + d]!.id}"]`)?.focus();
          } else return;
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        {list.map((g) => <Cabinet key={g.id} {...p} g={g} />)}
      </div>
    </div>
  );
}

function Cabinet({ g, client, token, tab, me, game, room, onPick, onPlay }: LobbyProps & { g: GameDef }) {
  const dark = useIsDark();
  const board = useLeaderboardData(client, tab, g.id, token);
  const on = g.id === game.id;
  const table = g.id === "blackjack";
  const fact = room === "casino" ? null : cabinetFact(board.entries as readonly LeaderboardEntry[] | null, me);
  return (
    <div
      className={cx("nx-gm-cab", on && "nx-on", table && "nx-gm-tablecab")}
      role="option"
      aria-selected={on}
      aria-label={[g.title, fact].filter(Boolean).join(", ")}
      tabIndex={on ? 0 : -1}
      data-game={g.id}
      onClick={() => onPick(g.id)}
      onDoubleClick={() => onPlay(g)}
      onContextMenu={(e) => openContextMenu(e, [{ label: `Play ${g.title}`, keys: "Enter", run: () => onPlay(g) }, { label: "Show standings", run: () => onPick(g.id) }])}
    >
      <span className="nx-gm-box"><span className="nx-gm-in">
        <img src={table ? (dark ? tableDark : tableLight) : dark ? cabinetDark : cabinetLight} alt="" draggable={false} decoding="async" />
        {!table && <><span className="nx-gm-marq" aria-hidden><span>{g.title}</span></span><span className="nx-gm-screen"><Attract game={g.id} /></span></>}
      </span></span>
      <span className="nx-gm-lab">
        <span className="nx-b6 nx-cut nx-block">{g.title}</span>
        <span className="nx-q nx-s12 nx-num nx-cut nx-block">{fact ?? (room === "casino" ? g.blurb.split(".")[0] : "\u00A0")}</span>
      </span>
      {room === "casino" && (
        <span className="nx-gm-play">
          <Button small tabIndex={-1} onClick={(e) => { e.stopPropagation(); onPlay(g); }}>Open</Button>
        </span>
      )}
    </div>
  );
}
