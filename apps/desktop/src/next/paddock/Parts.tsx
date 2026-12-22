/* Parts with a service life. Distance and engine hours add up from every test day after they went on. */
import { useEffect, useMemo, useRef, useState } from "react";
import { IconPlus } from "@tabler/icons-react";
import { SYSTEMS, fromKm, record, toKm, today, type Part, type PartSummary, type Stage } from "@helios/paddock";
import { ModuleBar } from "../shell";
import { Button, DataList, Empty, Facts, Inspector, Section, ToolButton, coldSelection, cx, dateText, only, plural, type Column, type DataListHandle, type Selection } from "../kit";
import { Frame } from "./Frame";
import { useHub } from "./hub";
import { DateLine, NumLine, PickLine, TextLine, Words } from "../bench/Form";
import { newProblem } from "./new";
import { PartDistance, PartFatigue } from "./parts/Life";
import { LoadsPerKm, PartLoads } from "./parts/Loads";
import { hours, leftOf, stageName } from "./words";

/** Parts that have a left and a right one. */
const SIDED = new Set(["Suspension", "Steering", "Brakes", "Wheels & Tires", "Drivetrain"]);

/** A typed distance says nothing about the engine. */
const noHours = (p: PartSummary): boolean => p.part.typed_km != null && p.hours === 0;
export function PartsScreen({ id: asked }: { id?: string | null }) {
  const hub = useHub();
  const { parts, dist } = hub;
  const [sel, setSel] = useState<Selection>(coldSelection(asked ?? null));
  const [q, setQ] = useState("");
  const [shut, setShut] = useState<ReadonlySet<string>>(new Set(["off"]));
  const list = useRef<DataListHandle>(null);
  const here = parts.some((p) => p.part.id === asked);
  useEffect(() => { if (asked && here) setSel(coldSelection(asked)); }, [asked, here]);
  const picked = parts.find((p) => p.part.id === only(sel)) ?? null;
  const f = q.trim().toLowerCase();
  const shown = parts.filter((p) => !f || `${p.part.name} ${p.part.serial} ${p.part.system}`.toLowerCase().includes(f)).sort((a, b) => (b.used ?? -1) - (a.used ?? -1) || a.part.name.localeCompare(b.part.name));
  const add = async () => {
    const p: Part = { ...record(), car: hub.car || hub.cars[0] || "", name: "New part", serial: "", system: "Drivetrain", installed_on: today(), removed_on: "", prior_km: 0, prior_hours: 0, life_km: null, life_hours: null, notes: "" };
    await hub.put("parts", [p], "Part added. Name it at the right.");
    hub.setInspector(true);
    hub.go({ at: "parts", id: p.id }, { replace: true });
  };
  const columns = useMemo((): Column<PartSummary>[] => [
    { id: "n", head: "Part", width: "flex", min: 150, cell: (p) => <span className="nx-cut">{p.part.name}{p.part.serial && <span className="nx-q nx-num">, {p.part.serial}</span>}</span> },
    { id: "s", head: "System", width: 116, hideBelow: 620, cell: (p) => <span className="nx-q nx-cut">{p.part.system}</span> },
    { id: "f", head: "Went on", width: 96, hideBelow: 760, cell: (p) => <span className="nx-q">{p.part.installed_on ? dateText(p.part.installed_on, { column: true }) : "Always"}</span> },
    { id: "k", head: "Distance", width: 84, align: "end", cell: (p) => <span className="nx-num">{dist(p.km)}</span> },
    { id: "h", head: "Engine", width: 66, align: "end", hideBelow: 540, cell: (p) => <span className="nx-num nx-q">{noHours(p) ? "" : hours(p.hours)}</span> },
    { id: "l", head: "Service life", width: "flex", min: 170, cell: (p) => p.used == null ? <span className="nx-q">Not set</span> : <span className="nx-pk-life"><span><i className={cx(p.used >= 1 && "nx-bad")} style={{ width: `${Math.min(100, p.used * 100)}%` }} /></span><span className={cx("nx-cut", p.used >= 0.8 && "nx-danger")}>{leftOf(p, dist)}</span></span> },
  ], [dist]);
  const set = (p: Partial<Part>) => picked && hub.edit("parts", picked.part.id, p);
  const u = hub.prefs.unit;
  return (
    <>
      <ModuleBar title="Parts" sub={parts.length ? plural(parts.length, "part") : "None yet"} commands={<ToolButton icon={IconPlus} label="Add a part" onClick={() => void add()} />}
        filter={{ value: q, onChange: setQ, placeholder: "Filter parts", onLeave: () => list.current?.focus() }} inspector={{ shown: hub.inspector, onChange: hub.setInspector }} />
      <Frame
        body={<DataList ref={list} label="Parts" head pad={8} columns={columns} groups={[{ id: "on", items: shown.filter((p) => p.on_car) }, ...(shown.some((p) => !p.on_car) ? [{ id: "off", title: "Taken off", count: shown.filter((p) => !p.on_car).length, collapsed: !f && shut.has("off"), items: shown.filter((p) => !p.on_car) }] : [])]}
          getId={(p) => p.part.id} getLabel={(p) => p.part.name} describe={(p) => `${dist(p.km)}, ${leftOf(p, dist)}`} selection={sel} onSelect={setSel} multi={false} persist="paddock.parts"
          onToggleGroup={(id, c) => { const n = new Set(shut); if (c) n.add(id); else n.delete(id); setShut(n); }}
          menu={(p) => [
            { label: p.part.removed_on ? "Put it back on" : "Take it off today", run: () => hub.edit("parts", p.part.id, { removed_on: p.part.removed_on ? "" : today() }) },
            { label: "Log a problem with it", run: () => void newProblem(hub, { part_id: p.part.id, system: p.part.system }) }, "-",
            { label: "Delete", run: () => void hub.remove({ parts: [p.part.id] }, `${p.part.name} deleted.`) },
          ]}
          empty={<Empty note={parts.length ? undefined : "Chain, clutch, engine, wheel bearings, brake pads: each adds up distance and engine hours from the day it goes on the car."} action={parts.length ? <Button onClick={() => setQ("")}>Show all</Button> : <Button kind="filled" icon={IconPlus} onClick={() => void add()}>Add a part</Button>}>{parts.length ? "Nothing matches." : "No parts are tracked yet."}</Empty>} />}
        side={picked ? (
          <Inspector>
            <div className="nx-bn-ohead"><h2 className="nx-h-obj">{picked.part.name}</h2><p className="nx-q nx-num">{dist(picked.km)}{!noHours(picked) && `, ${hours(picked.hours)} of engine`}</p></div>
            <Section><div className="nx-bn-form">
              <TextLine label="Name" value={picked.part.name} validate={(v) => (v.trim() ? null : "It needs a name")} onCommit={(name) => set({ name })} />
              <TextLine label="Serial" value={picked.part.serial} onCommit={(serial) => set({ serial })} />
              <PickLine label="System" value={picked.part.system} options={SYSTEMS.map((s) => ({ id: s as string, label: s }))} onChange={(system) => set({ system })} />
              <TextLine label="Car" value={picked.part.car} onCommit={(car) => set({ car })} />
              {SIDED.has(picked.part.system) && <PickLine<"left" | "right" | "both"> label="Side" value={picked.part.side || "both"} options={[{ id: "left", label: "Left" }, { id: "right", label: "Right" }, { id: "both", label: "Both or neither" }]} onChange={(v) => set({ side: v === "both" ? "" : v })} />}
              {picked.part.system === "Suspension" && <PickLine<"front" | "rear" | "none"> label="Roll bar" value={picked.part.bar || "none"} options={[{ id: "none", label: "Not part of one" }, { id: "front", label: "Front" }, { id: "rear", label: "Rear" }]} onChange={(v) => set(v === "none" ? { bar: "", loaded_by: picked.part.loaded_by?.filter((x) => x !== "roll") } : { bar: v, loaded_by: [...new Set([...(picked.part.loaded_by ?? []), "roll" as const])] })} />}
              <DateLine allowEmpty label="Went on" value={picked.part.installed_on} onCommit={(installed_on) => set({ installed_on })} />
              <DateLine allowEmpty label="Came off" value={picked.part.removed_on} onCommit={(removed_on) => set({ removed_on })} />
            </div></Section>
            <PartDistance p={picked} set={set} />
            <PartLoads key={`l${picked.part.id}`} p={picked} onChange={(loaded_by) => set({ loaded_by })} />
            <PartFatigue key={picked.part.id} p={picked} set={set} />
            <Section title="Service life"><div className="nx-bn-form">
              <NumLine label="Distance" unit={u} digits={0} value={picked.part.life_km != null ? fromKm(picked.part.life_km, u) : null} onCommit={(v) => set({ life_km: v == null ? null : toKm(v, u) })} />
              <NumLine label="Engine" unit="h" digits={1} value={picked.part.life_hours} onCommit={(life_hours) => set({ life_hours })} />
            </div><Facts rows={[["Left", leftOf(picked, dist) || null], ...(["before", "competition", "after"] as Stage[]).map((k) => [stageName[k], picked.by_stage[k] > 0 && dist(picked.by_stage[k])] as const)]} /></Section>
            <Section title="Already on it"><div className="nx-bn-form">
              <NumLine label="Distance" unit={u} value={fromKm(picked.part.prior_km, u)} onCommit={(v) => set({ prior_km: toKm(v ?? 0, u) })} />
              <NumLine label="Engine" unit="h" value={picked.part.prior_hours} onCommit={(v) => set({ prior_hours: v ?? 0 })} />
            </div></Section>
            <Section title="Notes"><Words label="Notes" value={picked.part.notes} onCommit={(notes) => set({ notes })} /></Section>
          </Inspector>
        ) : parts.length ? <Inspector><LoadsPerKm rates={hub.rates} /></Inspector> : undefined}
      />
    </>
  );
}
