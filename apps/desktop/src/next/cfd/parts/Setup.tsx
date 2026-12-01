/* How the next run is set up. A popover from the button beside Run; nothing here starts anything. */
import { useState } from "react";
import { PRESETS, findPreset } from "../../../modules/cfd/lib/presets";
import type { JunctionKind } from "../../../modules/cfd/state/types";
import { Checkbox, NumberField, Popup, RadioList, Segmented, TextField } from "../../kit";
import { presetWord, rpms, runProblems, type RunPrefs } from "../model/setup";
import { runPrefsNote } from "./words";

/** A popover is drawn at the window's edge, outside CFD's providers: no hub here. What it was opened with does not follow either, so it keeps its own. */
export function RunSetup({ prefs, setPrefs }: { prefs: RunPrefs; setPrefs: (p: Partial<RunPrefs>) => void }) {
  const [p, setP] = useState(prefs);
  const set = (next: Partial<RunPrefs>) => {
    setP((was) => ({ ...was, ...next }));
    setPrefs(next);
  };
  const r = rpms(p);
  const bad = runProblems(p);
  const [list, setList] = useState(p.list ?? "");
  return (
    <div className="nx-cf-setup">
      <Segmented label="What to run" items={[{ id: "sweep", label: "Speeds" }, { id: "one", label: "One speed" }]} value={p.kind} onChange={(kind) => set({ kind })} />
      {p.kind === "sweep" ? (
        <>
          <RadioList label="Which speeds" value={p.list === null ? "range" : "list"} options={[{ id: "range", label: "A range" }, { id: "list", label: "A list" }]} onChange={(k) => set({ list: k === "list" ? (list || `${p.from}, ${p.to}`) : null })} />
          {p.list === null ? (
            <div className="nx-cf-three">
              <label>From<NumberField small label="From" value={p.from} min={500} max={20000} step={500} onCommit={(v) => v !== null && set({ from: v })} /></label>
              <label>To<NumberField small label="To" value={p.to} min={500} max={20000} step={500} onCommit={(v) => v !== null && set({ to: v })} /></label>
              <label>By<NumberField small label="By" value={p.by} min={1} max={5000} step={50} onCommit={(v) => v !== null && set({ by: v })} /></label>
            </div>
          ) : (
            <TextField label="Speeds" value={p.list} placeholder="6000:9000:250, 11000" onChange={(v) => { setList(v); set({ list: v }); }} />
          )}
          <p className="nx-q nx-s12">{r.ok ? `${r.rpms.length} speeds, rpm` : r.error}</p>
        </>
      ) : (
        <div className="nx-cf-three"><label>Speed, rpm<NumberField small label="Speed" value={p.rpm} min={500} max={20000} step={250} onCommit={(v) => v !== null && set({ rpm: v })} /></label></div>
      )}
      <div className="nx-cf-setrow"><span>Physics</span><Popup small label="Physics" value={p.preset} options={PRESETS.map((x) => ({ id: x.id, label: presetWord(x.id) }))} onChange={(preset) => set({ preset })} /></div>
      <p className="nx-q nx-s12">{runPrefsNote(findPreset(p.preset))}</p>
      <div className="nx-cf-three">
        <label>Cycles, at most<NumberField small label="Cycles at most" value={p.cycles} min={1} max={200} step={1} onCommit={(v) => v !== null && set({ cycles: v })} /></label>
        <label>At least<NumberField small label="Cycles at least" value={p.minCycles} min={0} max={50} step={1} onCommit={(v) => v !== null && set({ minCycles: v })} /></label>
        <label>Settled within<NumberField small label="Settled within" value={p.tol} min={0} max={1} onCommit={(v) => v !== null && set({ tol: v })} /></label>
      </div>
      <div className="nx-cf-setrow"><span>Pipes join as</span><Popup<JunctionKind> small label="Pipes join as" value={p.junction} options={[{ id: "characteristic", label: "Characteristic" }, { id: "stagnation", label: "Stagnation" }]} onChange={(junction) => set({ junction })} /></div>
      {p.junction === "stagnation" && <p className="nx-q nx-s12">A stagnation join takes most of every wave that reaches it, so runner and header lengths hardly matter.</p>}
      <div className="nx-cf-keep">
        <span className="nx-b6">Keep</span>
        <Checkbox checked={p.pv} onChange={(pv) => set({ pv })}>P V loops</Checkbox>
        <Checkbox checked={p.profiles} onChange={(profiles) => set({ profiles })}>Pipe profiles</Checkbox>
        <Checkbox checked={p.waves} onChange={(waves) => set({ waves })}>Waves<span className="nx-q">, large on disk</span></Checkbox>
      </div>
      {bad.length > 0 && <p className="nx-danger nx-s12" role="alert">{bad[0]}</p>}
    </div>
  );
}
