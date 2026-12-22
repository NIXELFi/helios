/* Try many spring and geometry combinations, keep the ones that meet every target. */
import { useMemo, useRef, useState } from "react";
import { DEFAULT_LIMITS, DISPLAY_COLUMNS, SWEEP_PARAMS, countConfigs, expandValues, runStudy, type ConfigResult, type Metric, type Range, type StudyResult, type SweepParam, type SweepPath, type Target } from "@helios/setup";
import { ModuleBar, useBusy } from "../shell";
import { Button, Checkbox, Command, DataList, Empty, Facts, Inspector, NumberField, Popup, RowButton, Section, coldSelection, count, cx, errorText, only, useSize, useStored, type Column, type Selection } from "../kit";
import { NumLine } from "../bench/Form";
import { Frame } from "./Frame";
import { nameOf, useHub } from "./hub";

const NAME: Record<SweepPath, [string, string, number]> = {
  frontSpringRate: ["Front spring", "lb/in", 0], rearSpringRate: ["Rear spring", "lb/in", 0], frontMotionRatio: ["Front motion ratio", "", 3], rearMotionRatio: ["Rear motion ratio", "", 3],
  frontRollCenterH: ["Front roll center", "in", 2], rearRollCenterH: ["Rear roll center", "in", 2], pitchCenterH: ["Pitch center", "in", 2], cgHeight: ["Center of gravity", "in", 2],
};
const METRIC: Record<Metric, { name: string; unit: string; d: number; k: number; start: Target["kind"] }> = {
  pitchGradient: { name: "Pitch", unit: "°/g", d: 3, k: 1, start: { kind: "range", min: 0.95, max: 1.15 } },
  rollGradient: { name: "Roll", unit: "°/g", d: 3, k: 1, start: { kind: "cover", min: 0.6, max: 0.66 } },
  rsd: { name: "Front roll stiffness", unit: "%", d: 1, k: 100, start: { kind: "range", min: 0.5, max: 0.55 } },
  rsdTire: { name: "Front roll stiffness with tires", unit: "%", d: 1, k: 100, start: { kind: "range", min: 0.5, max: 0.55 } },
  rollStiffness: { name: "Roll stiffness", unit: "lb·in/°", d: 0, k: 1, start: { kind: "atLeast", value: 12000 } },
  minAeroClearance: { name: "Least ground gap", unit: "in", d: 2, k: 1, start: { kind: "atLeast", value: 0.1 } },
};
type Kind = Target["kind"]["kind"];
const KIND: Record<Kind, string> = { range: "Between", cover: "Bars reach all of", value: "Close to", atLeast: "At least", atMost: "At most" };
const START: Target[] = [
  { id: "pitch", metric: "pitchGradient", kind: METRIC.pitchGradient.start, scope: { over: "config" }, weight: 1 },
  { id: "roll", metric: "rollGradient", kind: METRIC.rollGradient.start, scope: { over: "arbRange" }, weight: 1 },
];
const SWEEPS: SweepParam[] = SWEEP_PARAMS.map((p) => ({ path: p.path, enabled: p.path.endsWith("SpringRate"), min: p.suggestedMin, max: p.suggestedMax, step: p.step }));
const fmt = (v: number | Range | null, d: number, k = 1): string => (v == null ? "" : typeof v === "number" ? (v * k).toFixed(d) : `${(v.min * k).toFixed(d)} to ${(v.max * k).toFixed(d)}`);
const mid = (v: number | Range | null): number => (v == null ? -Infinity : typeof v === "number" ? v : (v.min + v.max) / 2);
const keyOf = (c: ConfigResult): string => Object.values(c.params).join("|");

export function StudyScreen() {
  const hub = useHub();
  const [sweeps, setSweeps] = useStored("helios.next.setup.sweeps", SWEEPS);
  const [targets, setTargets] = useStored("helios.next.setup.targets", START);
  const [ran, setRan] = useState<{ result: StudyResult; of: string; paths: SweepPath[] } | null>(null);
  const [done, setDone] = useState<number | null>(null);
  const [sel, setSel] = useState<Selection>(coldSelection(null));
  const [sort, setSort] = useState<{ id: string; dir: "asc" | "desc" }>({ id: "rank", dir: "asc" });
  const [all, setAll] = useState(false);
  const stop = useRef<AbortController | null>(null);
  const n = countConfigs(sweeps), cap = DEFAULT_LIMITS.maxConfigs;
  const asks = JSON.stringify([sweeps, targets, hub.base]);
  useBusy("setup-study", done !== null ? "A study is running" : null);
  const why = !hub.config ? "This car has no model yet" : !sweeps.some((s) => s.enabled) ? "Pick something to change" : !targets.length ? "Add a target" : n > cap ? `That is ${count(n)} combinations. The most is ${count(cap)}` : null;

  const run = async () => {
    stop.current = new AbortController();
    setDone(0);
    try {
      const result = await runStudy({ ...hub.base, frontArbConnected: true, rearArbConnected: true }, sweeps, targets, { signal: stop.current.signal, onProgress: setDone });
      setRan({ result, of: asks, paths: sweeps.filter((s) => s.enabled).map((s) => s.path) });
      setSel(coldSelection(result.configs[0] ? keyOf(result.configs[0]) : null));
      setAll(result.feasibleCount === 0);
      setSort({ id: "rank", dir: "asc" });
    } catch (e) { if ((e as Error).name !== "AbortError") hub.note.show({ tone: "error", text: `The study stopped. ${errorText((e as Error).message) ?? ""}`.trim() }); } finally { setDone(null); }
  };
  const paths = ran?.paths ?? [];
  const configs = ran?.result.configs;
  const rank = useMemo(() => new Map((configs ?? []).map((c, i) => [keyOf(c), i + 1])), [configs]);
  const columns = useMemo((): Column<ConfigResult>[] => [
    { id: "rank", head: "Rank", width: 52, align: "end", sortable: true, cell: (c) => <span className="nx-num nx-q">{rank.get(keyOf(c))}</span> },
    ...paths.map((p): Column<ConfigResult> => ({ id: p, head: NAME[p][0], headTip: NAME[p][1], width: 104, align: "end", sortable: true, cell: (c) => <span className="nx-num nx-b5">{c.params[p]!.toFixed(NAME[p][2])}</span> })),
    ...DISPLAY_COLUMNS.filter((d) => ["pitchGradient", "rollGradient", "rsd", "minAeroClearance", "frontRideFreq", "rearRideFreq"].includes(d.key)).map((d, i): Column<ConfigResult> => ({ id: d.key, head: ({ pitchGradient: "Pitch", rollGradient: "Roll", rsd: "Front stiffness", minAeroClearance: "Ground gap", frontRideFreq: "Ride, front", rearRideFreq: "Ride, rear" } as Record<string, string>)[d.key]!, headTip: d.unit.replace("deg/g", "°/g"), width: d.kind === "range" ? 118 : 84, align: "end", sortable: true, hideBelow: 520 + i * 60, cell: (c) => <span className="nx-num">{fmt(d.get(c), d.digits, d.pct ? 100 : 1)}</span> })),
    ...(all ? [{ id: "miss", head: "Misses", width: "flex", min: 90, cell: (c) => { const m = c.targets.filter((t) => !t.pass); return <span className={cx("nx-cut", "nx-q")}>{m.length ? m.map((t) => METRIC[t.target.metric].name.toLowerCase()).join(", ") : "Nothing"}</span>; } } satisfies Column<ConfigResult>] : []),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [ran, rank, all]);
  const shown = useMemo(() => {
    const val = (c: ConfigResult) => (sort.id === "rank" ? rank.get(keyOf(c))! : sort.id in c.params ? c.params[sort.id as SweepPath]! : mid(DISPLAY_COLUMNS.find((d) => d.key === sort.id)!.get(c)));
    return (configs ?? []).filter((c) => all || c.feasible).sort((a, b) => (val(a) - val(b)) * (sort.dir === "asc" ? 1 : -1)).slice(0, 500);
  }, [configs, all, sort, rank]);
  const pick = configs?.find((c) => keyOf(c) === only(sel)) ?? null;
  const setSweep = (path: SweepPath, p: Partial<SweepParam>) => setSweeps(sweeps.map((s) => (s.path === path ? { ...s, ...p } : s)));
  const setTarget = (id: string, p: Partial<Target>) => setTargets(targets.map((t) => (t.id === id ? { ...t, ...p } : t)));
  const newest = hub.mine.at(-1);
  const take = (c: ConfigResult) => {
    const f = c.params.frontSpringRate, r = c.params.rearSpringRate;
    void hub.addSetup(newest).then((s) => {
      if (!s) return;
      hub.edit("setups", s.id, { ...(f != null ? { "corners.fl.spring_lbs_in": f, "corners.fr.spring_lbs_in": f } : {}), ...(r != null ? { "corners.rl.spring_lbs_in": r, "corners.rr.spring_lbs_in": r } : {}), notes: "Springs from a study." });
      hub.go({ at: "setup", id: s.id });
    });
  };
  const other = pick ? Object.fromEntries(Object.entries(pick.params).map(([k, v]) => [`inputs.${k}`, v])) : {};
  return (
    <>
      <ModuleBar title="Study" sub={ran ? `${count(ran.result.feasibleCount)} of ${count(ran.result.total)} meet every target` : "Springs and geometry"}
        commands={done !== null ? <Button onClick={() => stop.current?.abort()}>Stop, {Math.round((done / Math.max(1, n)) * 100)} %</Button> : <Button why={why} onClick={() => void run()}>Try {count(n)}</Button>}
        inspector={{ shown: hub.inspector, onChange: hub.setInspector }} />
      <Frame
        stage={ran && configs ? <MapOf configs={configs} paths={paths} value={only(sel)} onPick={(c) => { setAll(all || !c.feasible); setSel(coldSelection(keyOf(c))); }} /> : undefined}
        body={ran ? <>
          <DataList label="Combinations" head pad={4} columns={columns} groups={[{ id: "all", items: shown }]} getId={keyOf} getLabel={keyOf} describe={(c) => (c.feasible ? "meets every target" : "misses a target")} selection={sel} onSelect={setSel} multi={false} sort={sort}
            onSort={(id) => setSort({ id, dir: sort.id === id && sort.dir === "asc" ? "desc" : "asc" })} empty={<Empty note="Loosen a target, or widen what changes." action={<Button onClick={() => setAll(true)}>Show the closest</Button>}>None of them meets every target.</Empty>} />
          <div className="nx-bn-foot nx-su-foot"><Checkbox checked={all} onChange={setAll}>Also show the ones that miss</Checkbox>{ran.of !== asks && <span className="nx-q nx-s12">You changed the study since. Run it again to see that.</span>}</div>
        </> : <Empty note="Pick what may change and what you want at the right. Helios tries every combination, with every roll bar position." action={<Button kind="filled" why={why} busy={done !== null} onClick={() => void run()}>Try {count(n)} combinations</Button>}>No study run yet.</Empty>}
        side={
          <Inspector>
            {pick && <Section title={`Combination ${rank.get(keyOf(pick))}`}>
              <Facts rows={[...paths.map((p) => [NAME[p][0], `${pick.params[p]!.toFixed(NAME[p][2])} ${NAME[p][1]}`.trim()] as const), ...pick.targets.map((t) => { const m = METRIC[t.target.metric]; return [m.name, <span key="v" className={t.pass ? undefined : "nx-danger"}>{fmt(t.achieved, m.d, m.k) || "Out of reach"}{t.achieved != null ? ` ${m.unit}` : ""}</span>] as const; })]} />
              <div className="nx-su-cmds">
                {(pick.params.frontSpringRate != null || pick.params.rearSpringRate != null) && <Command onClick={() => take(pick)}>New setup with these springs</Command>}
                <Command onClick={() => { const was = Object.fromEntries(Object.keys(pick.params).map((k) => [`inputs.${k}`, hub.base[k as SweepPath]])); hub.edit("rideroll_configs", hub.config!.id, other); hub.note.show({ text: "The car model has these numbers now.", action: { label: "Undo", run: () => hub.edit("rideroll_configs", hub.config!.id, was) } }); }}>Put them in the car model</Command>
              </div>
              {newest && <p className="nx-q nx-s12">A new setup is copied from {nameOf(newest)}.</p>}
            </Section>}
            <Section title="What may change">
              {sweeps.map((s) => <div key={s.path} className="nx-su-sweep"><Checkbox checked={s.enabled} onChange={(enabled) => setSweep(s.path, { enabled })}>{NAME[s.path][0]}</Checkbox>
                {s.enabled && <><div>{(["min", "max", "step"] as const).map((k) => <label key={k}><span className="nx-q nx-s12">{k === "min" ? "From" : k === "max" ? "To" : "Every"}</span><NumberField small label={`${NAME[s.path][0]}, ${k === "min" ? "from" : k === "max" ? "to" : "every"}`} value={s[k]} min={k === "step" ? 0.001 : 0} max={5000} step={s.step} onCommit={(v) => v != null && setSweep(s.path, { [k]: v })} /></label>)}</div><p className="nx-q nx-s12">{s.max < s.min ? "The end is before the start" : `${count(expandValues(s).length)} values${NAME[s.path][1] ? ` in ${NAME[s.path][1]}` : ""}`}</p></>}</div>)}
            </Section>
            <Section title="What you want" command={<Popup<Metric> small label="Add a target" value={null} placeholder="Add" options={(Object.keys(METRIC) as Metric[]).map((m) => ({ id: m, label: METRIC[m].name }))} onChange={(metric) => setTargets([...targets, { id: crypto.randomUUID(), metric, kind: METRIC[metric].start, scope: { over: metric === "pitchGradient" ? "config" : "arbRange" }, weight: 1 }])} />}>
              {targets.map((t) => <TargetForm key={t.id} t={t} set={(p) => setTarget(t.id, p)} drop={() => setTargets(targets.filter((x) => x.id !== t.id))} />)}
              {!targets.length && <p className="nx-q">Nothing yet.</p>}
              {JSON.stringify([sweeps, targets]) !== JSON.stringify([SWEEPS, START]) && <Command onClick={() => { setSweeps(SWEEPS); setTargets(START); }}>Start over</Command>}
            </Section>
          </Inspector>
        }
      />
    </>
  );
}

function TargetForm({ t, set, drop }: { t: Target; set: (p: Partial<Target>) => void; drop: () => void }) {
  const m = METRIC[t.metric], k = t.kind;
  const num = (label: string, v: number, put: (v: number) => void) => <NumLine label={label} unit={m.unit} digits={m.d} value={v * m.k} min={-1e6} onCommit={(x) => x != null && put(x / m.k)} />;
  const change = (id: Kind) => {
    const a = "min" in k ? k.min : k.kind === "value" ? k.value - k.tol : k.value, b = "min" in k ? k.max : k.kind === "value" ? k.value + k.tol : k.value;
    set({ kind: id === "range" || id === "cover" ? { kind: id, min: a, max: b } : id === "value" ? { kind: id, value: (a + b) / 2, tol: Math.max((b - a) / 2, 0.01) } : { kind: id, value: id === "atLeast" ? a : b } });
  };
  const bandable = t.metric !== "pitchGradient" && t.metric !== "rollGradient";
  return (
    <div className="nx-su-said">
      <p className="nx-su-when"><b className="nx-b6">{m.name}</b><RowButton onClick={drop}>Remove</RowButton></p>
      <div className="nx-bn-form">
        <div className="nx-bn-line"><span className="nx-q">Should be</span><div><Popup<Kind> small width="100%" label={`${m.name} should be`} value={k.kind} options={(Object.keys(KIND) as Kind[]).filter((x) => x !== "cover" || t.scope.over !== "config").map((x) => ({ id: x, label: KIND[x] }))} onChange={change} /></div></div>
        {"min" in k ? <>{num("From", k.min, (min) => set({ kind: { ...k, min } }))}{num("To", k.max, (max) => set({ kind: { ...k, max } }))}</> : <>{num("Value", k.value, (value) => set({ kind: { ...k, value } }))}{k.kind === "value" && num("Within", k.tol, (tol) => set({ kind: { ...k, tol } }))}</>}
      </div>
      {bandable && <Checkbox checked={t.scope.over === "arbBand"} onChange={(on) => set({ scope: on ? { over: "arbBand", rollGradient: [0.6, 0.66] } : { over: "arbRange" } })}>Only where roll is right</Checkbox>}
      {t.scope.over === "arbBand" && <div className="nx-bn-form"><NumLine label="Roll from" unit="°/g" digits={3} value={t.scope.rollGradient[0]} onCommit={(v) => v != null && t.scope.over === "arbBand" && set({ scope: { over: "arbBand", rollGradient: [v, t.scope.rollGradient[1]] } })} /><NumLine label="Roll to" unit="°/g" digits={3} value={t.scope.rollGradient[1]} onCommit={(v) => v != null && t.scope.over === "arbBand" && set({ scope: { over: "arbBand", rollGradient: [t.scope.rollGradient[0], v] } })} /></div>}
    </div>
  );
}

/** Where the good ones are: the first two things that change, against each other. */
function MapOf({ configs, paths, value, onPick }: { configs: ConfigResult[]; paths: SweepPath[]; value: string | null; onPick: (c: ConfigResult) => void }) {
  const [box, { w, h }] = useSize<HTMLDivElement>();
  const [a, b] = paths as [SweepPath, SweepPath | undefined];
  // Best first, so of those that share a place the best one stays.
  const cells = useMemo(() => { const m = new Map<string, ConfigResult>(); for (const c of configs) { const k = `${c.params[a]}|${b ? c.params[b] : ""}`; if (!m.has(k)) m.set(k, c); } return [...m.values()]; }, [configs, a, b]);
  const xs = [...new Set(cells.map((c) => c.params[a]!))].sort((p, q) => p - q), ys = b ? [...new Set(cells.map((c) => c.params[b]!))].sort((p, q) => p - q) : [0];
  const L = 84, R = 190, T = 18, B = 46, cw = Math.max(1, (w - L - R) / xs.length), ch = Math.max(1, (h - T - B) / ys.length);
  const X = (v: number) => L + xs.indexOf(v) * cw, Y = (v: number) => T + (ys.length - 1 - ys.indexOf(v)) * ch;
  const best = Math.max(1, ...cells.filter((c) => c.feasible).map((c) => c.score));
  const every = (n: number, room: number) => Math.max(1, Math.ceil(n / Math.max(1, room)));
  const sel = configs.find((c) => keyOf(c) === value);
  return (
    <section ref={box} className="nx-stage nx-onstage" aria-label="Which combinations work">
      {w > 0 && <svg width={w} height={h} className="nx-bn-fillpic" role="img" aria-label={`${cells.filter((c) => c.feasible).length} places meet every target`}>
        {cells.map((c) => <rect key={keyOf(c)} x={X(c.params[a]!) + 0.5} y={Y(b ? c.params[b]! : 0) + 0.5} width={Math.max(1, cw - 1)} height={Math.max(1, ch - 1)} rx={Math.min(2, cw / 6)} fill={c.feasible ? "var(--nx-tr-speed)" : "var(--nx-well3)"} fillOpacity={c.feasible ? 0.45 + 0.55 * Math.max(0, c.score / best) : 1} style={{ cursor: "pointer" }} data-tip={`${paths.map((p) => `${NAME[p][0]} ${c.params[p]}`).join(", ")}${c.feasible ? "" : ". Misses a target"}`} onClick={() => onPick(c)} />)}
        {sel && <rect x={X(sel.params[a]!)} y={Y(b ? sel.params[b]! : 0)} width={cw} height={ch} rx={3} fill="none" stroke="var(--nx-ink)" strokeWidth={2} pointerEvents="none" />}
        {xs.map((v, i) => i % every(xs.length, (w - L - R) / 48) === 0 && <text key={v} x={X(v) + cw / 2} y={h - B + 16} textAnchor="middle" className="nx-bn-ax">{+v.toFixed(3)}</text>)}
        {b && ys.map((v, i) => i % every(ys.length, (h - T - B) / 20) === 0 && <text key={v} x={L - 8} y={Y(v) + ch / 2 + 4} textAnchor="end" className="nx-bn-ax">{+v.toFixed(3)}</text>)}
        <text x={L + (xs.length * cw) / 2} y={h - 10} textAnchor="middle" className="nx-bn-ax">{NAME[a][0]}{NAME[a][1] ? `, ${NAME[a][1]}` : ""}</text>
        {b && <text transform={`translate(20 ${T + (ys.length * ch) / 2}) rotate(-90)`} textAnchor="middle" className="nx-bn-ax">{NAME[b][0]}{NAME[b][1] ? `, ${NAME[b][1]}` : ""}</text>}
      </svg>}
      <div className="nx-su-mapkey"><p><i style={{ background: "var(--nx-tr-speed)" }} />Meets every target</p><p className="nx-q nx-s12">Stronger has more to spare.</p><p><i style={{ background: "var(--nx-well3)" }} />Misses one or more</p>{paths.length > 2 && <p className="nx-q nx-s12">Each square is the best of everything else that changes.</p>}</div>
    </section>
  );
}
