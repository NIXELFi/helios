/* How far the car has gone, on which days, and what that says needs doing. */
import { useMemo, useRef, useState } from "react";
import { IconAlertTriangle, IconFolderPlus, IconPresentation } from "@tabler/icons-react";
import { averageFuel, record, reliability, speedOf, stageOf, today, type Stage, noTires, type SessionSummary } from "@helios/paddock";
import { CarPicture } from "../today/Hero";
import { ModuleBar } from "../shell";
import { Button, DataList, Empty, Facts, Icon, Inspector, Section, ToolButton, coldSelection, cx, dateText, only, plural, type Column, type DataListHandle, type Selection } from "../kit";
import { Frame } from "./Frame";
import { useHub } from "./hub";
import { SeasonStrip } from "./parts/SeasonStrip";
import { carMenu, useDayMenu } from "./menus";
import { hours, l100, sourceWords, stageName, weather } from "./words";

export function useNewDay() {
  const hub = useHub();
  return async () => {
    const s = { ...record(), car: hub.car || hub.cars[0] || "", name: "Test day", date: today(), location: "", condition: "dry" as const, folder: "", ambient_c: null, track_c: null, humidity_pct: null, wind_kmh: null, fuel_used_l: null, setup_id: "", tires: hub.sessions[0]?.session.tires ?? noTires(), notes: "" };
    await hub.put("sessions", [s], "Test day added.");
    hub.go({ at: "day", id: s.id });
  };
}

export function SeasonScreen({ onPresent }: { onPresent: () => void }) {
  const hub = useHub();
  const { sessions, total, dist } = hub;
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<Selection>(coldSelection(null));
  const list = useRef<DataListHandle>(null);
  const newDay = useNewDay();
  const menu = useDayMenu();
  const shown = useMemo(() => { const f = q.trim().toLowerCase(); return f ? sessions.filter((s) => `${s.session.name} ${s.session.location} ${s.session.date}`.toLowerCase().includes(f)) : sessions; }, [q, sessions]);
  // Once a competition is marked, the season reads as before, at and after it.
  const groups = useMemo(() => {
    const all = sessions.map((s) => s.session);
    const by = (["after", "competition", "before"] as Stage[]).map((k) => ({ id: k, title: stageName[k], items: shown.filter((s) => stageOf(s.session, all) === k) }));
    const none = shown.filter((s) => !stageOf(s.session, all));
    return none.length === shown.length ? [{ id: "all", items: shown }] : [...by.filter((g) => g.items.length).map((g) => ({ ...g, title: `${g.title}, ${dist(g.items.reduce((a, s) => a + s.km, 0))}` })), ...(none.length ? [{ id: "none", title: "Other cars", items: none }] : [])];
  }, [sessions, shown, dist]);
  const most = Math.max(0.001, ...sessions.map((s) => s.km));
  const columns = useMemo((): Column<SessionSummary>[] => [
    { id: "d", head: "Date", width: 92, winWidth: 98, cell: (s) => <span className="nx-num">{dateText(s.session.date, { column: true })}</span> },
    { id: "n", head: "Test day", width: "flex", min: 150, cell: (s) => <span className="nx-cut">{s.session.name}{s.session.location && <span className="nx-q">, {s.session.location}</span>}</span> },
    { id: "k", head: "Distance", width: 190, winWidth: 200, cell: (s) => s.km > 0 ? <span className="nx-pk-bar"><i style={{ width: Math.max(2, (s.km / most) * 90) }} /><span className="nx-num nx-b5">{dist(s.km)}</span></span> : <span className="nx-q">No logs</span> },
    { id: "r", head: "Runs", width: 50, align: "end", hideBelow: 560, cell: (s) => <span className="nx-num nx-q">{s.runs || ""}</span> },
    { id: "h", head: "Engine", width: 66, align: "end", hideBelow: 640, cell: (s) => <span className="nx-num nx-q">{s.engine_h > 0 ? hours(s.engine_h) : ""}</span> },
    { id: "f", head: "Fuel", headTip: "Litres per 100 km", width: 60, align: "end", hideBelow: 760, cell: (s) => <span className="nx-num nx-q">{s.l_per_100km != null ? s.l_per_100km.toFixed(1) : ""}</span> },
    { id: "w", head: "Air", width: 96, align: "end", hideBelow: 860, cell: (s) => <span className="nx-num nx-q">{weather(s.session)}</span> },
  ], [most, dist]);
  const any = sessions.length > 0;
  const first = [...sessions].reverse().find((s) => s.km > 0)?.session.date ?? sessions[sessions.length - 1]?.session.date;
  return (
    <>
      <ModuleBar title={hub.car || "Season"} sub={any ? plural(sessions.length, "test day") : "Nothing yet"} titleMenu={hub.cars.length > 1 ? () => carMenu(hub) : undefined}
        commands={<><ToolButton icon={IconFolderPlus} label="Read a testing folder" on={hub.reading} onClick={() => void hub.read()} /><ToolButton icon={IconPresentation} label="Present" onClick={onPresent} /></>}
        filter={{ value: q, onChange: setQ, placeholder: "Filter test days", onLeave: () => list.current?.focus() }} inspector={{ shown: hub.inspector, onChange: hub.setInspector }} />
      <Frame
        stage={
          <section className="nx-stage nx-onstage nx-bn-stage" aria-label="Season">
            <div className="nx-pk-car"><CarPicture /></div>
            <div className="nx-bn-hero">
              <h1 className="nx-bn-huge nx-num">{dist(total.km)}</h1>
              <p>{any ? `${hub.car || "All cars"} since ${dateText(first)}` : "Pick the folder a test was saved in. Helios reads every log and adds up the distance."}</p>
              {total.runs > 0 && <p className="nx-q nx-num">{plural(total.runs, "run")}, {hours(total.engine_h)} of engine</p>}
            </div>
            <div className="nx-bn-acts">
              <Button kind={any ? "plain" : "filled"} icon={IconFolderPlus} busy={hub.reading} onClick={() => void hub.read()}>Read a testing folder</Button>
            </div>
          </section>
        }
        body={<DataList ref={list} label="Test days" head columns={columns} groups={groups} getId={(s) => s.session.id} getLabel={(s) => s.session.name} describe={(s) => `${dateText(s.session.date)}, ${dist(s.km)}`} selection={sel} onSelect={setSel} multi={false}
          onOpen={(s) => hub.go({ at: "day", id: s.session.id })} menu={menu} backgroundMenu={() => [{ label: "Add a test day by hand", run: () => void newDay() }]} persist="paddock.days"
          empty={<Empty action={any ? <Button onClick={() => setQ("")}>Show all</Button> : <Button onClick={() => void newDay()}>Add a test day by hand</Button>}>{any ? "Nothing matches." : "No test days yet."}</Empty>} />}
        side={any ? <SeasonSide picked={sessions.find((s) => s.session.id === only(sel)) ?? null} /> : undefined}
        strip={any ? <SeasonStrip onOpen={(id) => hub.go({ at: "day", id })} /> : undefined}
      />
    </>
  );
}

function SeasonSide({ picked }: { picked: SessionSummary | null }) {
  const hub = useHub();
  const { dist, total, sessions, issues } = hub;
  const fuel = averageFuel(sessions);
  const r = reliability(issues, total.km);
  const speed = speedOf(sessions.flatMap((s) => s.rows.flatMap((x) => (x.counted && x.run.metrics ? [x.run.metrics] : []))));
  const copies = sessions.reduce((a, s) => a + s.copies, 0);
  return (
    <Inspector>
      {picked && <Section level={2} title={picked.session.name}><Facts rows={[["Date", dateText(picked.session.date)], ["Distance", dist(picked.km)], ["Runs", picked.runs || null], ["Air", weather(picked.session) || null]]} /><div className="nx-actions nx-bn-gap"><Button onClick={() => hub.go({ at: "day", id: picked.session.id })}>Open</Button></div></Section>}
      <Section level={2} title="Needs doing" count={hub.todo.length || undefined}>
        {hub.todo.length ? <TodoList /> : <p className="nx-q">Nothing right now.</p>}
      </Section>
      <Section level={2} title="Season">
        <Facts rows={[
          ["Distance", dist(total.km)],
          ["Engine", total.engine_h > 0 ? hours(total.engine_h) : null],
          ["Fuel", fuel != null ? l100(fuel) : null],
          ["Problems", issues.length ? `${r.open} open, ${issues.length - r.open} fixed` : null],
          ["Between failures", r.km_per_failure != null ? dist(r.km_per_failure) : null],
          ["Measured by", speed && speed.distance_m > 0 ? sourceWords(speed) : null],
          ["Could be off by", speed && speed.uncertainty_m >= 50 ? dist(speed.uncertainty_m / 1000) : null],
          ["Copies", copies ? `${plural(copies, "log")} found twice and counted once` : null],
        ]} />
      </Section>
    </Inspector>
  );
}
export function TodoList() {
  const hub = useHub();
  return <div className="nx-pk-todo">{hub.todo.map((t) => (
    <button key={t.id} type="button" onClick={() => hub.go(t.to)}>
      <span className={cx("nx-b5", t.danger && "nx-danger")}>{t.danger && <Icon as={IconAlertTriangle} size={14} />}{t.title}</span>
      <span className="nx-q nx-s12">{t.fact}</span>
    </button>
  ))}</div>;
}
