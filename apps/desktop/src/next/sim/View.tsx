import { useEffect, useMemo, useRef } from "react";
import { IconList, IconPlayerPlay, IconUser } from "@tabler/icons-react";
import { ModulePlaces, Place, PlaceHead, useCommands, useSearchSource, useShell, type SearchSource } from "../shell";
import { HubProvider, useHub } from "./hub";
import { BoardScreen } from "./Board";
import { RunsScreen } from "./Runs";
import { RunScreen } from "./Run";
import { LaunchScreen } from "./Launch";
import { CoursePic } from "./parts/CoursePic";
import { courses } from "./model/boards";
import "../cfd/cfd.css";
import "./sim.css";
import { simHits } from "./search";

export function View() {
  return <HubProvider><Body /></HubProvider>;
}

function Body() {
  const hub = useHub();
  const { place, c, cold } = hub;
  // Nobody has driven here: the first thing to do is drive. Anyone who has been here before stays where they were.
  const settled = useRef(false);
  const read = c.everRead && !(c.sync.kind === "syncing" && c.sync.at === null);
  useEffect(() => {
    if (settled.current || !read) return;
    settled.current = true;
    if (cold && !c.allRuns.length) hub.go({ at: "launch" }, { replace: true });
  }, [read]); // eslint-disable-line react-hooks/exhaustive-deps
  useCommands(() => [
    { id: "sim-again", title: "Read the team's times again", module: "sim", why: c.sync.kind === "signed-out" ? "Sign in" : null, run: () => { void c.refresh(); c.requestSync(); } },
  ], [c.sync.kind]);
  const { open } = useShell();
  const runs = c.allRuns;
  const source = useMemo((): SearchSource => ({
    id: "sim", label: "Sim", scope: "Runs read so far",
    search: (q) => simHits(q, runs, open),
  }), [runs, open]);
  useSearchSource(source);
  return (
    <div className="nx-sm nx-cf">
      <Places />
      {place.at === "board" ? <BoardScreen /> : place.at === "runs" ? <RunsScreen key={place.mine ? "mine" : "all"} /> : place.at === "run" ? <RunScreen id={place.run} /> : <LaunchScreen />}
    </div>
  );
}

function Places() {
  const hub = useHub();
  const { place, c, driver } = hub;
  const list = courses(c.allRuns);
  const mine = driver ? c.allRuns.filter((r) => r.driverId === driver.id).length : 0;
  const onBoard = place.at === "board" ? (place.track ?? "autocross") : null;
  return (
    <ModulePlaces label="Sim">
      <Place label="Launch simulator" icon={IconPlayerPlay} current={place.at === "launch"} onOpen={() => hub.go({ at: "launch" })} />
      <Place label="Runs" icon={IconList} count={c.allRuns.length || undefined} current={(place.at === "runs" && !place.mine) || place.at === "run"} onOpen={() => hub.go({ at: "runs" })} />
      {driver && <Place label="Yours" icon={IconUser} level={1} count={mine || undefined} current={place.at === "runs" && !!place.mine} onOpen={() => hub.go({ at: "runs", mine: true })} />}
      <PlaceHead>Leaderboards</PlaceHead>
      {list.slice(0, 14).map((t) => (
        <Place key={t.track} label={t.name} lead={<CoursePic track={t.track} w={16} h={12} stroke={1.4} />} current={onBoard === t.track} onOpen={() => hub.go({ at: "board", track: t.track })} menu={() => [{ label: "Open leaderboard", run: () => hub.go({ at: "board", track: t.track }) }, { label: "Drive it", run: () => hub.go({ at: "launch", track: t.track }) }]} />
      ))}
    </ModulePlaces>
  );
}
