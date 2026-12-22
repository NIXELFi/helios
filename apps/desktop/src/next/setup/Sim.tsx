/* Runs from the driving simulator, and which setup each was driven on. */
import { useEffect, useMemo, useRef, useState } from "react";
import { SimUnavailable, applySimSetup, bestMatch, diffAgainst, fmtLap, linkFieldsOf, listSimRuns, makeSetup, makeSimRunLink, modelName, modelOf, nextSetupVersion, runFromLink, type SimRunLink, type SimRunLite } from "@helios/setup";
import { ModuleBar } from "../shell";
import { useModuleActive } from "../../shell/module-activity";
import { Button, Command, DataList, Empty, ErrorBlock, Facts, Inspector, LoadingRows, Section, coldSelection, cx, dateText, errorText, only, plural, type Column, type DataListHandle, type Selection } from "../kit";
import { PickLine, Words } from "../bench/Form";
import { Frame } from "./Frame";
import { nameOf, useHub } from "./hub";

interface RunRow { run: SimRunLite; link: SimRunLink | null; gone: boolean }
const PLAIN: Record<string, string> = { "roll.rsdFront": "Front roll stiffness", "diff.preloadNm": "Diff preload", "diff.powerLock": "Diff lock, power", "diff.coastLock": "Diff lock, coast", launchRpm: "Launch", brakeBiasFront: "Brake balance, front", "dt.toeInFrontDeg": "Toe in, front", "dt.toeInRearDeg": "Toe in, rear", "dt.staticCamberFrontDeg": "Camber, front", "dt.staticCamberRearDeg": "Camber, rear" };
const val = (v: number, d: number, unit: string) => `${v.toFixed(d)}${unit ? (unit === "°" ? unit : ` ${unit}`) : ""}`;

export function SimScreen() {
  const hub = useHub();
  const active = useModuleActive();
  const [runs, setRuns] = useState<SimRunLite[] | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [here, setHere] = useState(true);
  const [q, setQ] = useState("");
  const [view, setView] = useState<"all" | "linked">("all");
  const [sel, setSel] = useState<Selection>(coldSelection(null));
  const list = useRef<DataListHandle>(null);
  const [tries, retry] = useState(0);
  useEffect(() => {
    if (!active) return;
    let live = true, newest = 0;
    const load = () => {
      const me = ++newest;
      listSimRuns().then((r) => { if (live && me === newest) { setRuns(r); setTrouble(null); setHere(true); } }, (e) => {
        if (!live || me !== newest) return;
        if (e instanceof SimUnavailable) { setHere(false); setRuns([]); } else setTrouble(errorText(String(e instanceof Error ? e.message : e)) ?? "");
      });
    };
    load();
    const t = setInterval(load, 8000);
    return () => { live = false; clearInterval(t); };
  }, [active, tries]);

  const ids = useMemo(() => new Set(hub.mine.map((s) => s.id)), [hub.mine]);
  const rows = useMemo((): RunRow[] => {
    const by = new Map(hub.links.map((l) => [l.run_id, l]));
    const seen = new Set((runs ?? []).map((r) => r.runId));
    return [
      ...(runs ?? []).filter((r) => r.stats.bestLapS != null).map((run) => ({ run, link: by.get(run.runId) ?? null, gone: false })),
      ...hub.links.filter((l) => !seen.has(l.run_id)).map((l) => ({ run: runFromLink(l), link: l, gone: true })),
    ].filter((r) => !r.link || ids.has(r.link.setup_id) || !hub.setups.some((s) => s.id === r.link!.setup_id)).sort((a, b) => (b.run.startedAt ?? "").localeCompare(a.run.startedAt ?? ""));
  }, [runs, hub.links, hub.setups, ids]);
  const best = useMemo(() => { const m = new Map<string, number>(); for (const { run } of rows) { const k = `${run.track}|${modelOf(run)}`; m.set(k, Math.min(m.get(k) ?? Infinity, run.stats.bestLapS ?? Infinity)); } return m; }, [rows]);
  const f = q.trim().toLowerCase();
  const nameFor = (id: string) => { const s = hub.mine.find((x) => x.id === id); return s ? nameOf(s) : "A deleted setup"; };
  const shown = rows.filter((r) => (view === "all" || r.link) && (!f || `${r.run.driver} ${r.run.trackName || r.run.track} ${r.link ? nameFor(r.link.setup_id) : ""}`.toLowerCase().includes(f)));
  const cur = rows.find((r) => r.run.runId === only(sel)) ?? null;
  const columns: Column<RunRow>[] = [
    { id: "w", head: "When", width: 148, cell: (r) => <span className="nx-num nx-q">{r.run.startedAt ? when(r.run.startedAt) : ""}</span> },
    { id: "d", head: "Driver", width: "flex", min: 100, cell: (r) => <span className="nx-cut">{r.run.driver || "No name"}</span> },
    { id: "c", head: "Course", width: "flex", min: 110, cell: (r) => <span className="nx-cut">{r.run.trackName || r.run.track}</span> },
    { id: "m", head: "Car model", width: 98, hideBelow: 720, cell: (r) => <span className="nx-q">{modelName(modelOf(r.run))}</span> },
    { id: "l", head: "Best lap", width: 84, align: "end", cell: (r) => <span className={cx("nx-num", best.get(`${r.run.track}|${modelOf(r.run)}`) === r.run.stats.bestLapS && "nx-b6")}>{fmtLap(r.run.stats.bestLapS)}</span> },
    { id: "s", head: "Setup", width: "flex", min: 120, grow: 1.2, cell: (r) => { if (r.link) return <span className="nx-cut">{nameFor(r.link.setup_id)}</span>; const m = bestMatch(r.run.stats.setup, modelOf(r.run), hub.mine, hub.rr); return <span className="nx-cut nx-q">{m && m.matched === m.compared ? `Matches ${nameOf(m.setup)}` : ""}</span>; } },
  ];
  return (
    <>
      <ModuleBar<"all" | "linked"> title="Sim runs" sub={rows.length ? plural(rows.length, "run") : "From the driving simulator"} views={{ label: "Show", value: view, onChange: setView, items: [{ id: "all", label: "All" }, { id: "linked", label: "With a setup" }] }}
        filter={{ value: q, onChange: setQ, placeholder: "Filter runs", onLeave: () => list.current?.focus() }} inspector={{ shown: hub.inspector, onChange: hub.setInspector }} />
      <Frame
        body={trouble !== null && !rows.length ? <ErrorBlock detail={trouble} onRetry={() => retry(tries + 1)}>The simulator's runs could not be read.</ErrorBlock> : runs === null ? <LoadingRows label="Reading the simulator's runs" /> : (
          <DataList ref={list} label="Sim runs" head pad={8} columns={columns} groups={[{ id: "all", items: shown }]} getId={(r) => r.run.runId} getLabel={(r) => r.run.driver} describe={(r) => `${r.run.trackName}, ${fmtLap(r.run.stats.bestLapS)}`} selection={sel} onSelect={setSel} multi={false} persist="setup.sim"
            empty={<Empty note={rows.length ? undefined : here ? "Runs show up here a few seconds after they are driven." : "The simulator keeps its runs on this computer, where only the desktop app can read them."} action={rows.length ? <Button onClick={() => { setQ(""); setView("all"); }}>Show all</Button> : undefined}>{rows.length ? "Nothing matches." : here ? "No simulator runs yet." : "Sim runs need the Helios desktop app."}</Empty>} />)}
        side={cur ? <RunSide key={cur.run.runId} r={cur} /> : undefined}
      />
    </>
  );
}
const when = (iso: string) => { const d = new Date(iso); if (Number.isNaN(d.getTime())) return ""; const day = dateText(iso); return day.includes(":") ? day : `${day}, ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`; };

function RunSide({ r }: { r: RunRow }) {
  const hub = useHub();
  const { run, link } = r, model = modelOf(run);
  const match = bestMatch(run.stats.setup, model, hub.mine, hub.rr);
  const against = hub.mine.find((s) => s.id === link?.setup_id) ?? match?.setup ?? null;
  const diffs = against ? diffAgainst(run.stats.setup, model, against, hub.rr.get(against.id)) : [];
  const setLink = (id: string) => {
    if (id === "none") { if (link) void hub.remove({ sim_run_links: [link.id] }, "The run has no setup now."); return; }
    if (link) hub.edit("sim_run_links", link.id, { setup_id: id }); else void hub.put("sim_run_links", [makeSimRunLink(id, linkFieldsOf(run))]);
  };
  const fromRun = () => {
    const base = against ?? hub.mine.at(-1);
    const { setup, applied } = applySimSetup(base ? nextSetupVersion(base) : makeSetup(hub.car!.id), run.stats.setup, model);
    const { id: _i, version: _v, created_at: _c, updated_at: _u, vehicle_id: _h, ready: _r, ...fields } = setup;
    void hub.addSetup(base, { ...fields, label: `Sim, ${run.driver || "no name"}`, notes: `From a sim run, ${fmtLap(run.stats.bestLapS)} on ${run.trackName || run.track}.` }, `Setup added with ${plural(applied.length, "value")} from the run.`,
      { make: (id) => link ? { ...link, setup_id: id, updated_at: new Date().toISOString() } : makeSimRunLink(id, linkFieldsOf(run)), was: link ?? undefined }).then((s) => { if (s) hub.go({ at: "setup", id: s.id }); });
  };
  return (
    <Inspector>
      <div className="nx-bn-ohead"><h2 className="nx-h-obj nx-num">{fmtLap(run.stats.bestLapS)}</h2><p className="nx-q">{run.driver || "No name"}, {run.trackName || run.track}</p></div>
      <Section><Facts rows={[["Driven", run.startedAt ? when(run.startedAt) : null], ["Car model", modelName(model)], ["Laps", run.stats.laps || null], ["Cones hit", r.gone ? null : String(run.stats.totalCones)], ["Peak cornering", run.stats.peakLatG ? `${run.stats.peakLatG.toFixed(2)} g` : null]]} />
        {r.gone && <p className="nx-q nx-s12">This run is no longer on this computer. What Helios kept is shown.</p>}</Section>
      <Section title="Setup"><div className="nx-bn-form"><PickLine label="Driven on" value={link?.setup_id ?? null} placeholder="Not set" options={[...hub.mine.map((s) => ({ id: s.id, label: nameOf(s) })), ...(link ? ["-" as const, { id: "none", label: "Not set" }] : [])]} onChange={setLink} /></div>
        {!link && match && <p className="nx-q">Closest is {nameOf(match.setup)}, with {match.matched} of {plural(match.compared, "value")} the same. <Command onClick={() => setLink(match.setup.id)}>Use it</Command></p>}
        {run.stats.setup && hub.car && <Command onClick={fromRun}>New setup from this run</Command>}
      </Section>
      {against && diffs.length > 0 && <Section title={`Against ${nameOf(against)}`}><Facts rows={diffs.map((d) => [PLAIN[d.p.key] ?? d.p.label, <span key="v"><span className={d.match === false ? "nx-b6" : undefined}>{val(d.sim, d.p.decimals, d.p.unit)}</span>{d.setup != null && d.match === false && <span className="nx-q"> sheet has {val(d.setup, d.p.decimals, d.p.unit)}</span>}{d.setup == null && <span className="nx-q"> not on the sheet</span>}</span>])} /></Section>}
      {link && <Section title="Notes"><Words label="Notes" value={link.note} placeholder="What the driver said" onCommit={(note) => hub.edit("sim_run_links", link.id, { note })} /></Section>}
    </Inspector>
  );
}
