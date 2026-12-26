import { useRef } from "react";
import { IconAdjustments, IconChartGridDots, IconDeviceGamepad2, IconRoute, IconScale } from "@tabler/icons-react";
import { ModulePlaces, Place, PlaceHead, useCommands } from "../shell";
import { LoadingRows, type MenuItem } from "../kit";
import { HubProvider, nameOf, useHub } from "./hub";
import { CarScreen } from "./Car";
import { CourseScreen } from "./Course";
import { RideScreen } from "./Ride";
import { SheetScreen } from "./Sheet";
import { SimScreen } from "./Sim";
import { StudyScreen } from "./Study";
import { setupMenu, useCarMenu } from "./menus";
import "./setup.css";

export function View() {
  return <HubProvider loading={<LoadingRows label="Reading the setups" />}><Body /></HubProvider>;
}
function Body() {
  const hub = useHub();
  const { place } = hub;
  const file = useRef<HTMLInputElement>(null);
  const newest = hub.mine.at(-1);
  useCommands(() => [
    { id: "setup:new", title: "New setup version", also: "copy the newest setup", module: "setup", why: hub.car ? null : "Add a car first", run: () => void hub.addSetup(newest).then((s) => s && hub.go({ at: "setup", id: s.id })) },
    { id: "setup:units", title: hub.units === "metric" ? "Show inches and pounds in Setup" : "Show metric in Setup", also: "units ride roll", module: "setup", run: () => hub.setUnits(hub.units === "metric" ? "imperial" : "metric") },
    { id: "setup:save", title: "Save setups to a file", also: "export backup share", module: "setup", run: () => void hub.saveFile() },
    { id: "setup:open", title: "Open a setup file", also: "import backup", module: "setup", run: () => file.current?.click() },
  ], [hub]);
  return (
    <div className="nx-su nx-bn">
      <Places />
      {place.at === "setup" ? <CarScreen id={place.id} /> : place.at === "ride" ? <RideScreen /> : place.at === "study" ? <StudyScreen /> : place.at === "sim" ? <SimScreen /> : place.at === "course" ? <CourseScreen id={place.id} /> : <SheetScreen key={hub.car?.id} />}
      <input id="nx-su-file" ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void hub.openFile(f); }} />
    </div>
  );
}
function Places() {
  const hub = useHub();
  const { place, go, mine } = hub;
  const carMenu = useCarMenu();
  const courses = (): MenuItem[] => hub.maps.map((m) => ({ label: m.name || "No name", run: () => go({ at: "course", id: m.id }) }));
  return (
    <ModulePlaces label="Setup">
      <Place label="Setup sheet" icon={IconAdjustments} current={place.at === "sheet"} onOpen={() => go({ at: "sheet" })} menu={carMenu} />
      <Place label="Ride and roll" icon={IconScale} current={place.at === "ride"} onOpen={() => go({ at: "ride" })} />
      <Place label="Study" icon={IconChartGridDots} current={place.at === "study"} onOpen={() => go({ at: "study" })} />
      <Place label="Sim runs" icon={IconDeviceGamepad2} current={place.at === "sim"} onOpen={() => go({ at: "sim" })} />
      <Place label="Courses" icon={IconRoute} current={place.at === "course"} onOpen={() => go({ at: "course" })} menu={hub.maps.length ? courses : undefined} />
      {mine.length > 0 && <PlaceHead>{hub.car!.name}</PlaceHead>}
      {[...mine].reverse().slice(0, 14).map((s) => <Place key={s.id} label={nameOf(s)} current={place.at === "setup" && place.id === s.id} onOpen={() => go({ at: "setup", id: s.id })} menu={() => setupMenu(hub, s)} />)}
    </ModulePlaces>
  );
}
