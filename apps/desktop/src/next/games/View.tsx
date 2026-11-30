import { useCallback, useEffect, useRef, useState } from "react";
import { IconCards, IconDeviceGamepad2, IconLayoutGrid, IconPlayerPause, IconPlayerPlay, IconRefresh } from "@tabler/icons-react";
import { isMoney, type Budget, type GameId } from "../../modules/games/api";
import { GAMES, gamesInCategory, type GameCategory, type GameDef } from "../../modules/games/registry";
import { useGameSession } from "../../modules/games/useGameSession";
import type { Tab } from "../../modules/games/components/standings";
import { useHeliosAuth, userSubteam } from "../../auth/AuthShell";
import { LoadingRows, ToolButton, useMedia, useOverlayOpen, useStored } from "../kit";
import { ModuleBar, ModulePlaces, Place, useBusy, useCommands, useModuleActive, useModuleKeys, useModulePlace } from "../shell";
import { useTeamNames } from "./data";
import { Lobby } from "./Lobby";
import { Table } from "./Table";
import "./games.css";

type GPlace = { room: GameCategory; game?: GameId } | { play: GameId };
const ROOM: Record<GameCategory, string> = { arcade: "Arcade", casino: "Casino" };
const def = (id: GameId): GameDef | undefined => GAMES.find((g) => g.id === id);

export function View() {
  const { client, user } = useHeliosAuth();
  if (!client || !user) return <LoadingRows />;
  return <Games client={client} me={user.id} myTeam={userSubteam(user)} />;
}

function Games({ client, me, myTeam }: { client: NonNullable<ReturnType<typeof useHeliosAuth>["client"]>; me: string; myTeam: string | null }) {
  const onScreen = useModuleActive();
  const overlay = useOverlayOpen();
  const [held, setHeld] = useState(false);
  const [place, go, cold] = useModulePlace<GPlace>("games", { room: "arcade" });
  const [week, setWeek] = useState(false);
  const [details, setDetails] = useStored<boolean>("helios.next.games.details", true);
  const [asking, setAsking] = useState(false);
  const roomy = useMedia("(min-width: 1100px)");
  const paused = !onScreen || overlay || held || asking;
  const g = useGameSession(client, paused);
  useTeamNames();
  const tab: Tab = week ? "weekly" : "alltime";
  const playing = g.active;
  const money = playing ? isMoney(playing.id) : false;

  // The place says where; chips on the table say whether. A hand is never left without asking.
  const wantPlay = "play" in place && !cold ? place.play : null;
  useEffect(() => {
    if (wantPlay && wantPlay !== playing?.id) {
      if (playing && g.hand) return setAsking(true);
      const d = def(wantPlay);
      if (d) g.play(d);
      setHeld(false);
      setAsking(false);
    } else if (!wantPlay && playing) {
      if (g.hand) setAsking(true);
      else g.leave();
    } else setAsking(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantPlay, playing?.id]);
  // Cashing out closes the table by itself: the place follows.
  const was = useRef(playing?.id ?? null);
  useEffect(() => {
    const before = was.current;
    was.current = playing?.id ?? null;
    if (before && !playing && wantPlay === before) go({ room: def(before)?.category ?? "arcade", game: before });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing?.id]);

  const room: GameCategory = "play" in place ? (def(place.play)?.category ?? "arcade") : place.room;
  const picked: GameDef = (() => {
    const id = "play" in place ? place.play : (place.game ?? g.boardGame);
    const d = def(id);
    return d && d.category === room ? d : gamesInCategory(room)[0]!;
  })();

  const pick = useCallback((id: GameId) => {
    g.selectBoard(id);
    go({ room: def(id)!.category, game: id }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [go]);
  const open = useCallback((d: GameDef) => go({ play: d.id }), [go]);
  const toRoom = (r: GameCategory, game?: GameId) => {
    g.selectSection(r);
    go({ room: r, game });
  };
  const all = () => toRoom(playing?.category ?? room, playing?.id);
  const leaveNow = () => {
    setAsking(false);
    g.leave();
    const d = wantPlay ? def(wantPlay) : null;
    if (d) g.play(d);
  };
  const stay = () => {
    setAsking(false);
    if (playing && wantPlay !== playing.id) go({ play: playing.id });
  };

  const running = !!playing && !g.over && !g.gate;
  useBusy("games:hand", g.hand ? "A blackjack hand is open" : null);
  // Paused or behind another module it is still a run to lose.
  useBusy("games:run", running && !money ? `${playing?.title} ${onScreen && !held ? "is being played" : "is paused"}` : null);

  // Another window has the keyboard: an arcade run waits for the person.
  useEffect(() => {
    if (!running || money) return;
    const off = () => setHeld(true);
    window.addEventListener("blur", off);
    return () => window.removeEventListener("blur", off);
  }, [running, money]);

  useModuleKeys({
    Escape: playing ? () => {
      if (asking) return stay();
      if (running && !money) return setHeld((h) => !h);
      if (g.over?.status === "submitting") return;
      all();
    } : null,
    Enter: !playing ? () => {
      if (document.activeElement && document.activeElement !== document.body && !document.activeElement.closest("[data-pane]")) return false;
      open(picked);
    } : null,
  });
  useCommands(
    () => GAMES.map((d) => ({ id: `games.${d.id}`, title: `Play ${d.title}`, also: `game ${d.category}`, icon: d.icon, module: "games" as const, run: () => open(d) })),
    [open],
  );

  // The last thing a table said about the chips, for the lobby.
  const [purse, setPurse] = useState<Budget | null>(null);
  useEffect(() => {
    if (g.budget) setPurse(g.budget);
  }, [g.budget]);

  const views = { label: "Standings", value: week ? ("week" as const) : ("all" as const), onChange: (v: "week" | "all") => setWeek(v === "week"), items: [{ id: "all" as const, label: "All time" }, { id: "week" as const, label: "This week" }] };
  return (
    <>
      <ModuleBar
        title={playing ? playing.title : ROOM[room]}
        sub={playing ? ROOM[playing.category] : undefined}
        titleMenu={playing ? () => [{ label: "Arcade", run: () => toRoom("arcade") }, { label: "Casino", run: () => toRoom("casino") }] : undefined}
        views={playing ? undefined : views}
        commands={
          playing ? (
            <>
              <ToolButton icon={IconLayoutGrid} label="All games" why={g.over?.status === "submitting" ? "Your score is being sent" : null} onClick={all} />
              {!money && <ToolButton icon={held ? IconPlayerPlay : IconPlayerPause} label={held ? "Go on" : "Pause"} keys="Escape" why={running ? null : "Nothing is running"} onClick={() => setHeld(!held)} />}
              {!money && <ToolButton icon={IconRefresh} label="Start again" tip="Start again, without this run" why={g.over?.status === "submitting" ? "Your score is being sent" : null} onClick={() => { setHeld(false); g.restart(); }} />}
            </>
          ) : undefined
        }
        inspector={playing && roomy ? { shown: details, onChange: setDetails } : undefined}
      />
      <ModulePlaces label="Games">
        {(["arcade", "casino"] as const).map((r) => (
          <RoomPlaces key={r} room={r} current={!playing && room === r && !("play" in place && !cold)} playing={playing?.id ?? null} onRoom={() => toRoom(r)} onGame={open} onPick={(id) => toRoom(r, id)} />
        ))}
      </ModulePlaces>
      {playing ? (
        <Table client={client} g={g} paused={paused} held={held && running && !money} onResume={() => setHeld(false)} tab={tab} me={me} live={onScreen} details={details && roomy} asking={asking} onStay={stay} onLeave={leaveNow} onAll={all} />
      ) : (
        <Lobby client={client} room={room} game={picked} tab={tab} token={g.refreshToken} me={me} myTeam={purse?.subteam ?? myTeam} live={onScreen} budget={purse} onPick={pick} onPlay={open} />
      )}
    </>
  );
}

function RoomPlaces({ room, current, playing, onRoom, onGame, onPick }: { room: GameCategory; current: boolean; playing: GameId | null; onRoom: () => void; onGame: (d: GameDef) => void; onPick: (id: GameId) => void }) {
  return (
    <>
      <Place label={ROOM[room]} icon={room === "casino" ? IconCards : IconDeviceGamepad2} current={current} onOpen={onRoom} />
      {gamesInCategory(room).map((d) => (
        <Place key={d.id} level={1} icon={d.icon} label={d.title} current={playing === d.id} onOpen={() => onGame(d)} menu={() => [{ label: `Play ${d.title}`, run: () => onGame(d) }, { label: "Show standings", run: () => onPick(d.id) }]} />
      ))}
    </>
  );
}
