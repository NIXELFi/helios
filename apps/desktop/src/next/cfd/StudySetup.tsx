/* Setting up a study: what to vary, what to look for, how many times. */
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { IconSearch } from "@tabler/icons-react";
import { useCfd } from "../../modules/cfd/state/CfdContext";
import { useParameterSchema } from "../../modules/cfd/lib/useParameterSchema";
import { followerOf, leaderOf } from "../../modules/cfd/lib/lockedPairs";
import { CYCLE_METRICS } from "../../modules/cfd/lib/metricMeta";
import { PRESETS, findPreset } from "../../modules/cfd/lib/presets";
import { parseRpmList } from "../../modules/cfd/lib/rpmList";
import { EVENT_RANK_METRICS } from "../../modules/cfd/lib/performance";
import type { ObjectiveAggregator, OptimizationStudy, ParameterBoundsUI, ParameterMeta } from "../../modules/cfd/state/types";
import { Button, Checkbox, Command, Empty, ErrorBlock, Facts, Inspector, LoadingRows, NumberField, Popup, RadioList, Section, TextField, plural, readStored, useStored, writeStored } from "../kit";
import { useHub } from "./hub";
import { paramWords, shown, tidy, type Raw } from "./model/fields";
import { DEFAULT_STUDY, presetWord, studyParams, studyProblems, type StudyPrefs } from "./model/setup";
import { useFrame } from "./frame";
import { EVENT_WORDS } from "./model/study";

const METRICS = ["brake_torque_nm", "wheel_torque_nm", "indicated_torque_nm", "brake_power_k_w", "wheel_power_k_w", "indicated_power_k_w", "ve_atm", "imep_bar", "bmep_bar", "fmep_bar", "egt_mean", "intake_mass_per_cycle_g", "f_residual", "nonconservation"];
const AGGS: { id: ObjectiveAggregator["kind"]; label: string }[] = [{ id: "mean", label: "Mean over the speeds" }, { id: "max", label: "Highest" }, { id: "min", label: "Lowest" }, { id: "auc", label: "Area under the curve" }, { id: "sum", label: "Sum" }, { id: "at-rpm", label: "At one speed" }];
/** Offered first. Everything else is one search away. */
const COMMON = new Set(["runner_length", "plenum_volume", "primary_length", "secondary_length", "collector_length", "runner_diameter_in", "primary_diameter_in"]);
const KEY = "helios.next.cfd.study";

/** Designs the solver listed no inputs for: the page says why once, and nothing offers a study of them. */
let bare: ReadonlySet<string> = new Set();
const bareSubs = new Set<() => void>();
const putBare = (path: string, none: boolean) => {
  if (bare.has(path) === none) return;
  const next = new Set(bare);
  if (none) next.add(path);
  else next.delete(path);
  bare = next;
  for (const f of bareSubs) f();
};
export const useNothingToVary = (path: string | null): boolean => useSyncExternalStore((f) => { bareSubs.add(f); return () => void bareSubs.delete(f); }, () => !!path && bare.has(path));

export function StudySetup({ onStarted, onCancel, stage }: { onStarted: (id: string) => void; onCancel?: () => void; stage: ReactNode }) {
  const hub = useHub();
  const frame = useFrame();
  const cfd = useCfd();
  const path = hub.openPath;
  const { schema, loading, error } = useParameterSchema(path);
  const [all, setAll] = useStored<Record<string, Partial<StudyPrefs>>>(KEY, {});
  const s: StudyPrefs = { ...DEFAULT_STUDY, ...(path ? all[path] : undefined) };
  const set = (p: Partial<StudyPrefs>) => path && setAll({ ...readStored<Record<string, Partial<StudyPrefs>>>(KEY, {}), [path]: { ...s, ...p } });
  const [q, setQ] = useState("");
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  const byPath = useMemo(() => new Map(s.bounds.map((b) => [b.path, b])), [s.bounds]);
  const put = (m: ParameterMeta, patch: Partial<ParameterBoundsUI>) => {
    const was = byPath.get(m.path) ?? { path: m.path, enabled: false, perElement: null, ...around(m), step: null };
    const next = { ...was, ...patch };
    let list = [...s.bounds.filter((b) => b.path !== m.path), next];
    // A pair held together has one value: the one that follows cannot be varied too.
    const f = followerOf(m.path);
    if (f && next.lockToFollower) list = list.map((b) => (b.path === f ? { ...b, enabled: false, perElement: next.perElement } : b));
    set({ bounds: list });
  };
  const shownList = useMemo(() => {
    const list = schema ?? [];
    const w = q.trim().toLowerCase();
    if (w) return list.filter((m) => `${paramWords(m.path).label} ${m.path} ${m.group}`.toLowerCase().includes(w));
    return list.filter((m) => more || COMMON.has(m.path) || byPath.get(m.path)?.enabled);
  }, [schema, q, more, byPath]);
  const groups = useMemo(() => { const g = new Map<string, ParameterMeta[]>(); for (const m of shownList) g.set(m.group, [...(g.get(m.group) ?? []), m]); return [...g]; }, [shownList]);

  const bad = studyProblems(s, (p) => paramWords(p).label);
  const why = !hub.open ? "Reading the design" : schema && schema.length === 0 ? "Nothing in this design can be varied" : bad[0]?.text ?? (Object.values(hub.open.errors)[0] ?? null) ?? (hub.running.some((x) => x.kind === "optimization") ? "A study is running. One at a time." : null);
  const r = parseRpmList(s.speeds);
  const on = s.bounds.filter((b) => b.enabled).length;
  const start = async () => {
    const o = hub.open;
    if (!o || why || busy) return;
    setBusy(true);
    setFailed(null);
    try {
      let target = o.path;
      let raw: Raw = o.saved;
      if (o.dirty) {
        raw = o.draft;
        if (o.example) { const to = await hub.saveCopy(); if (!to) return; target = to; }
        else if (!(await hub.save())) return;
      }
      onStarted(await cfd.startOptimization(target, studyParams(s, findPreset(s.preset).overrides), { config: structuredClone(raw) }));
    } catch (e) {
      setFailed(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const none = !!schema && schema.length === 0;
  useEffect(() => { if (path && schema) putBare(path, schema.length === 0); }, [path, schema]);
  const body = none ? (
    <Empty note="The solver was asked what it can change in this file and listed no inputs. A design with runners, pipes or a plenum lists them here." action={<Button onClick={() => hub.openPath && hub.go({ at: "design", path: hub.openPath, view: "inputs" })}>Open inputs</Button>}>Nothing in this design can be varied.</Empty>
  ) : (
    <div className="nx-cf-newstudy nx-scroll">
      <div className="nx-cf-nscol">
        <Section title="Vary" count={on || undefined} command={<TextField soft small icon={IconSearch} value={q} placeholder="Find an input" onChange={setQ} />}>
          {loading && <LoadingRows rows={6} label="Reading what can be varied" />}
          {error && <ErrorBlock detail={error}>What can be varied could not be read from the file.</ErrorBlock>}
          {groups.map(([g, list]) => (
            <div key={g} className="nx-cf-nsg">
              <div className="nx-q nx-s12">{g}</div>
              {list.map((m) => {
                const w = paramWords(m.path);
                const b = byPath.get(m.path);
                const lead = leaderOf(m.path);
                const lock = lead ? byPath.get(lead) : null;
                const follows = lock?.enabled && lock.lockToFollower ? paramWords(lead!).label : null;
                const a = around(m);
                const isBool = m.unit === "bool";
                return (
                  <div key={m.path} className="nx-cf-nsrow">
                    <Checkbox checked={!follows && !!b?.enabled} why={follows ? `Held to ${follows.toLowerCase()}` : null} onChange={(v) => put(m, { enabled: v })}>
                      <span className="nx-cf-nsname"><span className="nx-cut">{w.label}</span><span className="nx-q nx-num nx-cut">{isBool ? (m.default ? "on" : "off") : `${shown(m.default, w.factor)} ${w.unit}`}</span></span>
                    </Checkbox>
                    {b?.enabled && !follows && (
                      <div className="nx-cf-nsedit">
                        <label>From<NumberField small label={`${w.label}, from`} value={tidy(b.min * w.factor)} onCommit={(v) => v !== null && put(m, { min: tidy(v / w.factor) })} /></label>
                        <label>to<NumberField small label={`${w.label}, to`} value={tidy(b.max * w.factor)} onCommit={(v) => v !== null && put(m, { max: tidy(v / w.factor) })} /></label>
                        <label>by<NumberField small allowEmpty placeholder="any" label={`${w.label}, step`} value={b.step === null ? null : tidy(b.step * w.factor)} onCommit={(v) => put(m, { step: v === null ? null : tidy(v / w.factor) })} /></label>
                        {m.kind === "array" && m.arrayLen > 1 && <Popup small label="Which pipes" value={b.perElement === null ? "all" : String(b.perElement)} options={[{ id: "all", label: "All pipes" }, ...Array.from({ length: m.arrayLen }, (_, i) => ({ id: String(i), label: `Pipe ${i + 1}` }))]} onChange={(v) => put(m, { perElement: v === "all" ? null : Number(v) })} />}
                        {followerOf(m.path) && <Checkbox checked={!!b.lockToFollower} onChange={(v) => put(m, { lockToFollower: v })}>Both ends the same</Checkbox>}
                        {(b.min !== a.min || b.max !== a.max) && <Command onClick={() => put(m, { ...a, step: null })}>Usual range</Command>}
                        {bad.find((x) => x.at === m.path) && <span className="nx-danger nx-s12" role="alert">{bad.find((x) => x.at === m.path)!.text}</span>}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
          {schema && schema.length > 0 && !q && <Command className="nx-cf-add" onClick={() => setMore(!more)}>{more ? "Fewer" : `All ${schema.length} inputs`}</Command>}
          {schema && schema.length > 0 && q && !shownList.length && <p className="nx-q">No input is called that.</p>}
        </Section>
      </div>
      <div className="nx-cf-nscol">
        <Section title="Look for">
          <div className="nx-cf-setrow"><span>Quantity</span><Popup small label="Quantity" value={s.metric} options={METRICS.map((id) => { const m = CYCLE_METRICS.find((x) => x.wireName === id); return { id, label: m ? `${m.label.charAt(0).toUpperCase() + m.label.slice(1).replace("VE_atm", "VE")}${m.unit && m.unit !== "-" ? `, ${m.unit}` : ""}` : id }; })} onChange={(metric) => set({ metric })} /></div>
          <div className="nx-cf-setrow"><span>Counted as</span><Popup small label="Counted as" value={s.agg} options={AGGS} onChange={(agg) => set({ agg })} /></div>
          {s.agg === "at-rpm" && <div className="nx-cf-setrow"><span>Speed, rpm</span><NumberField small width={90} label="Speed" value={s.atRpm} min={500} max={20000} step={500} onCommit={(v) => v !== null && set({ atRpm: Math.round(v) })} /></div>}
          <div className="nx-cf-setrow"><span>Speeds, rpm</span><TextField small className="nx-cf-w180" value={s.speeds} placeholder="6000:12000:1000" label="Speeds" onChange={(speeds) => set({ speeds })} /></div>
          <p className="nx-q nx-s12">{r.ok ? `${plural(r.rpms.length, "speed")}: ${r.rpms.slice(0, 6).map((n) => n.toLocaleString("en-US")).join(", ")}${r.rpms.length > 6 ? " and on" : ""}` : r.error}</p>
          <RadioList label="Better is" value={s.direction} options={[{ id: "maximize", label: "More is better" }, { id: "minimize", label: "Less is better" }]} onChange={(direction) => set({ direction })} />
          <div className="nx-cf-setrow"><span>Rank by</span><Popup small label="Rank by" value={s.rankBy} options={[{ id: "objective", label: "This score" }, "-", ...EVENT_RANK_METRICS.map((m) => ({ id: m.key as string, label: EVENT_WORDS[m.key] }))]} onChange={(rankBy) => set({ rankBy })} /></div>
          <p className="nx-q nx-s12">The solver looks for the score. Ranking by an event scores each curve in the car afterwards, and can be changed later.</p>
        </Section>
        <Section title="Trials">
          <div className="nx-cf-three">
            <label>How many<NumberField small label="Trials" value={s.trials} min={2} max={500} step={8} onCommit={(v) => v !== null && set({ trials: Math.round(v) })} /></label>
            <label>Chosen by<Popup small label="Chosen by" value={s.sampler} options={[{ id: "lhs", label: "Latin hypercube" }, { id: "random", label: "Chance" }]} onChange={(sampler) => set({ sampler })} /></label>
            <label>Seed<TextField small value={s.seed} placeholder="any" label="Seed" onChange={(seed) => set({ seed })} /></label>
          </div>
          <div className="nx-cf-three">
            <label>Cycles, at most<NumberField small label="Cycles at most" value={s.cycles} min={1} max={50} step={1} onCommit={(v) => v !== null && set({ cycles: v })} /></label>
            <label>At least<NumberField small label="Cycles at least" value={s.minCycles} min={0} max={50} step={1} onCommit={(v) => v !== null && set({ minCycles: v })} /></label>
            <label>Settled within<NumberField small label="Settled within" value={s.tol} min={0} max={1} onCommit={(v) => v !== null && set({ tol: v })} /></label>
          </div>
          <div className="nx-cf-setrow"><span>Pipes join as</span><Popup small label="Pipes join as" value={s.junction} options={[{ id: "characteristic", label: "Characteristic" }, { id: "stagnation", label: "Stagnation" }]} onChange={(junction) => set({ junction })} /></div>
          <div className="nx-cf-setrow"><span>Physics</span><Popup small label="Physics" value={s.preset} options={PRESETS.map((x) => ({ id: x.id, label: presetWord(x.id) }))} onChange={(preset) => set({ preset })} /></div>
        </Section>
      </div>
    </div>
  );
  const picked = s.bounds.filter((b) => b.enabled);
  const side = (
    <Inspector>
      <h2 className="nx-h-obj">New study</h2>
      <p className="nx-q">{hub.open ? `Of ${hub.open.name}${hub.open.dirty ? ", after its changes are saved" : ""}.` : ""}</p>
      <div className="nx-actions nx-cf-acts">
        <Button kind="filled" why={why} busy={busy} onClick={() => void start()}>{hub.open?.dirty ? "Save and start" : "Start study"}</Button>
        {onCancel && <Button onClick={onCancel}>Cancel</Button>}
      </div>
      <p className="nx-q nx-s12 nx-cf-pt">{failed ? <span className="nx-danger nx-seltext" role="alert">It did not start. {failed}</span> : (why ?? `${plural(s.trials, "trial")} at ${r.ok ? plural(r.rpms.length, "speed") : "no speeds"} each. It goes on while you are elsewhere.`)}</p>
      {picked.length > 0 && (
        <Section title="Varies" count={picked.length}>
          {picked.map((b) => { const w = paramWords(b.path); return <div key={b.path} className="nx-cf-chg nx-num"><span className="nx-q nx-cut">{w.label}{b.perElement !== null ? ` ${b.perElement + 1}` : ""}</span><span className="nx-cf-chv">{shown(b.min, w.factor)} to {shown(b.max, w.factor)} {w.unit}{b.step ? <span className="nx-q"> by {shown(b.step, w.factor)}</span> : null}</span></div>; })}
        </Section>
      )}
      {!none && <Facts rows={[
        ["Looks for", `${AGGS.find((x) => x.id === s.agg)?.label ?? ""}, ${(CYCLE_METRICS.find((x) => x.wireName === s.metric)?.label ?? s.metric).replace("VE_atm", "VE")}`],
        ["Speeds", r.ok ? `${r.rpms.length}, ${rangeOf(r.rpms)} rpm` : null],
        ["Trials", String(s.trials)],
        ["Runs in all", r.ok ? (s.trials * r.rpms.length).toLocaleString("en-US") : null],
        ["Chosen by", s.sampler === "lhs" ? "Latin hypercube" : "Chance"],
        ["Cycles", `${s.minCycles} to ${s.cycles}`],
      ]} />}
      {bad.length > 1 && <Section title="Fix first" count={bad.length}>{bad.map((b) => <p key={b.text} className="nx-cf-pt">{b.text}</p>)}</Section>}
    </Inspector>
  );
  return none ? frame.layout({ stage, body, tall: true }) : frame.layout({ stage, body, side, keep: true });
}
const rangeOf = (xs: readonly number[]): string => { const a = Math.min(...xs), b = Math.max(...xs); return a === b ? a.toLocaleString("en-US") : `${a.toLocaleString("en-US")} to ${b.toLocaleString("en-US")}`; };
/** Fills the form from a study that was run. */
export function studyPrefsOf(st: OptimizationStudy): StudyPrefs {
  const p = st.params;
  return {
    ...DEFAULT_STUDY, metric: p.objective.metric, agg: p.objective.aggregator.kind, atRpm: p.objective.aggregator.kind === "at-rpm" ? p.objective.aggregator.rpmInt : 8000, direction: p.objective.direction,
    speeds: p.objective.rpmList.join(", "), rankBy: p.rankBy ?? "objective", trials: p.nTrials, sampler: p.sampler, seed: p.seed === null ? "" : String(p.seed), cycles: p.nCyclesMax, minCycles: p.convergenceMinCycles, tol: p.convergenceTolImep, junction: p.junctionKind,
    bounds: p.tunables.map((t) => { const m = /^(.*?)(?:\[(\d+)\])?$/.exec(t.path)!; return { path: m[1]!, enabled: true, perElement: m[2] ? Number(m[2]) : null, min: t.min, max: t.max, step: t.step, lockToFollower: p.lockedPairs.some((l) => l.leader === t.path) }; }),
  };
}
export function prefill(st: OptimizationStudy): void {
  writeStored(KEY, { ...readStored<Record<string, Partial<StudyPrefs>>>(KEY, {}), [st.configPath]: studyPrefsOf(st) });
}
/** The solver's own range, or one around today's value when today is outside it. */
function around(m: ParameterMeta): { min: number; max: number } {
  if (m.default >= m.suggestedMin && m.default <= m.suggestedMax) return { min: m.suggestedMin, max: m.suggestedMax };
  return { min: Math.min(m.suggestedMin, m.default), max: Math.max(m.suggestedMax, m.default) };
}
