import { useRef, useState } from "react";
import { IconAlertTriangle, IconEngine, IconFlag, IconFolderPlus, IconWaveSine, IconWheel } from "@tabler/icons-react";
import { canScan, isThin } from "@helios/paddock";
import { ModulePlaces, Place, PlaceHead, useCommands } from "../shell";
import { LoadingRows, dateText, type MenuItem } from "../kit";
import { HubProvider, useHub } from "./hub";
import { CyclesScreen } from "./Cycles";
import { DayScreen } from "./Day";
import { ImportScreen } from "./Import";
import { PartsScreen } from "./Parts";
import { Present } from "./Present";
import { ProblemsScreen } from "./Problems";
import { SeasonScreen, useNewDay } from "./Season";
import { TiresScreen } from "./Tires";
import { carMenu, useDayMenu } from "./menus";
import { newProblem } from "./new";
import "./paddock.css";

export function View() {
  return <HubProvider loading={<LoadingRows label="Reading the test days" />}><Body /></HubProvider>;
}
function Body() {
  const hub = useHub();
  const { place } = hub;
  const [presenting, setPresenting] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const newDay = useNewDay();
  useCommands(() => [
    { id: "paddock:read", title: "Read a testing folder", also: "import logs mileage", module: "paddock", why: canScan() ? null : "Needs the desktop app", run: () => void hub.read() },
    { id: "paddock:day", title: "Add a test day by hand", module: "paddock", run: () => void newDay() },
    { id: "paddock:problem", title: "Log a car problem", also: "failure broke", module: "paddock", run: () => void newProblem(hub) },
    { id: "paddock:present", title: "Present the season", also: "judges full window", module: "paddock", why: hub.sessions.length ? null : "There are no test days", run: () => setPresenting(true) },
    { id: "paddock:unit", title: hub.prefs.unit === "km" ? "Show miles in Paddock" : "Show kilometres in Paddock", also: "units", module: "paddock", run: () => hub.setPrefs({ unit: hub.prefs.unit === "km" ? "mi" : "km" }) },
    { id: "paddock:save", title: "Save Paddock's records to a file", also: "export backup share", module: "paddock", run: () => void hub.saveFile() },
    { id: "paddock:open", title: "Open a Paddock file", also: "import records", module: "paddock", run: () => file.current?.click() },
  ], [hub]);
  return (
    <div className="nx-pk nx-bn">
      <Places onOpenFile={() => file.current?.click()} />
      {place.at === "day" ? <DayScreen id={place.id} run={place.run} /> : place.at === "tires" ? <TiresScreen set={place.set} /> : place.at === "parts" ? <PartsScreen id={place.id} /> : place.at === "cycles" ? <CyclesScreen id={place.id} day={place.day} /> : place.at === "problems" ? <ProblemsScreen id={place.id} /> : place.at === "import" ? <ImportScreen /> : <SeasonScreen onPresent={() => setPresenting(true)} />}
      {presenting && <Present onClose={() => setPresenting(false)} />}
      <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void hub.openFile(f); }} />
    </div>
  );
}
function Places({ onOpenFile }: { onOpenFile: () => void }) {
  const hub = useHub();
  const { place, go, tires, issues, sessions } = hub;
  const dayMenu = useDayMenu();
  const due = tires.filter((t) => t.tire.status === "active" && (t.due || isThin(t))).length;
  const open = issues.filter((i) => !i.fixed_on).length;
  const menu = (): MenuItem[] => [
    ...(hub.cars.length > 1 ? [...carMenu(hub), "-" as const] : []),
    { head: "Distance in" }, ...(["km", "mi"] as const).map((u): MenuItem => ({ label: u === "km" ? "Kilometres" : "Miles", checked: hub.prefs.unit === u, run: () => hub.setPrefs({ unit: u }) })),
    "-", { label: "Save records to a file", run: () => void hub.saveFile() }, { label: "Open a Paddock file", run: onOpenFile },
  ];
  return (
    <ModulePlaces label="Paddock">
      <Place label="Season" icon={IconFlag} current={place.at === "season"} onOpen={() => go({ at: "season" })} menu={menu} />
      <Place label="Tires" icon={IconWheel} count={due || undefined} current={place.at === "tires"} onOpen={() => go({ at: "tires" })} />
      <Place label="Parts" icon={IconEngine} current={place.at === "parts"} onOpen={() => go({ at: "parts" })} />
      <Place label="Loading cycles" icon={IconWaveSine} current={place.at === "cycles"} onOpen={() => go({ at: "cycles" })} />
      <Place label="Problems" icon={IconAlertTriangle} count={open || undefined} current={place.at === "problems"} onOpen={() => go({ at: "problems" })} />
      {(hub.found || place.at === "import") && <Place label="Folder just read" icon={IconFolderPlus} current={place.at === "import"} onOpen={() => go({ at: "import" })} />}
      {sessions.length > 0 && <PlaceHead>Test days</PlaceHead>}
      {sessions.slice(0, 14).map((s) => <Place key={s.session.id} label={`${s.session.name}, ${dateText(s.session.date)}`} current={place.at === "day" && place.id === s.session.id} onOpen={() => go({ at: "day", id: s.session.id })} menu={() => dayMenu(s)} />)}
    </ModulePlaces>
  );
}
