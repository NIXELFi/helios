/* Loading cycles: how often, how hard and how fast each load came, and what that did to the metal. */
import { useEffect, useMemo, useState } from "react";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import { IconDots, IconPlus } from "@tabler/icons-react";
import { RUNNING_LABEL, SIGNALS, canScan, humpOf, meanSpectrum, partOf, record, runningOf, signalsOfParts, useAnalyses, type Analysis, type MeanRule, type Running, type SignalInfo } from "@helios/paddock";
import { useSetupList } from "@helios/setup/db";
import { ModuleBar } from "../shell";
import { Button, DataList, Empty, Facts, Inspector, LoadingRows, Section, Segmented, ToolButton, coldSelection, dateText, handSelection, only, openMenu, plural, type Column, type MenuItem, type Option, type Selection } from "../kit";
import { NumLine, PickLine, TextLine, Words } from "../bench/Form";
import { Frame } from "./Frame";
import { useHub, type Hub } from "./hub";
import { curveProblem, curveText, readCurve } from "./parts/Life";
import { infoOf, pick, resultKey, stressOf, tally, useCounting, useTally, type Counted, type Counting, type Tally } from "./cycles/engine";
import { HowFast, HowOften, Moment, Rainflow, show, whole } from "./cycles/plots";

type PlotId = "rainflow" | "often" | "fast" | "moment";
const newAnalysis = (o: Partial<Analysis> = {}): Analysis => ({ ...record(), name: "New analysis", signal: "damper:fl", days: "", gate: null, mpa: null, still_mpa: null, curve: [], times: 1, mean: "none", uts_mpa: null, notes: "", ...o });
const STARTERS: [string, string][] = [["Front left damper", "damper:fl"], ["Rear left damper", "damper:rl"], ["Front roll", "roll:front"], ["Rear roll", "roll:rear"], ["Front drop link", "link:front"], ["Rear drop link", "link:rear"], ["Front left spring", "spring:fl"], ["Front right tire", "tire:fr"], ["Cornering", "g:side"]];
const share = (v: number): string => (v >= 1 ? `${v >= 10 ? Math.round(v) : v.toFixed(1)} lives` : v >= 0.001 ? `${(v * 100).toFixed(1)} %` : "Under 0.1 %");

export function CyclesScreen({ id: asked, day: askedDay }: { id?: string | null; day?: string | null }) {
  const hub = useHub();
  const list = useAnalyses();
  const [sel, setSel] = useState<Selection>(coldSelection(asked ?? null));
  // One day picked on the strip, on top of whatever days the analysis keeps.
  const [day, setDay] = useState<string | null>(askedDay ?? null);
  useEffect(() => { if (asked) setSel(coldSelection(asked)); }, [asked]);
  useEffect(() => { if (askedDay) setDay(askedDay); }, [askedDay]);
  const a = list?.find((x) => x.id === only(sel)) ?? list?.[0] ?? null;
  const counting = useCounting(list ?? NONE, a?.id ?? null);
  const add = async (o: Partial<Analysis> = {}) => { const n = newAnalysis(o); await hub.put("analyses", [n], "Analysis added. Pick its load at the right."); hub.setInspector(true); setSel(handSelection(n.id)); };
  const start = () => void hub.put("analyses", STARTERS.map(([name, signal], i) => ({ ...newAnalysis({ name, signal }), created_at: new Date(Date.now() + i).toISOString() })), `${STARTERS.length} analyses added.`);
  const menu = (x: Analysis): MenuItem[] => [
    { label: "Duplicate", run: () => void add({ ...x, ...record(), name: `${x.name} copy` }) },
    "-", { label: "Delete", run: () => void hub.remove({ analyses: [x.id] }, `${x.name} deleted. The load histories are kept.`) },
  ];
  const columns = useColumns(counting.results);
  const bar = (sub: string) => <ModuleBar title="Loading cycles" sub={sub} commands={<ToolButton icon={IconPlus} label="Add an analysis" onClick={() => void add()} />} inspector={{ shown: hub.inspector, onChange: hub.setInspector }} />;
  if (!list) return <>{bar("")}<LoadingRows label="Reading the analyses" /></>;
  if (!a) return <>{bar("None yet")}<Frame body={<Empty note="An analysis is one load, on the days you pick, counted into cycles. Give it a stress and a material, and it says how much life that used." action={<Button kind="filled" onClick={start}>Add the usual ones</Button>}>No analyses yet.</Empty>} /></>;
  const c = counting.results.get(resultKey(a)) ?? null;
  return <Loaded key={a.id} a={a} c={c} busy={counting.busy} day={day} setDay={setDay} results={counting.results}
    head={(export_) => <ModuleBar title="Loading cycles" sub={a.name} inspector={{ shown: hub.inspector, onChange: hub.setInspector }}
      commands={<><ToolButton icon={IconPlus} label="Add an analysis" onClick={() => void add()} /><ToolButton icon={IconDots} label="More" menu onClick={(e) => openMenu(e.currentTarget, [export_, "-", ...menu(a)], { align: "end" })} /></>} />}
    rows={<DataList label="Analyses" head columns={columns} groups={[{ id: "a", items: list }]} getId={(x) => x.id} getLabel={(x) => x.name} describe={(x) => infoOf(x.signal, hub)?.name ?? "Its part was deleted"} selection={only(sel) === a.id ? sel : coldSelection(a.id)} onSelect={setSel} multi={false} persist="paddock.cycles" menu={menu} empty={<Empty>No analyses yet.</Empty>} />} />;
}
const NONE: Analysis[] = [];

function useColumns(results: Counting["results"]): Column<Analysis>[] {
  const hub = useHub();
  return useMemo(() => {
    // Each row on the days it keeps. The strip's day only moves the plot.
    const memo = new Map<string, { t: Tally; hz: number | null } | null>();
    const of = (a: Analysis) => {
      if (!memo.has(a.id)) {
        const c = results.get(resultKey(a)), runs = c && pick(c.runs, a.days);
        const s = runs?.length ? meanSpectrum(runs.map((r) => r.spectrum)) : null;
        memo.set(a.id, runs?.length ? { t: tally(runs, stressOf(a, hub)), hz: s && humpOf(s) } : null);
      }
      return memo.get(a.id)!;
    };
    const per = hub.prefs.unit === "mi" ? 1.609344 : 1;
    return [
      { id: "n", head: "Analysis", width: "flex", min: 130, cell: (a) => <span className="nx-cut">{a.name}</span> },
      { id: "s", head: "Load", width: "flex", min: 110, hideBelow: 560, cell: (a) => <span className="nx-cut nx-q">{infoOf(a.signal, hub)?.group ?? "Its part was deleted"}</span> },
      { id: "c", head: `Per ${hub.prefs.unit}`, headTip: `Cycles for each ${hub.prefs.unit === "mi" ? "mile" : "kilometre"}, over what is ignored`, width: 66, align: "end", cell: (a) => { const x = of(a); return x && <span className="nx-num">{whole((x.t.cycles / x.t.km) * per)}</span>; } },
      { id: "l", head: "Largest", headTip: "Range of the biggest cycle", width: 84, align: "end", cell: (a) => { const x = of(a), i = infoOf(a.signal, hub); return x && i && <span className="nx-num">{show(x.t.largest, i.unit)}</span>; } },
      { id: "h", head: "Hump", headTip: "Where the load moves more than at the frequencies around it", width: 66, align: "end", hideBelow: 640, cell: (a) => { const x = of(a); return x?.hz ? <span className="nx-num nx-q">{x.hz.toFixed(1)} Hz</span> : ""; } },
      { id: "u", head: "Life used", width: 84, align: "end", cell: (a) => { const x = of(a); return x?.t.life != null ? <span className={x.t.life >= 1 ? "nx-num nx-danger" : "nx-num"}>{share(x.t.life)}</span> : ""; } },
    ];
  }, [results, hub]);
}

function Loaded({ a, c, busy, day, setDay, rows, head, results }: { a: Analysis; c: Counted | null; busy: Counting["busy"]; day: string | null; setDay: (d: string | null) => void; rows: React.ReactNode; head: (e: MenuItem) => React.ReactNode; results: Counting["results"] }) {
  const hub = useHub();
  const info = infoOf(a.signal, hub), stress = stressOf(a, hub), sKey = JSON.stringify(stress);
  const kept = useMemo(() => pick(c?.runs ?? [], a.days), [c, a.days]);
  const shown = useMemo(() => (day ? pick(c?.runs ?? [], `d:${day}`) : kept), [c, kept, day]);
  const t = useTally(shown, stress, sKey);
  const saveCsv = async () => {
    const q = (v: string) => (/[",\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);
    const lines = shown.flatMap((r, k) => Array.from(r.list.range, (v, i) => [r.row.session.date, q(r.row.session.name), q(r.row.run.name), v.toFixed(4), r.list.mean[i]!.toFixed(4), r.list.count[i]!, ...(t.damage ? [t.damage[k]![i]!.toExponential(4)] : [])].join(",")));
    try {
      const path = await saveDialog({ defaultPath: `${a.name.replace(/[\\/:*?"<>|]/g, " ")} cycles.csv`, filters: [{ name: "CSV", extensions: ["csv"] }] });
      if (!path) return;
      await writeTextFile(path, [["date", "test day", "run", `range ${info!.unit}`, `middle ${info!.unit}`, "cycles", ...(t.damage ? ["life used"] : [])].join(","), ...lines].join("\n"));
      hub.note.show({ text: `${plural(lines.length, "cycle")} saved.` });
    } catch (e) { hub.note.show({ tone: "error", text: `The cycles were not saved. ${e instanceof Error ? e.message : String(e)}` }); }
  };
  const export_: MenuItem = { label: "Save the cycles to a CSV", why: !canScan() ? "Needs the desktop app" : t.runs.length ? null : "Nothing is counted yet", run: () => void saveCsv() };
  return (
    <>
      {head(export_)}
      <Frame stageHeight={372}
        stage={<Stage a={a} info={info} c={c} t={t} busy={busy} day={day} />}
        body={rows}
        side={<Side a={a} info={info} c={c} t={t} day={day} setDay={setDay} />}
        strip={c && results.size ? <DayStrip runs={c.runs} stress={sKey} a={a} info={info} value={day} onPick={setDay} /> : undefined}
      />
    </>
  );
}

function Stage({ a, info, c, t, busy, day }: { a: Analysis; info: SignalInfo | null; c: Counted | null; t: Tally; busy: Counting["busy"]; day: string | null }) {
  const hub = useHub();
  const [view, setView] = useState<PlotId>(() => (localStorage.getItem(VIEW) as PlotId | null) ?? "rainflow");
  const [by, setBy] = useState<"cycles" | "life">("cycles");
  const pickView = (v: PlotId) => { localStorage.setItem(VIEW, v); setView(v); };
  const per = hub.prefs.unit === "mi" ? 1.609344 : 1;
  const why = !info ? "The part this looked at was deleted. Pick another load at the right." : !c ? null : !c.runs.length && c.missing.history && !c.missing.setup && !c.missing.sensor ? "These runs were read before Helios kept load histories. Read their testing folders again." : !t.runs.length ? whyEmpty(c, day) : null;
  const on = day && hub.sessions.find((s) => s.session.id === day)?.session;
  return (
    <section className="nx-stage nx-onstage nx-bn-stage" aria-label={a.name}>
      <div className="nx-bn-hero nx-bn-slim">
        {t.runs.length > 0 && info && <>
          <h1 className="nx-bn-huge nx-num">{t.life != null ? share(t.life) : show(t.largest, info.unit)}</h1>
          <p>{t.life != null ? "Of its fatigue life used" : "Largest cycle"}</p>
          <p className="nx-q nx-num">{whole(t.cycles)} cycles over {show(a.gate ?? info.gate, info.unit)} in {hub.dist(t.km)}, {whole((t.cycles / t.km) * per)} per {hub.prefs.unit}</p>
          {t.life != null && t.life > 0 && <p className="nx-q nx-num">{lasts(t, hub)}</p>}
          <p className="nx-q">{on ? `${on.name}, ${dateText(on.date)}` : daysName(a.days, hub)}</p>
        </>}
      </div>
      <div className="nx-pk-views">
        {view === "rainflow" && t.damage && <Segmented label="Shade by" items={[{ id: "cycles", label: "Cycles" }, { id: "life", label: "Life used" }]} value={by} onChange={setBy} />}
        <Segmented<PlotId> label="Plot" items={[{ id: "rainflow", label: "Rainflow" }, { id: "often", label: "How often" }, { id: "fast", label: "Frequency" }, { id: "moment", label: "Biggest" }]} value={view} onChange={pickView} />
      </div>
      {why || !c || !info ? <p className="nx-pk-noline nx-q">{why ?? (busy?.of ? `Counting, ${busy.at} of ${busy.of} runs` : "Counting")}</p>
        : view === "rainflow" ? <Rainflow t={t} unit={info.unit} by={by} /> : view === "often" ? <HowOften t={t} unit={info.unit} /> : view === "fast" ? <HowFast t={t} unit={info.unit} fast={info.fast} /> : <Moment t={t} unit={info.unit} signal={a.signal} />}
    </section>
  );
}
const VIEW = "helios.next.paddock.cycles.view";
/** A rate means little when one run did most of it, so then it names the run. */
const lasts = (t: Tally, hub: Hub): string => {
  if (t.worst && t.worst.share > 0.5 && t.runs.length > 1) return `${Math.round(t.worst.share * 100)} % of it in one run, ${t.worst.run.row.run.name}`;
  const km = t.km / t.life!; return km > 10000 ? `At this rate it lasts over ${hub.dist(10000, 0)}` : `At this rate it lasts ${hub.dist(km, 0)} in all`; };
function whyEmpty(c: Counted, day: string | null): string {
  const m = c.missing;
  if (!c.runs.length && m.setup) return "This load needs the setup sheet. Give each test day its setup.";
  if (!c.runs.length && m.sensor) return "The dampers this load comes from did not work on any run.";
  if (day) return "Nothing to count on this day. The roll bar was off, or its logs have no load history.";
  return c.runs.length ? "None of its days has anything to count." : m.off ? "The roll bar was off on every day." : "No run has a load history yet. Read a testing folder to get them.";
}
function daysName(days: string, hub: Hub): string {
  const id = days.slice(2);
  if (days.startsWith("r:")) return `${RUNNING_LABEL[id as Running]} days`;
  if (days.startsWith("d:")) return hub.sessions.find((s) => s.session.id === id)?.session.name ?? "A deleted day";
  return days ? "Days with one setup" : "Every test day";
}

// ── Details ──────────────────────────────────────────────────────────────────

const RULES: { id: MeanRule; label: string }[] = [{ id: "none", label: "Ignore it" }, { id: "goodman", label: "Goodman" }, { id: "swt", label: "Smith-Watson-Topper" }];
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function Side({ a, info, c, t, day, setDay }: { a: Analysis; info: SignalInfo | null; c: Counted | null; t: Tally; day: string | null; setDay: (d: string | null) => void }) {
  const hub = useHub();
  const setups = useSetupList();
  const set = (p: Partial<Analysis>) => hub.edit("analyses", a.id, p);
  const own = useMemo(() => signalsOfParts(hub.parts.map((p) => p.part)), [hub.parts]);
  const all = [...SIGNALS, ...own];
  const groups = [...new Set(all.map((s) => s.group))];
  const here = partOf(a.signal, hub.data.parts), part = here && hub.parts.find((p) => p.part.id === here.part.id);
  const partsWith = [...new Set(own.map((s) => s.id.split(":")[1]!))].map((id) => hub.data.parts.find((p) => p.id === id)!);
  const mates = info?.group === "Part stress" ? own.filter((s) => s.id.split(":")[1] === here?.part.id) : all.filter((s) => s.group === info?.group);
  const kinds = [...new Set(hub.sessions.map((s) => runningOf(s.session)))];
  const used = setups.filter((s) => hub.sessions.some((d) => d.session.setup_id === s.id));
  const days: (Option<string> | "-")[] = [{ id: "all", label: "Every test day" }, "-", ...kinds.map((k) => ({ id: `r:${k}`, label: `${RUNNING_LABEL[k]} days` })), ...(used.length ? ["-" as const, ...used.map((s) => ({ id: `s:${s.id}`, label: `${s.label || "Setup"}, v${s.version}` }))] : []), "-", ...hub.sessions.map((s) => ({ id: `d:${s.session.id}`, label: `${s.session.name}, ${dateText(s.session.date)}` }))];
  const imu = t.runs.length ? Math.min(...t.runs.map((r) => r.imu_hz)) : null;
  const doubt = useMemo(() => {
    const on = new Set(t.runs.map((r) => r.row.session.id)), v = hub.sessions.flatMap((s) => (on.has(s.session.id) && s.corners?.springs_share != null ? [s.corners.springs_share] : []));
    return v.length ? v.reduce((x, y) => x + y, 0) / v.length >= 0.95 : false;
  }, [t, hub.sessions]);
  const bar = a.signal.startsWith("link:") || !!here?.part.bar;
  const unit = info?.unit ?? "N";
  // Only forces worked out from the setup sheet lean on a car model, and only a car with two has a choice.
  const cars = [...new Set(used.map((s) => s.vehicle_id))], models = /^(spring|link|tire):/.test(a.signal) || here?.part.bar ? hub.carModels.filter((m) => cars.includes(m.vehicle_id)) : [];
  const car = cars.map(hub.carModelOf).find(Boolean) ?? null;
  const left = c && Object.values(c.missing).some(Boolean) ? c.missing : null;
  return (
    <Inspector>
      <Section level={2} title={a.name}>
        <div className="nx-bn-form">
          <TextLine label="Name" value={a.name} onCommit={(name) => set({ name })} validate={(v) => (v.trim() ? null : "It needs a name")} />
          <PickLine label="Load" value={info?.group ?? null} placeholder="Its part was deleted" options={groups.map((g) => ({ id: g, label: g }))} onChange={(g) => { const s = all.find((x) => x.group === g)!; set({ signal: s.id, gate: null }); }} />
          {info?.group === "Part stress" && <PickLine label="Part" value={here?.part.id ?? null} options={partsWith.map((p) => ({ id: p.id, label: p.name }))} onChange={(id) => set({ signal: own.find((s) => s.id.startsWith(`part:${id}:`))!.id })} />}
          {info && mates.length > 1 && <PickLine label={info.group === "Part stress" ? "Place" : info.group === "Acceleration" ? "Direction" : "Where"} value={a.signal} options={mates.map((s) => ({ id: s.id, label: info.group === "Part stress" ? partOf(s.id, hub.data.parts)!.point.name : info.group === "Acceleration" ? s.name : cap(s.name.split(", ")[1]!) }))} onChange={(signal) => set({ signal })} />}
          <PickLine label="Days" value={a.days || "all"} placeholder="A deleted day" options={days} onChange={(v) => { set({ days: v === "all" ? "" : v }); setDay(null); }} />
          <NumLine label="Ignore under" unit={unit} value={a.gate ?? info?.gate ?? null} digits={3} note={a.gate == null ? "The usual, for sensor noise" : undefined} onCommit={(v) => set({ gate: v == null || v === info?.gate ? null : v })} />
          {models.length > 1 && <PickLine label="Car model" value={car?.id ?? null} options={models.map((m) => ({ id: m.id, label: m.name }))} onChange={(car_model) => hub.setPrefs({ car_model })} />}
        </div>
        {day && <button type="button" className="nx-cmd" onClick={() => setDay(null)}>Show all its days</button>}
      </Section>
      <Section title="Stress and material" command={here ? <button type="button" className="nx-cmd" onClick={() => hub.go({ at: "parts", id: here.part.id })}>Open the part</button> : undefined}>
        {here ? <Facts rows={[["Stress from", here.part.fatigue!.source || "The part's own result"], here.part.fatigue!.curve.length < 2 && ["Life", "Needs the material's curve, on the part"]]} />
          : <div className="nx-bn-form">
            <NumLine label={`Per ${unit}`} unit="MPa" digits={5} value={a.mpa} onCommit={(mpa) => set({ mpa })} note={a.mpa == null ? "Stress at one place, from a hand calculation or FEA" : undefined} />
            {a.mpa != null && <NumLine label={`At 0 ${unit}`} unit="MPa" min={-2000} value={a.still_mpa} onCommit={(still_mpa) => set({ still_mpa })} />}
          </div>}
        {(here || a.mpa != null) && <div className="nx-bn-form">
          <NumLine label="Times" value={a.times} min={0.01} max={20} step={0.1} onCommit={(v) => set({ times: v ?? 1 })} note="For a notch, a weld or a margin" />
          <PickLine<MeanRule> label="Steady load" value={a.mean} options={RULES} onChange={(mean) => set({ mean })} />
          {a.mean === "goodman" && <NumLine label="Strength" unit="MPa" value={a.uts_mpa} onCommit={(uts_mpa) => set({ uts_mpa })} note={a.uts_mpa == null ? "Goodman needs the tensile strength" : undefined} />}
        </div>}
        {!here && a.mpa != null && <>
          <p className="nx-q nx-s12 nx-bn-gap">Material curve: cycles, then the stress in MPa that fails it there, one pair a line.</p>
          <Words label="Material curve" value={curveText(a.curve)} placeholder={"1,000  328\n1,000,000  192"} validate={curveProblem} onCommit={(v) => set({ curve: readCurve(v) })} />
        </>}
      </Section>
      {t.life != null && part?.fatigue != null && !day && !a.days && <Section title="Beside the Parts page">
        <Facts rows={[["Here", share(t.life)], ["Parts", <span key="p">{share(part.fatigue)}{part.worst && part.part.fatigue!.points.length > 1 && <span className="nx-q">, at {part.worst.charAt(0).toLowerCase() + part.worst.slice(1)}</span>}</span>]]} />
        <p className="nx-q nx-s12">Parts counts each corner as one full swing. Here each swing is matched to the one that closes it, with the bumps on top and the steady load under it.</p>
      </Section>}
      {t.runs.length > 0 && info && <Section title="How far to trust it">
        <ul className="nx-pk-files">
          {info.fast ? <li>The dampers were read 100 times a second or more, so bumps up to 50 Hz are in it.</li> : <li>The accelerometer gave a new reading {whole(imu ?? 0)} times a second{t.runs.some((r) => r.imu_hz > imu! + 2) ? " on the slowest day" : ""}. Bumps are not in it, and short peaks can be missed.</li>}
          {bar && doubt && <li>The link force is what the setup sheet says the bar takes. The dampers say the springs held all of the roll, so the bar may have carried less.</li>}
          {!info.fast && info.unit === "MPa" && <li>Cornering, braking and power are added up from the part's stress at one known g each.</li>}
          {left && <Missed m={left} />}
        </ul>
      </Section>}
      <Section title="Notes"><Words label="Notes" value={a.notes} placeholder="Where the numbers came from, and what it showed" onCommit={(notes) => set({ notes })} /></Section>
    </Inspector>
  );
}
const Missed = ({ m }: { m: Counted["missing"] }) => <>{([["off", "with the roll bar off"], ["setup", "with no setup sheet"], ["sensor", "whose dampers did not work"], ["history", "with no load history"]] as const).map(([k, say]) => m[k] > 0 && <li key={k}>Leaves out {plural(m[k], "run")} {say}.</li>)}</>;

/** Each test day: life used per 100 km, or its largest cycle. Picking one narrows the plot to it. */
function DayStrip({ runs, stress, a, info, value, onPick }: { runs: Counted["runs"]; stress: string; a: Analysis; info: SignalInfo | null; value: string | null; onPick: (id: string | null) => void }) {
  const hub = useHub();
  const days = useMemo(() => {
    const s = stressOf(a, hub), by = new Map<string, Counted["runs"]>();
    for (const r of runs) by.set(r.row.session.id, [...(by.get(r.row.session.id) ?? []), r]);
    return [...by.values()].map((v) => ({ session: v[0]!.row.session, t: tally(v, s) })).sort((x, y) => x.session.date.localeCompare(y.session.date));
  }, [runs, stress]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!days.length || !info) return null;
  const life = days[0]!.t.life != null, per = hub.prefs.unit === "mi" ? 1.609344 : 1;
  const of = (t: Tally) => (life ? (t.life! / t.km) * 100 * per : t.largest);
  const most = Math.max(...days.map((d) => of(d.t))) || 1;
  const inside = new Set(pick(runs, a.days).map((r) => r.row.session.id));
  return (
    <div className="nx-bn-stripwrap">
      <div className="nx-striphead"><span className="nx-b6">{life ? `Life used per 100 ${hub.prefs.unit}` : "Largest cycle"}</span><span className="nx-q">By test day. Pick one to see only its cycles</span></div>
      <div className="nx-pk-runs">
        {days.map(({ session: s, t }) => {
          const v = of(t), text = life ? share(v) : show(v, info.unit), say = `${s.name}, ${dateText(s.date)}, ${text}`;
          return <button key={s.id} type="button" className={inside.has(s.id) ? undefined : "nx-pk-out"} aria-pressed={value === s.id} style={{ flex: "1 1 0" }} data-tip={say} aria-label={say} onClick={() => onPick(value === s.id ? null : s.id)}>
            <span><i style={{ height: `${Math.max(3, (v / most) * 100)}%` }} /></span>
            <span className="nx-num nx-s12 nx-cut">{text}</span><span className="nx-q nx-s12 nx-cut">{dateText(s.date, { column: true })}</span>
          </button>;
        })}
      </div>
    </div>
  );
}
