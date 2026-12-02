/* Up to four runs side by side, and where the difference between two of them comes from. */
import { useEffect, useMemo, useState } from "react";
import { attributeGap, fuelMapFromSweep, type EventScores, type GapStep } from "../../modules/cfd/lib/performance";
import { useCfd } from "../../modules/cfd/state/CfdContext";
import type { Study, SweepPoint } from "../../modules/cfd/state/types";
import { Button, Command, Empty, Inspector, NoteBar, Popup, RadioList, Section, openMenu, plural, useMedia, useStored, type MenuItem } from "../kit";
import { useHub } from "./hub";
import { changes, type Raw } from "./model/fields";
import { BAND, designName, metric, peak, pointsOf, rpmText, runNumbers, series, summary, valueAt, type Pt } from "./model/runs";
import { trialWords } from "./model/study";
import { Delta, DiffCurve, MiniCurve, Panes, num, signed, type Trace } from "./parts/Panes";
import { scaleOf } from "./Library";
import { PathPicture } from "./parts/Path";
import { diffOf } from "./parts/RunStrip";
import { carFor, curveOf, scoreSource, sourceKey, type Car } from "./score";
import { remembered, useWork } from "./work";
import { openReport } from "./Report";
import { MAX, PINS_KEY } from "./pins";

const HUES = ["tr-rpm", "tr-speed", "tr-aps", "tr-damper"] as const;

export interface Pin { id: string; study: Study; points: SweepPoint[]; name: string; what: string; path: string; config: Raw | null; car: Car }

/** Every result that has a whole curve: finished sweeps, and the best trial of a study. */
export function useSources(): Pin[] {
  const hub = useHub();
  const cfd = useCfd();
  return useMemo(() => {
    const out: Pin[] = [];
    for (const d of hub.designs) {
      const n = runNumbers(d.runs);
      for (const r of [...d.runs].reverse()) if (r.kind === "sweep" && r.points.length > 1) out.push({ id: r.id, study: r, points: pointsOf(r), name: r.name ?? d.name, what: r.name ? d.name : `run ${n.get(r.id)}`, path: d.path, config: r.config ?? hub.rawOf(d.path)?.raw ?? null, car: carFor(d.path, cfd.state) });
    }
    for (const s of hub.studies) {
      if (s.kind !== "optimization") continue;
      const t = s.trials.find((x) => x.trialIdx === s.bestTrialIdx && (x.sweepPoints?.length ?? 0) > 1);
      if (t) out.push({ id: s.id, study: s, points: [...t.sweepPoints!].sort((a, b) => a.rpm - b.rpm), name: s.name ?? designName(s.configPath), what: `best trial, ${trialWords(s, t)}`, path: s.configPath, config: null, car: carFor(s.configPath, cfd.state) });
    }
    return out;
  }, [hub.designs, hub.studies, hub, cfd.state]);
}

/**
 * Nothing picked: what there is. Runs of one design look alike, so the first one is a
 * curve and the others are what they gained or lost against it, as in the run strip.
 * Above them the picked ones (or all of them) on one axis.
 */
function Picker({ sources, onStart }: { sources: readonly Pin[]; onStart: (ids: string[]) => void }) {
  const [on, setOn] = useState<string[]>([]);
  const [x, setX] = useState<number | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const curves = useMemo(() => new Map(sources.map((s) => [s.id, series(s.points, metric("tq"), "brake")])), [sources]);
  const scale = useMemo(() => scaleOf([...curves.values()]), [curves]);
  const refId = on[0] ?? sources[0]?.id ?? "";
  const ref = sources.find((s) => s.id === refId);
  const base = curves.get(refId) ?? [];
  const most = useMemo(() => Math.max(0.5, ...sources.flatMap((s) => (s.id === refId ? [] : diffOf(curves.get(s.id) ?? [], base).map((p) => Math.abs(p.y))))), [sources, curves, refId, base]);
  const drawn = (on.length ? on : sources.slice(0, MAX).map((s) => s.id)).slice();
  if (over && !drawn.includes(over) && drawn.length) drawn.push(over);
  const hueOf = (id: string) => { const k = on.length ? on.indexOf(id) : drawn.indexOf(id); return k >= 0 ? HUES[k % HUES.length]! : "glyph"; };
  const TQ = metric("tq");
  const lead: Trace | null = drawn.length ? {
    id: "tq", label: TQ.label, unit: TQ.unit, digits: 1, hue: hueOf(drawn[0]!), pts: curves.get(drawn[0]!) ?? [], rest: "peak",
    extra: drawn.slice(1).map((id) => ({ id, label: "", hue: hueOf(id), pts: curves.get(id) ?? [], dash: !on.includes(id) && on.length > 0 })),
    under: (at) => <span className="nx-q">{at === null ? "at the crank" : `at ${rpmText(at)}`}</span>,
  } : null;
  return (
    <div className="nx-cf-pick nx-scroll" data-pane tabIndex={-1}>
      <div className="nx-cf-pickhead">
        <div><h2 className="nx-h-obj">Pick two to four runs</h2><p className="nx-q">{on.length === 0 ? "The first is what the others are measured against." : on.length === 1 ? "One more." : `${on.length} picked.`}</p></div>
        <Button kind="filled" why={on.length < 2 ? "Pick two" : null} onClick={() => onStart(on)}>Compare{on.length > 1 ? ` ${on.length}` : ""}</Button>
      </div>
      {lead && <div className="nx-cf-pickover"><Panes label="Torque of the runs" traces={[lead]} lo={scale.x0} hi={scale.x1} xLabel="rpm" tag={rpmText} cursor={x} onCursor={setX} minPane={180} /></div>}
      <div className="nx-cf-pickgrid" role="listbox" aria-multiselectable aria-label="Runs">
        {sources.map((s) => {
          const k = on.indexOf(s.id);
          const top = peak(curves.get(s.id) ?? []);
          const was = s.id === refId ? null : peak(base);
          const diff = s.id === refId ? null : diffOf(curves.get(s.id) ?? [], base);
          return (
            <button key={s.id} type="button" role="option" aria-selected={k >= 0} className="nx-cf-pickone" aria-disabled={(k < 0 && on.length >= MAX) || undefined} data-tip={k < 0 && on.length >= MAX ? "Four at most" : undefined} onPointerEnter={() => setOver(s.id)} onPointerLeave={() => setOver(null)} onClick={() => setOn(k >= 0 ? on.filter((x) => x !== s.id) : on.length < MAX ? [...on, s.id] : on)}>
              <span className="nx-cf-pickpic">{diff && diff.length > 1 ? <DiffCurve pts={diff} most={most} x0={scale.x0} x1={scale.x1} /> : <MiniCurve pts={curves.get(s.id) ?? []} {...scale} hue={k >= 0 ? HUES[k] : "tr-rpm"} />}{k >= 0 && <span className="nx-cf-pin"><i style={{ background: `var(--nx-${HUES[k]})` }} />{k === 0 ? "First" : k + 1}</span>}{top && <span className="nx-cf-runpk nx-num nx-s11"><span>{num(top.y, 1)} Nm</span>{was && <Delta v={top.y - was.y} d={1} />}</span>}</span>
              <span className="nx-b6 nx-cut">{s.study.name ? s.name : `${s.name}, ${s.what}`}</span>
              <span className="nx-q nx-s12 nx-cut nx-num">{s.id === refId && sources.length > 1 ? "The others are drawn against it" : top && was ? `Peak at ${rpmText(top.x)}, against ${ref!.study.name ? ref!.name : ref!.what}` : top ? `Peak at ${rpmText(top.x)}` : ""}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

const lastTwo = (sources: readonly Pin[]): string[] => (sources.length < 2 ? [] : [...sources].sort((a, b) => a.study.startedAt - b.study.startedAt).slice(-2).map((s) => s.id));

export function Compare() {
  const hub = useHub();
  const cfd = useCfd();
  const sources = useSources();
  const [stored, setPins] = useStored<string[] | null>(PINS_KEY, null);
  // Never chosen, or what was chosen is gone: the last two, the older one first. An emptied list stays empty.
  const pins = useMemo(() => (stored && (stored.length === 0 || stored.some((id) => sources.some((s) => s.id === id))) ? stored : lastTwo(sources)), [stored, sources]);
  const [gapB, setGapB] = useState<string | null>(null);
  const [event, setEvent] = useState<"autocross" | "endurance" | "accel" | "points">("autocross");
  const [x, setX] = useState<number | null>(null);
  const narrow = useMedia("(max-width: 1099px)");
  const base = cfd.state.referenceBaseline;
  const live = useMemo(() => pins.map((id) => sources.find((s) => s.id === id)).filter((p): p is Pin => !!p).slice(0, MAX), [pins, sources]);
  useEffect(() => live.forEach((p) => hub.wantRaw(p.path)), [live, hub]);

  const scores = useWork<Map<string, EventScores>>(live.length ? `cmp|${live.map((p) => sourceKey(p.id, p, p.car.vehicle, base)).join("|")}` : null, function* () {
    const m = new Map<string, EventScores>();
    for (const p of live) { yield; m.set(p.id, remembered(`score|${sourceKey(p.id, p, p.car.vehicle, base)}`, () => scoreSource(p, p.car.vehicle, base))); }
    return m;
  });
  const a = live[0] ?? null;
  const b = live.find((p) => p.id === gapB && p !== a) ?? live[1] ?? null;
  const gap = useWork<GapStep[]>(a && b ? `gap|${sourceKey(a.id, a, a.car.vehicle, base)}|${sourceKey(b.id, b, b.car.vehicle, base)}` : null, function* () {
    yield;
    return attributeGap({ label: a!.name, curve: curveOf(a!, a!.car.vehicle), vehicle: a!.car.vehicle, fuelMap: fuelMapFromSweep(a!.points) ?? undefined }, { label: b!.name, curve: curveOf(b!, b!.car.vehicle), vehicle: b!.car.vehicle, fuelMap: fuelMapFromSweep(b!.points) ?? undefined }, base);
  });

  const addMenu = (): MenuItem[] => {
    const by = new Map<string, Pin[]>();
    for (const s of sources) if (!pins.includes(s.id)) by.set(s.path, [...(by.get(s.path) ?? []), s]);
    return [...by].map(([path, list]): MenuItem => (list.length === 1 ? { label: `${designName(path)}, ${list[0]!.what}`, run: () => setPins([...live.map((p) => p.id), list[0]!.id]) } : { label: designName(path), items: list.map((s): MenuItem => ({ label: s.study.name ? s.name : s.what.charAt(0).toUpperCase() + s.what.slice(1), run: () => setPins([...live.map((p) => p.id), s.id]) })) }));
  };
  const drop = (id: string) => { const was = pins; setPins(live.filter((p) => p.id !== id).map((p) => p.id)); hub.note.show({ text: "Removed from Compare", action: { label: "Undo", run: () => setPins(was) } }); };

  if (!live.length) {
    return (
      <div className="nx-cf-cmpempty">
        {sources.length ? <Picker sources={sources} onStart={(ids) => setPins(ids)} /> : (
          <Empty note={"A sweep of two speeds or more, or a finished study, can be compared."} action={<Button onClick={() => hub.go({ at: "designs" })}>All designs</Button>}>Nothing can be compared yet.</Empty>
        )}
        <NoteBar note={hub.note.note} onClear={hub.note.clear} />
      </div>
    );
  }
  const addWhy = live.length >= MAX ? "Four at most" : sources.length === live.length ? "There are no others" : null;
  const short = (p: Pin) => (p.study.name ? p.name : `${p.name}, ${p.what}`);
  const TQ = metric("tq");
  const KW = metric("kw");
  const trace = (id: "tq" | "kw"): Trace => { const m = id === "tq" ? TQ : KW; return { id, label: m.label, unit: m.unit, digits: 1, hue: HUES[0], pts: series(live[0]!.points, m, "brake"), extra: live.slice(1).map((p, i) => ({ id: p.id, label: p.name, hue: HUES[i + 1]!, pts: series(p.points, m, "brake") })), rest: "peak", under: (at) => <span className="nx-q">{at === null ? "at the crank" : `at ${rpmText(at)}`}</span> }; };
  // Curves of one engine lie on each other: what the others gained or lost against the first is drawn by itself.
  const d = live.slice(1).map((p) => ({ p, pts: diffOf(series(p.points, TQ, "brake"), series(live[0]!.points, TQ, "brake")) }));
  const gain: Trace | null = d[0] && d[0].pts.length > 1 ? {
    id: "gain", label: "Difference", unit: "Nm", digits: 1, hue: HUES[1], pts: d[0].pts, zero: true, less: false, rest: "none", weight: 0.8,
    extra: d.slice(1).map((e, i) => ({ id: e.p.id, label: e.p.name, hue: HUES[i + 2]!, pts: e.pts })),
    say: (at) => { const v = at === null ? null : valueAt(d[0]!.pts, at); return v === null ? <>{signed(Math.max(...d[0]!.pts.map((q) => q.y)), 1)}<i>Nm most</i></> : <>{signed(v, 1)}<i>Nm</i></>; },
    under: () => <span className="nx-q nx-cf-against" data-tip={`Against ${short(live[0]!)}`}><span>against</span><span className="nx-cf-agname"><i style={{ background: `var(--nx-${HUES[0]})` }} /><span className="nx-cut">{short(live[0]!)}</span></span></span>,
  } : null;
  const xs: Pt[] = live.flatMap((p) => series(p.points, TQ, "brake"));
  const lo = Math.min(...xs.map((p) => p.x));
  const hi = Math.max(...xs.map((p) => p.x));
  const sums = live.map((p) => summary(p.points, "brake"));
  const rows: { label: string; unit: string; d: number; less: boolean; get: (i: number) => number | null }[] = [
    { label: "Peak torque", unit: "Nm", d: 1, less: false, get: (i) => sums[i]!.torque?.y ?? null },
    { label: "Peak power", unit: "kW", d: 1, less: false, get: (i) => sums[i]!.power?.y ?? null },
    { label: `Mean, ${BAND[0] / 1000}k to ${BAND[1] / 1000}k`, unit: "Nm", d: 1, less: false, get: (i) => sums[i]!.mean },
    { label: "Autocross", unit: "s", d: 2, less: true, get: (i) => scores.value?.get(live[i]!.id)?.autocross.lapTimeS ?? null },
    { label: "Endurance lap", unit: "s", d: 2, less: true, get: (i) => scores.value?.get(live[i]!.id)?.endurance.lapTimeS ?? null },
    { label: "Acceleration", unit: "s", d: 3, less: true, get: (i) => scores.value?.get(live[i]!.id)?.accel.timeS ?? null },
    { label: "Efficiency points", unit: "", d: 1, less: false, get: (i) => scores.value?.get(live[i]!.id)?.efficiency.points ?? null },
    { label: "Event points", unit: "", d: 1, less: false, get: (i) => scores.value?.get(live[i]!.id)?.totalPoints ?? null },
  ];
  // Inputs that are not the same everywhere, from the configs the runs kept.
  const diffs = new Map<string, { label: string; unit: string; v: (string | null)[] }>();
  if (a?.config) live.forEach((p, i) => { if (i && p.config) for (const c of changes(a.config!, p.config)) { if (c.id === "name") continue; const d = diffs.get(c.id) ?? { label: c.label, unit: c.unit, v: live.map(() => null) }; d.v[0] = c.from; d.v[i] = c.to; diffs.set(c.id, d); } });
  const val = (e: EventScores) => (event === "autocross" ? e.autocross.lapTimeS : event === "endurance" ? e.endurance.lapTimeS : event === "accel" ? e.accel.timeS : (e.totalPoints ?? 0));
  const steps = gap.value ? gap.value.slice(1).map((s, i) => ({ key: s.key, v: val(s.events) - val(gap.value![i]!.events) })) : [];
  const total = gap.value ? val(gap.value[gap.value.length - 1]!.events) - val(gap.value[0]!.events) : null;
  const dg = event === "points" ? 1 : 3;
  const max = Math.max(1e-9, ...steps.map((s) => Math.abs(s.v)));
  const STEP: Record<string, string> = { engine: "Engine", mass: "Mass", gearing: "Gearing", chassis: "Chassis" };

  return (
    <div className="nx-cf-cmp">
      <div className="nx-cf-cmpcharts">
        <Panes label="Curves of every run" traces={(narrow ? [trace("tq"), gain] : [trace("tq"), gain, trace("kw")]).filter((t): t is Trace => !!t)} lo={lo} hi={hi} xLabel="rpm" tag={rpmText} cursor={x} onCursor={setX} minPane={84} />
      </div>
      <div className="nx-cf-cmpbody">
        {narrow && (
          <div className="nx-cf-cmpcmds">
            <span className="nx-cut nx-q">{plural(live.length, "run")}, against the first</span>
            <Command aria-haspopup="menu" why={addWhy} onClick={(e) => openMenu(e.currentTarget, addMenu(), { align: "end", label: "Add" })}>Add...</Command>
            <Command aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, live.map((p): MenuItem => ({ label: short(p), run: () => drop(p.id) })), { align: "end", label: "Remove" })}>Remove...</Command>
            <Command onClick={() => openReport(live.map((p) => p.id))}>Report...</Command>
          </div>
        )}
        <div className="nx-cf-cmptable nx-scroll" data-pane>
          <table>
            <thead>
              <tr><th />{live.map((p, i) => <th key={p.id}><div className="nx-cf-cmppic"><PathPicture raw={p.config ?? hub.rawOf(p.path)?.raw ?? null} others={live.map((q) => q.config ?? hub.rawOf(q.path)?.raw ?? null)} room={6} cw={18} padL={6} padR={6} /></div><button type="button" className="nx-cf-nm nx-cmd" data-tip={p.path} onClick={() => hub.go(p.study.kind === "optimization" ? { at: "design", path: p.path, view: "studies", study: p.id } : { at: "design", path: p.path, view: "curves", run: p.id })}><i style={{ background: `var(--nx-${HUES[i]})` }} /><span className="nx-cut">{p.name}</span></button><div className="nx-q nx-s12 nx-cut">{p.what}{p.car.known ? `, ${p.car.key}` : ""}</div></th>)}</tr>
            </thead>
            <tbody>
              {rows.map((r) => <tr key={r.label}><th className="nx-q">{r.label}</th>{live.map((p, i) => { const v = r.get(i); const v0 = r.get(0); return <td key={p.id} className="nx-num">{v === null ? <span className="nx-q">{scores.busy && i >= 0 && ["s", ""].includes(r.unit) ? "..." : "none"}</span> : <><span className="nx-b5">{num(v, r.d)}</span> <span className="nx-q">{r.unit}</span></>}<span className="nx-cf-cmpd">{i > 0 && v !== null && v0 !== null && <Delta v={v - v0} d={r.d} less={r.less} />}</span></td>; })}</tr>)}
              {diffs.size > 0 && <tr><th className="nx-b6 nx-cf-cmph" colSpan={live.length + 1}>Different inputs, {diffs.size}</th></tr>}
              {[...diffs].map(([id, d]) => <tr key={id}><th className="nx-q">{d.label}</th>{live.map((p, i) => <td key={p.id} className="nx-num">{p.config === null ? <span className="nx-q">not kept</span> : <span className={d.v[i] === null ? "nx-q" : undefined}>{d.v[i] ?? d.v[0]} <span className="nx-q">{d.unit}</span></span>}<span className="nx-cf-cmpd" /></td>)}</tr>)}
            </tbody>
          </table>
        </div>
        {!narrow && (
          <div className="nx-cf-cmpside">
            <Inspector>
              {a && b ? (
                <>
                  <h2 className="nx-h-obj nx-num">{total === null ? "Working it out" : `${total > 0 ? "+" : ""}${num(total, dg)} ${event === "points" ? "points" : "s"}`}</h2>
                  <p className="nx-q">{short(b)} against {short(a)}</p>
                  <div className="nx-cf-setrow"><span className="nx-q">In</span><Popup small label="Event" value={event} options={[{ id: "autocross", label: "Autocross" }, { id: "endurance", label: "Endurance lap" }, { id: "accel", label: "Acceleration" }, { id: "points", label: "Event points", why: base?.enduranceTMin ? null : "Set the best times in Lap" }]} onChange={setEvent} /></div>
                  <div className="nx-cf-bars nx-cf-barsone">
                    {steps.map((s) => { const good = event === "points" ? s.v > 0 : s.v < 0; return <div key={s.key} className="nx-cf-bar"><span>{STEP[s.key] ?? s.key}</span><span className="nx-cf-bt nx-cf-solo">{Number(s.v.toFixed(dg)) !== 0 && <i className={good ? "nx-cf-fup" : "nx-cf-fdn"} style={{ left: 0, width: `${(100 * Math.abs(s.v)) / max}%` }} />}</span><span className={Number(s.v.toFixed(dg)) === 0 ? "nx-num nx-q" : "nx-num"}>{signed(s.v, dg)}</span></div>; })}
                  </div>
                  <p className="nx-q nx-s12">One thing changed at a time, engine first. The steps add up to the whole.</p>
                  {live.length > 2 && <Section title="Explain"><RadioList label="Explain" value={b.id} options={live.slice(1).map((p) => ({ id: p.id, label: short(p) }))} onChange={setGapB} /></Section>}
                </>
              ) : <p className="nx-q">Add another run to see where the difference comes from.</p>}
              <Section title="Runs" count={live.length} command={<Command aria-haspopup="menu" why={addWhy} onClick={(e) => openMenu(e.currentTarget, addMenu(), { align: "end" })}>Add...</Command>}>
                {live.map((p, i) => <div key={p.id} className="nx-cf-chg"><span className="nx-cf-nm"><i style={{ background: `var(--nx-${HUES[i]})` }} /><span className="nx-cut">{short(p)}</span></span><span className="nx-cf-chv">{i > 0 && <Command onClick={() => setPins([p.id, ...live.filter((q) => q.id !== p.id).map((q) => q.id)])}>First</Command>}<Command onClick={() => drop(p.id)}>Remove</Command></span></div>)}
                <p className="nx-q nx-s12">Differences are against the first.</p>
              </Section>
              <Command onClick={() => openReport(live.map((p) => p.id))}>Report of these...</Command>
            </Inspector>
          </div>
        )}
      </div>
      <NoteBar note={hub.note.note} onClear={hub.note.clear} />
    </div>
  );
}
