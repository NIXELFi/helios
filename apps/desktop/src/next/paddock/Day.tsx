/* One test day: the course it drove, its runs, and the conditions that go with them. */
import { useEffect, useMemo, useRef, useState } from "react";
import { IconChevronLeft, IconChevronRight, IconDots, IconPlus } from "@tabler/icons-react";
import { useSetupList } from "@helios/setup/db";
import { CORNERS, RUNNING_LABEL, runningOf, type Running, minutes, noTires, oilShare, record, speedOf, toKm, type CheckKey, type Condition, type CornerSum, type CountedRun, type Fitment, type Run, type SessionSummary, type SpeedSummary } from "@helios/paddock";
import { ModuleBar } from "../shell";
import { Checkbox, DataList, Empty, Facts, Inspector, NumberField, Popup, Section, ToolButton, coldSelection, cx, dateText, handSelection, only, openMenu, plural, useSize, type Column, type MenuItem, type Option, type Selection } from "../kit";
import { Frame } from "./Frame";
import { useHub } from "./hub";
import { useDayMenu } from "./menus";
import { Course } from "./parts/Course";
import { DateLine, Line, NumLine, PickLine, TextLine, Words } from "../bench/Form";
import { clock, cornerName, faultOf, howFar, hours, isDriven, l100, sourceName, whyNot } from "./words";

export function DayScreen({ id, run: asked }: { id: string; run?: string | null }) {
  const hub = useHub();
  const { dist, sessions } = hub;
  const i = sessions.findIndex((s) => s.session.id === id);
  const day = sessions[i] ?? null;
  const [sel, setSel] = useState<Selection>(coldSelection(asked ?? null));
  const [all, setAll] = useState(false);
  const menu = useDayMenu();
  useEffect(() => setSel(coldSelection(asked ?? null)), [id, asked]);
  const rows = day?.rows ?? [];
  const shown = useMemo(() => (all ? rows : rows.filter(isDriven)), [all, rows]);
  const hidden = rows.length - rows.filter(isDriven).length;
  const run = rows.find((r) => r.run.id === only(sel)) ?? null;
  const most = Math.max(0.001, ...rows.map((r) => r.km));
  const columns = useMemo((): Column<CountedRun>[] => [
    { id: "n", head: "Run", width: "flex", min: 80, cell: (r) => <span className={cx("nx-num nx-cut", !isDriven(r) && "nx-q")}>{r.run.name}</span> },
    { id: "d", head: "Driver", width: "flex", min: 90, cell: (r) => <span className="nx-cut">{r.run.driver}</span> },
    { id: "k", head: "Distance", width: 190, winWidth: 196, cell: (r) => { const no = whyNot(r); return no ? <span className="nx-q nx-cut" data-tip={no}>{no}</span> : <span className="nx-pk-bar"><i style={{ width: Math.max(2, (r.km / most) * 90) }} /><span className="nx-num nx-b5">{dist(r.km)}</span></span>; } },
    { id: "t", head: "Engine on", width: 74, align: "end", hideBelow: 540, cell: (r) => <span className="nx-num nx-q">{r.run.metrics ? clock(r.run.metrics.engineS) : ""}</span> },
    { id: "v", head: "Top", headTip: "Top speed, km/h", width: 46, align: "end", hideBelow: 600, cell: (r) => <span className="nx-num nx-q">{isDriven(r) && r.run.metrics ? Math.round(r.run.metrics.maxSpeedKmh) : ""}</span> },
    { id: "c", head: "Coolant", headTip: "Hottest, °C", width: 62, align: "end", hideBelow: 680, cell: (r) => <span className="nx-num nx-q">{isDriven(r) && r.run.metrics?.maxCoolantC != null ? Math.round(r.run.metrics.maxCoolantC) : ""}</span> },
    { id: "o", head: "Low oil", headTip: "Time with oil pressure under 100 kPa, above 4000 rpm", width: 66, align: "end", hideBelow: 760, cell: (r) => { const s = isDriven(r) ? r.run.metrics?.lowOilS ?? 0 : 0; return s >= 1 ? <span className="nx-num nx-danger">{minutes(s)}</span> : ""; } },
  ], [most, dist]);
  if (!day) return <><ModuleBar title="Test day" /><Empty>This test day is no longer here.</Empty></>;
  const s = day.session;
  const paths = rows.filter((r) => isDriven(r) || r.copyOf).flatMap((r) => (r.run.gps_path ? [r] : []));
  const on = run ? paths.filter((r) => r.run.id === run.run.id) : paths;
  const addRun = async () => {
    const r: Run = { ...record(), session_id: s.id, name: `By hand ${rows.filter((x) => !x.run.metrics).length + 1}`, path: "", fingerprint: "", driver: "", excluded: false, distance_override_m: 0, tires: null, metrics: null };
    await hub.put("runs", [r], "Run added. Type its distance at the right.");
    setAll(true);
    setSel(handSelection(r.id));
  };
  const older = sessions[i + 1], newer = sessions[i - 1];
  const more = (): MenuItem[] => [{ label: "Add a run by hand", run: () => void addRun() }, "-", ...menu(day).slice(1)];
  const oil = oilShare(day);
  return (
    <>
      <ModuleBar title={s.name} sub={`${dateText(s.date)}, ${dist(day.km)}`}
        titleMenu={() => [{ label: hub.car || "Season", run: () => hub.go({ at: "season" }) }]}
        commands={<><ToolButton icon={IconPlus} label="Add a run by hand" onClick={() => void addRun()} /><ToolButton icon={IconDots} label="More" menu onClick={(e) => openMenu(e.currentTarget, more(), { align: "end" })} /></>}
        inspector={{ shown: hub.inspector, onChange: hub.setInspector }} />
      <Frame
        stage={
          <section className="nx-stage nx-onstage nx-bn-stage" aria-label="Course">
            {run && !on.length && paths.length > 0 && <DayCourse on={on} all={paths} label={`Where the car drove at ${s.name}`} />}
            {on.length > 0
              ? <DayCourse on={on} all={paths} label={`Where the car drove at ${s.name}`} />
              : <p className={cx("nx-pk-noline nx-q", paths.length > 0 && "nx-pk-low")}>{day.km > 0 ? (run ? "This run logged no GPS position. Faint is the rest of the day." : "No GPS position was logged, so there is no course to draw.") : "The course is drawn from the logs' GPS."}</p>}
            <div className="nx-bn-hero">
              <h1 className="nx-bn-huge nx-num">{dist(run ? run.km : day.km)}</h1>
              <p>{run ? `Run ${run.run.name}${run.run.driver ? `, ${run.run.driver}` : ""}` : `${plural(day.runs, "run")}, ${hours(day.engine_h)} of engine`}</p>
              {!run && day.l_per_100km != null && <p className="nx-q nx-num">{l100(day.l_per_100km)}</p>}
              {!run && oil != null && <p className="nx-danger nx-b5">Low oil pressure for {minutes(day.low_oil_s!)}</p>}
            </div>
            <div className="nx-bn-acts nx-bn-steps">
              <ToolButton icon={IconChevronLeft} label="Earlier test day" why={older ? null : "This is the first"} onClick={() => older && hub.go({ at: "day", id: older.session.id }, { replace: true })} />
              <ToolButton icon={IconChevronRight} label="Later test day" why={newer ? null : "This is the last"} onClick={() => newer && hub.go({ at: "day", id: newer.session.id }, { replace: true })} />
            </div>
          </section>
        }
        body={<>
          <DataList label="Runs" head columns={columns} groups={[{ id: "r", items: shown }]} getId={(r) => r.run.id} getLabel={(r) => r.run.name} describe={(r) => whyNot(r) ?? dist(r.km)} selection={sel} onSelect={setSel} multi={false} persist="paddock.runs"
            onKey={(e) => { if (e.key === "Escape" && only(sel)) { setSel(coldSelection(null)); return true; } return false; }}
            menu={(r) => [
              { label: r.run.excluded ? "Count it" : "Leave it out", why: r.copyOf ? "It is a copy and already counts once" : null, run: () => hub.edit("runs", r.run.id, { excluded: !r.run.excluded }) },
              "-", { label: "Delete", run: () => void hub.remove({ runs: [r.run.id], histories: [r.run.id] }, `Run ${r.run.name} deleted. Its log is untouched.`) },
            ]}
            empty={<Empty>{rows.length ? "No run here moved the car." : "No runs yet."}</Empty>} />
          {hidden > 0 && <div className="nx-bn-foot"><Checkbox checked={all} onChange={setAll}>Show {plural(hidden, "log")} that add no distance</Checkbox></div>}
        </>}
        side={<DaySide day={day} run={run} onDay={() => setSel(coldSelection(null))} />}
        strip={rows.some(isDriven) ? <RunStrip rows={rows.filter(isDriven)} value={run?.run.id ?? null} onPick={(r) => setSel(r ? handSelection(r) : coldSelection(null))} /> : undefined}
      />
    </>
  );
}
function DayCourse({ on, all, label }: { on: CountedRun[]; all: CountedRun[]; label: string }) {
  const key = `${on.map((r) => r.run.id).join()}|${all.length}`;
  const p = useMemo(() => ({ on: on.map((r) => r.run.gps_path!), dim: all.filter((r) => !on.includes(r)).map((r) => r.run.gps_path!) }), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return <Course paths={p.on} dim={p.dim} pad={{ l: 270, r: 40, t: 28, b: 34 }} label={label} />;
}

/** Runs in order: as wide as they were long in time, as tall as they went far. */
function RunStrip({ rows, value, onPick }: { rows: CountedRun[]; value: string | null; onPick: (id: string | null) => void }) {
  const { dist } = useHub();
  const [box, { w }] = useSize<HTMLDivElement>();
  const most = Math.max(...rows.map((r) => r.km));
  const secs = rows.map((r) => Math.max(60, r.run.metrics?.durationS ?? 300));
  const sum = secs.reduce((a, b) => a + b, 0);
  return (
    <div className="nx-bn-stripwrap">
      <div className="nx-striphead"><span className="nx-b6">Runs</span><span className="nx-q">Wider is longer in time, taller is farther</span></div>
      <div ref={box} className="nx-pk-runs">
        {rows.map((r, i) => (
          <button key={r.run.id} type="button" aria-pressed={value === r.run.id} style={{ flex: `${Math.max(secs[i]! / sum, 34 / Math.max(1, w))} 1 0` }} data-tip={`Run ${r.run.name}, ${dist(r.km)}`} aria-label={`Run ${r.run.name}, ${dist(r.km)}`} onClick={() => onPick(value === r.run.id ? null : r.run.id)}>
            <span><i style={{ height: `${Math.max(4, (r.km / most) * 100)}%` }} /></span>
            <span className="nx-num nx-s12 nx-cut">{r.run.name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function DaySide({ day, run, onDay }: { day: SessionSummary; run: CountedRun | null; onDay: () => void }) {
  const hub = useHub();
  const s = day.session;
  const set = (p: Partial<typeof s>) => hub.edit("sessions", s.id, p);
  const m = run?.run.metrics;
  return (
    <Inspector>
      {run && (
        <Section level={2} title={`Run ${run.run.name}`} command={<button type="button" className="nx-cmd" onClick={onDay}>Whole day</button>}>
          <div className="nx-bn-form">
            <TextLine label="Driver" value={run.run.driver} onCommit={(driver) => hub.edit("runs", run.run.id, { driver })} />
            <Line label="Distance" note={howFar(run)}><NumberField small allowEmpty label="Distance" unit={hub.prefs.unit} min={0} value={+Number(hub.dist(run.km, 2).split(" ")[0]!.replace(/,/g, "")).toFixed(2)} onCommit={(v) => hub.edit("runs", run.run.id, { distance_override_m: v == null ? null : toKm(v, hub.prefs.unit) * 1000 })} /></Line>
          </div>
          <TiresOn label="Tires" fit={run.run.tires ?? s.tires} onPick={(tires) => hub.edit("runs", run.run.id, { tires })} own={!!run.run.tires} />
          <Facts rows={[
            m && ["Engine on", clock(m.engineS)], m && ["Top speed", `${Math.round(m.maxSpeedKmh)} km/h`], m?.maxRpm ? ["Most rpm", Math.round(m.maxRpm).toLocaleString("en-US")] : null,
            m?.maxCoolantC != null && ["Coolant", `${Math.round(m.maxCoolantC)} °C most`], m?.maxOilTempC != null && ["Oil", `${Math.round(m.maxOilTempC)} °C most`],
            m?.lowOilS != null && m.lowOilS >= 1 && ["Oil pressure", <span className="nx-danger">Under 100 kPa for {minutes(m.lowOilS)} of {minutes(m.loadedS ?? 0)} above 4000 rpm</span>],
            m?.minBatteryV != null && ["Battery", `${m.minBatteryV.toFixed(1)} V least`], !!run.run.path && ["Log", run.run.path],
          ]} />
        </Section>
      )}
      {run && <SpeedPart speed={m ? speedOf([m]) : null} old={!!m} />}
      <Section level={2} title={run ? "Test day" : undefined}>
        <div className="nx-bn-form">
          <TextLine label="Name" value={s.name} onCommit={(name) => set({ name })} validate={(v) => (v.trim() ? null : "It needs a name")} />
          <DateLine label="Date" value={s.date} onCommit={(date) => set({ date })} />
          <TextLine label="Car" value={s.car} onCommit={(car) => set({ car })} validate={(v) => (v.trim() ? null : "It needs a car")} />
          <PickLine<Running> label="Running" value={runningOf(s)} options={(Object.keys(RUNNING_LABEL) as Running[]).map((id) => ({ id, label: RUNNING_LABEL[id] }))} onChange={(running) => set({ running })} />
          <Line label="Event"><Checkbox checked={!!s.competition} onChange={(competition) => set({ competition })}>Competition</Checkbox></Line>
          <TextLine label="Place" value={s.location} placeholder="Where it was" onCommit={(location) => set({ location })} />
        </div>
      </Section>
      <Section title="Fuel">
        <div className="nx-bn-form"><NumLine label="Used" unit="L" value={s.fuel_used_l} onCommit={(v) => set({ fuel_used_l: v })} note={day.l_per_100km != null ? l100(day.l_per_100km) : "What it took to fill it up again"} /></div>
      </Section>
      <Section title="Conditions">
        <div className="nx-bn-form">
          <PickLine<Condition> label="Surface" value={s.condition} options={[{ id: "dry", label: "Dry" }, { id: "damp", label: "Damp" }, { id: "wet", label: "Wet" }]} onChange={(condition) => set({ condition })} />
          <NumLine label="Air" unit="°C" min={-30} max={60} value={s.ambient_c} onCommit={(v) => set({ ambient_c: v })} />
          <NumLine label="Track" unit="°C" min={-30} max={90} value={s.track_c} onCommit={(v) => set({ track_c: v })} />
          <NumLine label="Humidity" unit="%" max={100} value={s.humidity_pct} onCommit={(v) => set({ humidity_pct: v })} />
          <NumLine label="Wind" unit="km/h" value={s.wind_kmh} onCommit={(v) => set({ wind_kmh: v })} />
        </div>
      </Section>
      <Section title="Car">
        <TiresOn label="Tires" fit={s.tires} onPick={(tires) => set({ tires: tires ?? noTires() })} />
        <SetupPick value={s.setup_id} onChange={(setup_id) => set({ setup_id })} />
      </Section>
      {day.corners && <CornersPart c={day.corners} onCycles={() => hub.go({ at: "cycles", day: s.id })} />}
      <Section title="Notes"><Words label="Notes" value={s.notes} placeholder="What was tried, and what came of it" onCommit={(notes) => set({ notes })} /></Section>
      {!run && <SpeedPart speed={day.speed} old={day.rows.some((r) => r.run.metrics)} />}
      <Section title="Logs"><Facts rows={[
        ["Copies", day.copies ? `${plural(day.copies, "log")} already counted on an earlier day` : null], ["Folder", s.folder || null]]} /></Section>
    </Inspector>
  );
}

const CHECK: Record<CheckKey, string> = { rollFront: "Front roll, mm per g", rollRear: "Rear roll, mm per g", dive: "Front dive, mm per g", squat: "Rear squat, mm per g", sinkFront: "Front sink at 72 km/h, mm", sinkRear: "Rear sink at 72 km/h, mm", body: "Roll by gyro, ° per g" };
/** The hardest loads of the day, and how far the car was from its setup sheet. */
function CornersPart({ c, onCycles }: { c: CornerSum; onCycles: () => void }) {
  const N = (v: number) => `${Math.round(v).toLocaleString("en-US")} N`;
  const tire = c.most_n && c.most_n.indexOf(Math.max(...c.most_n));
  return (
    <Section title="Corners" command={<button type="button" className="nx-cmd" onClick={onCycles}>Show the loading cycles</button>}>
      <Facts rows={[
        ["Hardest", `${Math.max(c.most_left_g, c.most_right_g).toFixed(1)} g, braking ${c.most_brake_g.toFixed(1)} g`],
        ["Heaviest tire", tire == null ? "Needs the setup" : `${N(c.most_n![tire]!)}, ${cornerName[CORNERS[tire]!].toLowerCase()}`],
        ...(["Front", "Rear"] as const).map((w, a) => c.most_n && ([`${w} drop link`, c.link_n[a as 0 | 1] == null ? "Bar off" : N(c.link_n[a as 0 | 1]!)] as const)),
      ]} />
      {c.checks.length > 0 && <table className="nx-pk-rates nx-bn-gap"><thead><tr><th scope="col"><span className="nx-sr">What</span></th><th scope="col">Car</th><th scope="col">Sheet</th></tr></thead>
        <tbody>{c.checks.map((x) => { const d = x.key === "body" ? 2 : 1; return <tr key={x.key}><th scope="row">{CHECK[x.key]}</th><td className="nx-num">{x.car.toFixed(d)}</td><td className="nx-num nx-q">{x.model?.toFixed(d)}</td></tr>; })}</tbody></table>}
      {c.springs_share != null && <p className="nx-q nx-s12">{c.springs_share >= 0.95 ? "Going by the dampers, the springs alone hold all of the roll. Either the bars do less than the sheet says, or the motion ratios and roll centers in the car model are not how the car was built." : `Going by the dampers, the springs hold ${Math.round(c.springs_share * 100)} % of the roll and the bars the rest.`}</p>}
    </Section>
  );
}

/** What the speed was read from, which sensors let it down, and what the tires were doing. */
function SpeedPart({ speed, old }: { speed: SpeedSummary | null; old: boolean }) {
  const { dist } = useHub();
  if (!speed) return old ? <Section title="Speed"><p className="nx-q">Read the folder again to see how each speed sensor did.</p></Section> : null;
  if (speed.distance_m < 50) return null;
  const locked = speed.sources.filter((s) => s.lockups);
  return (
    <Section title="Speed">
      <Facts rows={[
        ...speed.sources.map((s) => {
          const f = faultOf(s);
          const share = Math.round(s.share * 100);
          return (s.runs > 0 || share > 0) && ([sourceName[s.source], <span key="v" className="nx-pk-sensor">{share > 0 && <span className="nx-num">{share} % of the distance</span>}{f && <span className={f.broken ? "nx-danger" : "nx-q"}>{f.text}</span>}</span>] as const);
        }),
        speed.bridged_m >= 100 && ["No sensor", `${dist(speed.bridged_m / 1000)}, carried by the accelerometer`],
        speed.uncertainty_m >= 50 && ["Could be off by", dist(speed.uncertainty_m / 1000)],
        speed.lockups > 0 && ["Lock-ups", `${locked.map((s) => `${sourceName[s.source]} ${s.lockups}`).join(", ") || speed.lockups}, ${clock(Math.max(1, speed.lockup_s))} in all`],
        speed.wheelspin_s >= 1 && ["Wheelspin", clock(speed.wheelspin_s)],
        speed.slide_s >= 1 && ["Sliding", clock(speed.slide_s)],
      ]} />
    </Section>
  );
}

/** Which set was on. A set with corners goes on whole; one wheel can still differ. */
function TiresOn({ label, fit, onPick, own }: { label: string; fit: Fitment; onPick: (f: Fitment | null) => void; own?: boolean }) {
  const { tires } = useHub();
  const sets = [...new Set(tires.filter((t) => t.tire.corner && t.tire.status !== "retired").map((t) => t.tire.set_name))];
  const fitOf = (name: string): Fitment => { const f = noTires(); for (const t of tires) if (t.tire.set_name === name && t.tire.corner) f[t.tire.corner] = t.tire.id; return f; };
  const on = sets.find((n) => { const f = fitOf(n); return CORNERS.every((c) => f[c] === fit[c]) && CORNERS.some((c) => f[c]); }) ?? null;
  const mixed = !on && CORNERS.some((c) => fit[c]);
  const options: (Option<string> | "-")[] = [...sets.map((n) => ({ id: `s:${n}`, label: n || "Set with no name" })), ...(sets.length ? (["-"] as const) : []), { id: "none", label: own !== undefined ? "Same as the day" : "Not known" }];
  return (
    <div className="nx-bn-form">
      <PickLine label={label} value={on ? `s:${on}` : null} placeholder={mixed ? "Mixed" : own === false ? "Same as the day" : "Not known"} options={options} onChange={(v) => onPick(v === "none" ? null : fitOf(v.slice(2)))} />
      {mixed && CORNERS.map((c) => <PickLine key={c} label={c.toUpperCase()} value={fit[c] || null} placeholder="Not known" options={tires.map((t) => ({ id: t.tire.id, label: t.tire.serial }))} onChange={(id) => onPick({ ...fit, [c]: id })} />)}
    </div>
  );
}
function SetupPick({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const setups = useSetupList();
  const label = (x: { label: string; version: number }) => `${x.label || "Setup"}, v${x.version}`;
  return <div className="nx-bn-form"><Line label="Setup">{setups.length ? <Popup small width="100%" label="Setup" value={value || null} placeholder="Not known" options={[...setups.map((x) => ({ id: x.id, label: label(x) })), "-" as const, { id: "none", label: "Not known" }]} onChange={(id) => onChange(id === "none" ? "" : id)} /> : <span className="nx-q">None in Setup yet</span>}</Line></div>;
}
