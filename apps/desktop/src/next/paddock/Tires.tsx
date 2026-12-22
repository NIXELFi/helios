/* Every tire by its own serial, in sets: tread, wear pattern, and how far it still goes. */
import { useEffect, useMemo, useRef, useState } from "react";
import { IconDots, IconPlus, IconRuler2 } from "@tabler/icons-react";
import { useSetupList } from "@helios/setup/db";
import {
  CORNERS, GRADES, GRADE_MEANS, isThin, patternAdvice, patternBetween, patternText, record, setPattern, toKm, fromKm, today,
  type Corner, type Grade, type Tire, type TireKind, type TireMeasurement, type TireStatus, type TireSummary,
} from "@helios/paddock";
import { ModuleBar } from "../shell";
import { Button, Checkbox, Command, DataList, DateField, Empty, Facts, Inspector, NumberField, Section, Segmented, ToolButton, coldSelection, cx, dateText, handSelection, only, openMenu, plural, type Column, type DataListHandle, type MenuItem, type Selection } from "../kit";
import { Frame } from "./Frame";
import { useHub } from "./hub";
import { Line, NumLine, PickLine, TextLine, Words } from "../bench/Form";
import { TreadPic, order } from "./parts/Tread";
import { WearStrip } from "./parts/WearStrip";
import { cornerName, lifeText, mm, nextNumber, serialOf } from "./words";

const STATUS: Record<TireStatus, string> = { active: "On the car", spare: "Spare", retired: "Retired" };
const RANK: Record<TireStatus, number> = { active: 0, spare: 1, retired: 2 };
type Draft = Record<string, Partial<Pick<TireMeasurement, "inner_mm" | "middle_mm" | "outer_mm" | "hardness_a">>>;
interface Set_ { id: string; name: string; tires: TireSummary[]; status: TireStatus }

function setsOf(tires: TireSummary[]): Set_[] {
  const by = new Map<string, TireSummary[]>();
  for (const t of tires) { const k = t.tire.set_name; by.set(k, [...(by.get(k) ?? []), t]); }
  return [...by].map(([name, list]) => ({
    id: `s:${name}`, name: name || "No set",
    tires: [...list].sort((a, b) => (CORNERS as string[]).indexOf(a.tire.corner) - (CORNERS as string[]).indexOf(b.tire.corner) || a.tire.serial.localeCompare(b.tire.serial, undefined, { numeric: true })),
    status: list.reduce<TireStatus>((a, t) => (RANK[t.tire.status] < RANK[a] ? t.tire.status : a), "retired"),
  })).sort((a, b) => RANK[a.status] - RANK[b.status] || Number(!a.name) - Number(!b.name) || a.name.localeCompare(b.name, undefined, { numeric: true }));
}
const blank = (o: Partial<Tire>): Tire => ({ ...record(), serial: "", set_name: "", corner: "", compound: "R20", kind: "SLK", grade: "AAA", date_code: "", size: "", weight_kg: null, circumference_mm: null, mounted: false, new_depth_mm: null, min_depth_mm: null, prior_km: 0, status: "spare", notes: "", ...o });

export function TiresScreen({ set: asked }: { set?: string | null }) {
  const hub = useHub();
  const { tires, dist } = hub;
  const sets = useMemo(() => setsOf(tires), [tires]);
  const [sel, setSel] = useState<Selection>(coldSelection(null));
  const [q, setQ] = useState("");
  const [folded, setFolded] = useState<ReadonlySet<string> | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [on, setOn] = useState({ date: today(), before: false });
  const list = useRef<DataListHandle>(null);
  // Picked once the list has it: a row just added is not in there yet.
  const [next, setNext] = useState<string | null>(null);
  useEffect(() => { if (next && tires.some((t) => t.tire.id === next)) { setSel(coldSelection(next)); setNext(null); } }, [next, tires]);
  const leadId = only(sel);
  const lead = tires.find((t) => t.tire.id === leadId) ?? null;
  const set = sets.find((s) => (lead ? s.tires.includes(lead) : asked != null ? s.id === `s:${asked}` : true)) ?? sets[0] ?? null;
  useEffect(() => { setSel(coldSelection(null)); setDraft(null); }, [asked]);
  const setId = set?.id;
  useEffect(() => setDraft(null), [setId]);
  const shut = folded ?? new Set(sets.filter((s) => s.status === "retired").map((s) => s.id));

  const columns = useMemo((): Column<TireSummary>[] => [
    { id: "c", head: "", width: 30, cell: (t) => <span className="nx-b6">{t.tire.corner.toUpperCase()}</span> },
    { id: "s", head: "Serial", width: "flex", min: 130, cell: (t) => <span className="nx-num nx-cut">{t.tire.serial}</span> },
    { id: "g", head: "Grade", width: 50, hideBelow: 560, cell: (t) => <span className="nx-q" data-tip={t.tire.grade ? GRADE_MEANS[t.tire.grade] : undefined}>{t.tire.grade}</span> },
    { id: "d", head: "Thinnest", width: 76, align: "end", cell: (t) => <span className={cx("nx-num", isThin(t) && "nx-danger nx-b6")}>{t.depth_mm != null ? mm(t.depth_mm) : ""}</span> },
    { id: "k", head: "Distance", width: 80, align: "end", cell: (t) => <span className="nx-num nx-q">{t.km > 0 ? dist(t.km) : ""}</span> },
    { id: "w", head: "Wear", headTip: "Millimetres per 100 km", width: 56, align: "end", hideBelow: 640, cell: (t) => <span className="nx-num nx-q">{t.basis === "measured" ? t.wear_mm_per_100km!.toFixed(1) : ""}</span> },
    { id: "p", head: "Pattern", width: "flex", min: 130, hideBelow: 780, cell: (t) => <span className="nx-cut">{t.pattern ? patternText(t.pattern) : ""}</span> },
    { id: "l", head: "Life", width: "flex", min: 110, hideBelow: 900, cell: (t) => <span className={cx("nx-cut", t.worn ? "nx-danger" : t.km_left == null && "nx-q")}>{t.tire.status === "retired" ? "" : lifeText(t, dist)}</span> },
  ], [dist]);

  const f = q.trim().toLowerCase();
  const groups = sets.map((s) => ({ id: s.id, title: s.name, count: s.tires.length, collapsed: !f && shut.has(s.id), items: f ? s.tires.filter((t) => `${t.tire.serial} ${t.tire.set_name} ${t.tire.date_code} ${t.tire.grade}`.toLowerCase().includes(f)) : s.tires })).filter((g) => g.items.length);

  const addSet = async () => {
    const n = nextNumber(tires.map((t) => t.tire));
    const like = tires[0]?.tire;
    const season = String(new Date().getFullYear() % 100);
    let k = 1;
    while (tires.some((t) => t.tire.set_name.toLowerCase() === `set ${k}`)) k++;
    const rows = CORNERS.map((corner, i) => blank({ corner, set_name: `SET ${k}`, compound: like?.compound || "R20", size: like?.size ?? "", serial: serialOf(season, like?.compound || "R20", "SLK", n + i) }));
    await hub.put("tires", rows, `SET ${k} added, serials ${rows[0]!.serial} to ${rows[3]!.serial.slice(-3)}.`);
    setNext(rows[0]!.id);
  };
  const setAll = (p: Partial<Tire>) => set?.tires.forEach((t) => hub.edit("tires", t.tire.id, p));
  const setMenu = (s: Set_): MenuItem[] => [
    { label: "Measure", run: () => { setSel(coldSelection(s.tires[0]!.tire.id)); setTimeout(() => start(), 0); } }, "-",
    ...(["active", "spare", "retired"] as const).map((k): MenuItem => ({ label: STATUS[k], checked: s.tires.every((t) => t.tire.status === k), run: () => s.tires.forEach((t) => hub.edit("tires", t.tire.id, { status: k, ...(k === "active" ? { mounted: true } : {}) })) })),
    "-", { label: "Delete the set", run: () => void hub.remove({ tires: s.tires.map((t) => t.tire.id), measurements: s.tires.flatMap((t) => t.readings.map((m) => m.id)) }, `${s.name} deleted, with its readings.`) },
  ];
  const start = () => { setOn({ date: today(), before: false }); setDraft({}); };
  const filled = draft ? Object.entries(draft).filter(([, d]) => d.inner_mm != null || d.middle_mm != null || d.outer_mm != null) : [];
  const saveReadings = async () => {
    const rows = filled.map(([tire_id, d]): TireMeasurement => ({ ...record(), tire_id, date: on.date, before_running: on.before, inner_mm: d.inner_mm ?? null, middle_mm: d.middle_mm ?? null, outer_mm: d.outer_mm ?? null, hardness_a: d.hardness_a ?? null, notes: "" }));
    setSaving(true);
    if (await hub.put("measurements", rows, `${plural(rows.length, "reading")} saved for ${set?.name}.`)) setDraft(null);
    setSaving(false);
  };

  if (!tires.length) return <><ModuleBar title="Tires" sub="None yet" /><Frame body={<Empty note="Each tire gets a serial of its own. Distance adds up from the test days it was on, and Helios asks for a reading when one is due." action={<Button kind="filled" icon={IconPlus} onClick={() => void addSet()}>Add a set of four</Button>}>No tires yet.</Empty>} /></>;
  const v = set ? setPattern(set.tires.map((t) => t.pattern)) : null;
  return (
    <>
      <ModuleBar title="Tires" sub={`${plural(tires.length, "tire")}, ${plural(sets.filter((s) => s.name !== "No set").length, "set")}`}
        commands={<><ToolButton icon={IconPlus} label="Add a set of four" onClick={() => void addSet()} /><ToolButton icon={IconDots} label="More" menu why={set ? null : "Pick a set"} onClick={(e) => set && openMenu(e.currentTarget, setMenu(set), { align: "end" })} /></>}
        filter={{ value: q, onChange: setQ, placeholder: "Filter tires", onLeave: () => list.current?.focus() }} inspector={{ shown: hub.inspector, onChange: hub.setInspector }} />
      <Frame
        stageHeight={draft ? 344 : 312}
        stage={set && (
          <section className="nx-stage nx-onstage nx-bn-stage" aria-label={set.name}>
            <div className="nx-bn-hero nx-bn-slim">
              <h1 className="nx-h-big">{set.name}</h1>
              <p className="nx-q">{STATUS[set.status]}{set.tires[0]!.km > 0 ? `, ${dist(Math.max(...set.tires.map((t) => t.km)))}` : ""}</p>
              {draft ? (
                <div className="nx-pk-measure">
                  <DateField small label="Measured on" value={on.date} allowEmpty={false} onCommit={(d) => d && setOn({ ...on, date: d })} />
                  <Checkbox checked={on.before} onChange={(before) => setOn({ ...on, before })}>Before that day's running</Checkbox>
                </div>
              ) : <>
                {set.tires.some((t) => t.pattern) && <p>{v!.camber || v!.pressure ? `All round: ${patternText(v!).toLowerCase()}.` : "No wear pattern shared by the whole set."}</p>}
                {v && patternAdvice(v).map((a) => <p key={a} className="nx-q">{a}</p>)}
              </>}
            </div>
            <div className="nx-bn-acts">
              {draft ? <><Button kind="filled" busy={saving} why={filled.length ? null : "Type at least one depth"} onClick={() => void saveReadings()}>Save readings</Button><Button onClick={() => setDraft(null)}>Cancel</Button></>
                : <Button icon={IconRuler2} onClick={start}>Measure</Button>}
            </div>
            <div className={cx("nx-pk-corners", !set.tires.some((t) => t.tire.corner) && "nx-pk-loose")}>
              {set.tires.slice(0, 4).map((t) => <Corner_ key={t.tire.id} t={t} on={leadId === t.tire.id} draft={draft ? draft[t.tire.id] ?? {} : null} onDraft={(d) => setDraft((was) => ({ ...was, [t.tire.id]: { ...was?.[t.tire.id], ...d } }))} onPick={() => setSel(handSelection(t.tire.id))} />)}
              {set.tires.length > 4 && <p className="nx-q nx-pk-rest">{set.tires.length - 4} more below</p>}
            </div>
          </section>
        )}
        body={<DataList ref={list} label="Tires" head columns={columns} groups={groups} getId={(t) => t.tire.id} getLabel={(t) => t.tire.serial} describe={(t) => `${t.tire.set_name}, ${t.depth_mm != null ? mm(t.depth_mm) : "not measured"}`} selection={sel} onSelect={setSel} multi={false} persist="paddock.tires"
          onToggleGroup={(id, c) => { const n = new Set(shut); if (c) n.add(id); else n.delete(id); setFolded(n); }}
          menu={(t) => [
            ...(["active", "spare", "retired"] as const).map((k): MenuItem => ({ label: STATUS[k], checked: t.tire.status === k, run: () => hub.edit("tires", t.tire.id, { status: k }) })), "-",
            { label: "Delete", run: () => void hub.remove({ tires: [t.tire.id], measurements: t.readings.map((m) => m.id) }, `${t.tire.serial} deleted, with its readings.`) },
          ]}
          empty={<Empty action={<Button onClick={() => setQ("")}>Show all</Button>}>Nothing matches.</Empty>} />}
        side={lead ? <TireSide key={lead.tire.id} t={lead} sets={sets.map((s) => s.tires[0]!.tire.set_name)} /> : set ? <SetSide set={set} onAll={setAll} /> : undefined}
        strip={set ? <WearStrip tires={set.tires} value={leadId} onPick={(id) => setSel(leadId === id ? coldSelection(null) : handSelection(id))} /> : undefined}
      />
    </>
  );
}

function Corner_({ t, on, draft, onDraft, onPick }: { t: TireSummary; on: boolean; draft: Draft[string] | null; onDraft: (d: Draft[string]) => void; onPick: () => void }) {
  const full = t.readings.filter((m) => m.inner_mm != null && m.middle_mm != null && m.outer_mm != null);
  const last = full[full.length - 1] ?? null;
  const o = order(t.tire.corner);
  const c = t.tire.corner;
  const name = c ? cornerName[c] : t.tire.serial;
  const thin = isThin(t);
  const head = <><b className="nx-b6">{c ? c.toUpperCase() : t.tire.serial}</b><span className={cx("nx-s12 nx-cut", thin ? "nx-danger nx-b5" : "nx-q")}>{thin ? "Worn out" : t.pattern ? patternText(t.pattern) : last ? "" : "Not measured"}</span></>;
  if (draft) return (
    <div className="nx-pk-corner" style={{ gridArea: c || undefined }}>
      <span className="nx-pk-chead">{head}</span>
      <div className="nx-pk-dins">{o.map((k) => <label key={k}><NumberField small allowEmpty label={`${name}, ${k.slice(0, -3)}`} min={0} max={12} value={draft[k] ?? null} placeholder={last?.[k]?.toFixed(1)} onCommit={(v) => onDraft({ [k]: v })} /><span className="nx-q nx-s12">{k === "inner_mm" ? "Inner" : k === "outer_mm" ? "Outer" : "Middle"}</span></label>)}</div>
      <label className="nx-pk-shore"><span className="nx-q nx-s12">Durometer</span><NumberField small allowEmpty label={`${name}, durometer`} min={0} max={100} width={76} value={draft.hardness_a ?? null} placeholder={last?.hardness_a?.toFixed(0)} onCommit={(v) => onDraft({ hardness_a: v })} /></label>
    </div>
  );
  return (
    <button type="button" className={cx("nx-pk-corner", on && "nx-on")} style={{ gridArea: c || undefined }} aria-pressed={on} onClick={onPick}>
      <span className="nx-pk-chead">{head}</span>
      <TreadPic corner={c} now={last} first={full.length > 1 ? full[0]! : null} min={t.tire.min_depth_mm} danger={thin} />
      {last && <span className="nx-pk-depths nx-num">{o.map((k) => <span key={k} data-tip={k === "inner_mm" ? "Inner" : k === "outer_mm" ? "Outer" : "Middle"}>{last[k]!.toFixed(1)}</span>)}</span>}
    </button>
  );
}

function SetSide({ set, onAll }: { set: Set_; onAll: (p: Partial<Tire>) => void }) {
  const hub = useHub();
  const u = hub.prefs.unit;
  const same = <K extends keyof Tire>(k: K): Tire[K] | null => (set.tires.every((t) => t.tire[k] === set.tires[0]!.tire[k]) ? set.tires[0]!.tire[k] : null);
  const left = set.tires.map((t) => t.km_left).filter((x): x is number => x != null);
  const bare = set.tires.some((t) => !t.tire.corner);
  return (
    <Inspector>
      <Section level={2} title={set.name}>
        <div className="nx-bn-form">
          <TextLine label="Set" value={same("set_name") ?? ""} onCommit={(set_name) => onAll({ set_name })} />
          <PickLine<TireStatus> label="Where" value={same("status")} placeholder="Mixed" options={(["active", "spare", "retired"] as const).map((k) => ({ id: k, label: STATUS[k] }))} onChange={(status) => onAll({ status })} />
          <NumLine label="Replace at" unit="mm" value={same("min_depth_mm")} step={0.1} onCommit={(min_depth_mm) => onAll({ min_depth_mm })} note="The thinnest point that is still safe to run" />
        </div>
        {bare && set.tires.length === 4 && <p className="nx-bn-gap">These four have no corners yet. <Command onClick={() => set.tires.forEach((t, i) => hub.edit("tires", t.tire.id, { corner: CORNERS[i]! }))}>Use the order listed</Command></p>}
      </Section>
      <Section title="Life">
        <Facts rows={[
          ["Left", left.length ? `${hub.dist(Math.min(...left), 0)}, by the worst corner` : lifeText(set.tires[0]!, hub.dist)],
          ["Not logged", set.tires.some((t) => t.unlogged_mm >= 0.5) ? `Up to ${mm(Math.max(...set.tires.map((t) => t.unlogged_mm)))} wore off with no distance logged. It is left out of the wear rate.` : null],
        ]} />
      </Section>
      <Section title="Reminder"><div className="nx-bn-form"><NumLine label="Measure every" unit={u} value={fromKm(hub.prefs.remeasure_km, u)} digits={1} min={1} onCommit={(v) => v && hub.setPrefs({ remeasure_km: toKm(v, u) })} /></div></Section>
    </Inspector>
  );
}

function TireSide({ t, sets }: { t: TireSummary; sets: string[] }) {
  const hub = useHub();
  const [view, setView] = useState<"wear" | "tire">("wear");
  const x = t.tire;
  const set = (p: Partial<Tire>) => hub.edit("tires", x.id, p);
  const u = hub.prefs.unit;
  const last = t.readings[t.readings.length - 1];
  const taken = (v: string) => hub.tires.some((o) => o.tire.id !== x.id && o.tire.serial === v.trim());
  return (
    <Inspector>
      <div className="nx-bn-ohead"><h2 className="nx-h-obj">{x.serial}</h2><p className="nx-q">{[x.corner && cornerName[x.corner], x.set_name].filter(Boolean).join(", ")}</p></div>
      <Segmented label="Show" items={[{ id: "wear", label: "Wear" }, { id: "tire", label: "Tire" }]} value={view} onChange={setView} />
      {view === "wear" ? <>
        <Section>
          <Facts rows={[
            ["Thinnest", t.depth_mm != null && last ? `${mm(t.depth_mm, 2)}, ${dateText(last.date)}` : "Never measured"],
            ["Now, about", t.depth_now_mm != null && t.km_since_measured >= 1 && t.wear_mm_per_100km != null ? mm(t.depth_now_mm) : null],
            ["Distance", hub.dist(t.km)], ["Since measured", t.readings.length && t.km_since_measured >= 0.05 ? hub.dist(t.km_since_measured) : null],
            ["Wear", t.wear_mm_per_100km != null ? `${mm(t.wear_mm_per_100km)} per 100 km${t.basis === "compound" ? `, from other ${x.compound} tires` : ""}` : null],
            ["Life", lifeText(t, hub.dist)],
          ]} />
        </Section>
        {t.pattern && <Section title="Wear pattern">
          <p>{patternText(t.pattern)}.</p>
          {patternAdvice(t.pattern).map((a) => <p key={a} className="nx-q">{a}</p>)}
          <Lost i={t.pattern.inner} m={t.pattern.middle} o={t.pattern.outer} />
          <p className="nx-q nx-s12">Worn away {dateText(t.pattern.from)} to {dateText(t.pattern.to)}. Toe, driving and flipping the tire on its rim change this too.</p>
          <OnSetup tire={x.id} corner={x.corner} />
        </Section>}
        <Section title="Readings" count={t.readings.length || undefined}>
          {[...t.readings].reverse().map((m) => {
            const i = t.readings.indexOf(m);
            const p = i > 0 ? patternBetween(t.readings[i - 1]!, m) : null;
            return (
              <div key={m.id} className="nx-pk-reading" onContextMenu={(e) => { e.preventDefault(); openMenu({ x: e.clientX, y: e.clientY }, [{ label: "Delete reading", run: () => void hub.remove({ measurements: [m.id] }, "Reading deleted.") }]); }}>
                <span className="nx-b5">{dateText(m.date)}</span>
                <span className="nx-num">{[m.inner_mm, m.middle_mm, m.outer_mm].map((v) => v?.toFixed(2) ?? "?").join("  ")}</span>
                <span className="nx-num nx-q">{m.hardness_a != null ? `${Math.round(m.hardness_a)} A` : ""}</span>
                {(m.notes || p?.camber || p?.pressure) && <span className="nx-q nx-s12 nx-pk-wide">{[p && (p.camber || p.pressure) ? `Since the one before: ${patternText(p).toLowerCase()}` : "", m.notes].filter(Boolean).join(". ")}</span>}
              </div>
            );
          })}
          {t.readings.length > 0 ? <p className="nx-q nx-s12">Inner, middle, outer in mm. Durometer, Shore A.</p> : <p className="nx-q">Press Measure to add the first.</p>}
        </Section>
      </> : <>
        <Section><div className="nx-bn-form">
          <TextLine label="Serial" value={x.serial} validate={(v) => (!v.trim() ? "It needs a serial" : taken(v) ? "Another tire has that" : null)} onCommit={(serial) => set({ serial })} />
          <PickLine label="Set" value={x.set_name || null} placeholder="No set" options={[...new Set(sets)].filter(Boolean).map((s) => ({ id: s, label: s }))} onChange={(set_name) => set({ set_name })} />
          <PickLine<Corner> label="Corner" value={x.corner || null} placeholder="Not known" options={CORNERS.map((c) => ({ id: c, label: cornerName[c] }))} onChange={(corner) => set({ corner })} />
          <PickLine<TireStatus> label="Where" value={x.status} options={(["active", "spare", "retired"] as const).map((k) => ({ id: k, label: STATUS[k] }))} onChange={(status) => set({ status })} />
          <PickLine<Grade> label="Grade" value={x.grade || null} placeholder="Not graded" options={GRADES.map((g) => ({ id: g, label: `${g}, ${GRADE_MEANS[g].toLowerCase()}` }))} onChange={(grade) => set({ grade })} />
        </div></Section>
        <Section title="Tire"><div className="nx-bn-form">
          <TextLine label="Compound" value={x.compound} onCommit={(compound) => set({ compound })} />
          <PickLine<TireKind> label="Type" value={x.kind} options={[{ id: "SLK", label: "Slick" }, { id: "WET", label: "Wet" }]} onChange={(kind) => set({ kind })} />
          <TextLine label="Date code" value={x.date_code} onCommit={(date_code) => set({ date_code })} />
          <TextLine label="Size" value={x.size} placeholder="16x7.5-10" onCommit={(size) => set({ size })} />
          <NumLine label="Weight" unit="kg" digits={3} value={x.weight_kg} onCommit={(weight_kg) => set({ weight_kg })} />
          <NumLine label="Around" unit="mm" value={x.circumference_mm} onCommit={(circumference_mm) => set({ circumference_mm })} note="Mounted circumference" />
          <Line label="Mounted"><Checkbox checked={x.mounted} onChange={(mounted) => set({ mounted })}>On a wheel</Checkbox></Line>
          <NumLine label="When new" unit="mm" value={x.new_depth_mm} onCommit={(new_depth_mm) => set({ new_depth_mm })} />
          <NumLine label="Replace at" unit="mm" value={x.min_depth_mm} onCommit={(min_depth_mm) => set({ min_depth_mm })} />
          <NumLine label="Ran before" unit={u} value={fromKm(x.prior_km, u)} onCommit={(v) => set({ prior_km: toKm(v ?? 0, u) })} />
        </div></Section>
        <Section title="Notes"><Words label="Notes" value={x.notes} onCommit={(notes) => set({ notes })} /></Section>
      </>}
    </Inspector>
  );
}

/** What wore away at each point, to compare by eye. */
function Lost({ i, m, o }: { i: number; m: number; o: number }) {
  const top = Math.max(i, m, o, 0.1);
  return <div className="nx-pk-lost">{([["Inner", i], ["Middle", m], ["Outer", o]] as const).map(([k, v]) => <div key={k}><span className="nx-q">{k}</span><span><i style={{ width: `${(Math.max(0, v) / top) * 100}%` }} /></span><span className="nx-num">{mm(v, 2)}</span></div>)}</div>;
}
/** The camber and pressure it last ran with, where a test day names its setup. */
function OnSetup({ tire, corner }: { tire: string; corner: string }) {
  const { sessions } = useHub();
  const id = sessions.find((s) => s.session.setup_id && s.rows.some((r) => r.counted && CORNERS.some((c) => (r.run.tires ?? s.session.tires)[c] === tire)))?.session.setup_id;
  const setup = useSetupList().find((s) => s.id === id);
  const k = corner && setup ? setup.corners[corner as Corner] : null;
  if (!k || (k.camber_deg == null && k.pressure_psi == null)) return null;
  return <p>It last ran {[k.camber_deg != null && `${k.camber_deg}° camber`, k.pressure_psi != null && `${k.pressure_psi} psi`].filter(Boolean).join(" and ")}.</p>;
}
