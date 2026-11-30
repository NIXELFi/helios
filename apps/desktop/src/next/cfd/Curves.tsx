/* What a run did: torque, power, VE and the rest against speed, over the run it is measured against. */
import { useEffect, useMemo, useRef, useState } from "react";
import { IconAdjustmentsHorizontal, IconDots } from "@tabler/icons-react";
import { useCfd } from "../../modules/cfd/state/CfdContext";
import { compareDyno } from "../../modules/cfd/lib/analytics/dynoCompare";
import { dynoPowerKw, dynoTorqueNm } from "../../modules/cfd/lib/import/importDyno";
import { buildSweepCsv } from "../../modules/cfd/lib/export/buildCsv";
import type { SingleRpmStudy, SweepStudy } from "../../modules/cfd/state/types";
import { useModuleKeys } from "../shell";
import { Button, Command, DataList, Empty, ErrorBlock, Facts, Inspector, Mark, NO_SELECTION, Pie, Section, ToolButton, dateText, openMenu, plural, useStored, type Column, type MenuItem } from "../kit";
import { attachDyno, copied, exportMenu } from "./exports";
import { useHub } from "./hub";
import { changeWords, changes, type Raw } from "./model/fields";
import type { SegId } from "./model/gaspath";
import { BAND, BASIS, METRICS, against, covers, errorWords, isLive, metric, nextRunNo, pointsOf, progress, rpmText, runNumbers, series, spanText, statusWord, summary, type Basis, type MetricId, type Pt, type Run } from "./model/runs";
import { presetOf, runLine } from "./model/setup";
import { Delta, Panes, num, type Extra, type Trace } from "./parts/Panes";
import { PathStage } from "./parts/Path";
import { RunStrip } from "./parts/RunStrip";
import { InputList, RanInputs } from "./Inputs";
import { SingleView } from "./Single";
import { carFor, useScore } from "./score";
import { openReport } from "./Report";
import { useFrame } from "./frame";

const OVER = ["tr-damper", "tr-aps", "tr-tps", "tr-brake", "tr-lat"] as const;
const MAX_OVER = OVER.length;

/** The runs of the open design, which one is on screen and what it is measured against. */
export function useRuns() {
  const hub = useHub();
  const cfd = useCfd();
  const frame = useFrame();
  const path = hub.openPath;
  const place = hub.place.at === "design" ? hub.place : null;
  const runs = useMemo(() => hub.designs.find((d) => d.path === path)?.runs ?? [], [hub.designs, path]);
  const numbers = useMemo(() => runNumbers(runs), [runs]);
  const [refs, setRefs] = useStored<Record<string, string>>("helios.next.cfd.against", {});
  const run = runs.find((r) => r.id === place?.run) ?? runs[runs.length - 1] ?? null;
  const ref = against(runs, run, run ? refs[run.id] : null);
  const pick = (id: string) => place && hub.go({ ...place, run: id }, { replace: true });
  const setRef = (id: string | null) => run && setRefs({ ...Object.fromEntries(Object.entries(refs).slice(-60)), [run.id]: id ?? "none" });
  const name = (r: Run | null) => (r ? (r.name ?? `Run ${numbers.get(r.id) ?? nextRunNo(runs)}`) : "");
  const menu = (r: Run): MenuItem[] => [
    { label: "Measure against this", keys: "r", why: r.kind !== "sweep" ? "One speed has no curve" : r.id === run?.id ? "It is the one on screen" : null, checked: r.id === ref?.id, run: () => setRef(r.id) },
    r.kind === "sweep" && run?.kind === "sweep" && r.id !== run.id && (() => {
      const now = overIds(run);
      const on = now.includes(r.id);
      return { label: "Draw it too", checked: on, why: !on && now.length >= MAX_OVER ? `${MAX_OVER} at most` : null, run: () => cfd.setSweepCompareMulti(run.id, on ? now.filter((x) => x !== r.id) : [...now, r.id]) } satisfies MenuItem;
    })(),
    "-",
    { label: "Rename...", run: () => { frame.setInspector(true); setTimeout(() => window.dispatchEvent(new CustomEvent("helios-cfd-rename", { detail: r.id })), 60); } },
    { label: "Use these inputs", why: r.config ? (hub.open ? null : "Reading the design") : "This run did not keep its inputs", run: () => r.config && hub.edit(structuredClone(r.config), `Took the inputs of ${name(r)}`) },
    { label: "Export", items: exportMenu(r, cfd, hub.note.show) },
    { label: "Report...", run: () => openReport([r.id]) },
    "-",
    isLive(r) ? { label: "Stop", keys: "Mod+.", run: () => void hub.stop(r.id) } : { label: "Delete", run: () => hub.remove(r) },
  ];
  return { runs, numbers, run, ref, pick, setRef, name, menu };
}
/** `Run 5` in the middle of a sentence. A name someone gave stays as they wrote it. */
export const refWord = (n: string): string => (/^Run \d+$/.test(n) ? n.toLowerCase() : n);
export const overIds = (s: SweepStudy): string[] => [...new Set(s.compareWithStudyIds ?? (s.compareWithStudyId ? [s.compareWithStudyId] : []))].filter((i) => i !== s.id);

export function Curves() {
  const hub = useHub();
  const cfd = useCfd();
  const R = useRuns();
  const frame = useFrame();
  const { run, ref } = R;
  const open = hub.open;
  const [hot, setHot] = useState<SegId | null>(null);
  const [cursor, setCursor] = useState<number | null>(null);
  const [basis, setBasis] = useStored<Basis>("helios.next.cfd.basis", "brake");
  const [shown, setShown] = useStored<MetricId[]>("helios.next.cfd.panes", ["tq", "kw", "ve"]);
  useEffect(() => setCursor(null), [run?.id]);

  const sweep = run?.kind === "sweep" ? run : null;
  const pts = useMemo(() => (sweep ? pointsOf(sweep) : []), [sweep]);
  const refPts = useMemo(() => (ref ? pointsOf(ref) : []), [ref]);
  const dyno = sweep?.dynoRef ?? null;
  // A chassis dyno measures at the wheels, so that is what it is drawn against.
  const use: Basis = dyno ? "wheel" : basis;
  const overs = useMemo(() => (sweep ? overIds(sweep).map((id) => cfd.state.studies[id]).filter((s): s is SweepStudy => s?.kind === "sweep" && s.points.length > 1).slice(0, MAX_OVER) : []), [sweep, cfd.state.studies]);

  const have = useMemo(() => METRICS.filter((m) => series(pts, m, use).length > 0), [pts, use]);
  const panes = have.filter((m) => shown.includes(m.id));
  const traces = useMemo((): Trace[] => panes.map((m) => {
    const extra: Extra[] = overs.map((s, i) => ({ id: s.id, label: s.name ?? s.id, hue: OVER[i]!, pts: series(pointsOf(s), m, use) }));
    if (dyno && (m.id === "kw" || m.id === "tq")) {
      const d = dyno.points.map((p) => ({ x: p.rpm, y: m.id === "kw" ? dynoPowerKw(p) : dynoTorqueNm(p) })).filter((p): p is Pt => p.y !== null).sort((a, b) => a.x - b.x);
      extra.push({ id: "dyno", label: dyno.label, hue: "best", pts: d, dots: true });
    }
    return { id: m.id, label: m.label, unit: m.unit, digits: m.digits, hue: m.hue, less: m.less, pts: series(pts, m, use), ref: ref ? series(refPts, m, use) : null, extra, weight: m.id === "tq" || m.id === "kw" ? 5 : 3 };
  }), [panes, pts, refPts, ref, overs, dyno, use]);

  const all = traces.flatMap((t) => [t.pts, ...(t.ref ? [t.ref] : [])]).flat();
  const lo = all.length ? Math.min(...all.map((p) => p.x)) : 4000;
  const hi = all.length ? Math.max(...all.map((p) => p.x)) : 14000;
  const steps = useMemo(() => pts.map((p) => p.rpm), [pts]);
  const sum = useMemo(() => summary(pts, use), [pts, use]);

  useModuleKeys({
    "Mod+Enter": () => void hub.run(),
    "Mod+.": () => { const l = hub.running.find((s) => s.configPath === hub.openPath) ?? hub.running[0]; if (l) void hub.stop(l.id); },
    r: () => (run && run.kind === "sweep" ? openMenu(document.querySelector(".nx-cf-vs") ?? document.body, vsItems()) : false),
    "Mod+S": [() => void (open?.example ? hub.saveCopy() : hub.save()), { inFields: true }],
    "Mod+Shift+S": [() => void hub.saveCopy(), { inFields: true }],
    Delete: () => (run && !isLive(run) ? hub.remove(run) : false),
  });
  const vsItems = (): MenuItem[] => [
    { label: "Nothing", checked: !ref, run: () => R.setRef(null) },
    "-",
    ...[...R.runs].reverse().filter((r): r is SweepStudy => r.kind === "sweep" && r.id !== run?.id && r.points.length > 1).map((r): MenuItem => ({ label: `${R.name(r)}, ${dateText(r.startedAt, { time: true })}`, checked: r.id === ref?.id, run: () => R.setRef(r.id) })),
  ];

  // What the stage draws: the edits when there are any, else the run as it ran, else the file.
  const ranDiffers = !!(run?.config && open && !open.dirty && changes(run.config, open.saved).length);
  const raw: Raw | null = open?.dirty ? open.draft : (run?.config ?? open?.draft ?? null);
  const refRaw: Raw | null = open?.dirty ? (run?.config ?? open.saved) : (ref?.config ?? null);
  const title = open?.dirty ? "Edited, not run yet" : run ? `${R.name(run)} as it ran` : open ? "Not run yet" : "";
  const sub = open?.dirty ? `Dashed is ${run?.config ? R.name(run) : "the file"}.` : run && !run.config ? "Inputs not kept, drawn from the file" : refRaw && ref && changes(refRaw, raw ?? {}).length ? `Dashed is ${R.name(ref)}.` : "";
  const lock = ranDiffers ? "An older run is read only. Use its inputs to change them." : null;

  const stage = <PathStage raw={raw} refRaw={refRaw} title={title} sub={sub} hot={hot} onHot={setHot} onEdit={open ? hub.edit : undefined} readOnly={lock} />;
  const strip = (
    <RunStrip
      runs={R.runs}
      numbers={R.numbers}
      value={run?.id ?? null}
      refId={ref?.id ?? null}
      onChange={R.pick}
      menu={R.menu}
      draft={open?.dirty ? { words: changeWords(open.edits), on: false, onPick: () => frame.setInspector(true) } : null}
      command={run && <Command onClick={() => openReport(R.runs.map((r) => r.id))}>Report...</Command>}
    />
  );
  const live = run && isLive(run) ? run : null;

  return frame.layout({
    stage,
    body: !run ? (
      <Empty note={open?.warnings[0] ?? `Run does ${runLine(hub.prefs)}.`}>This design has not been run.</Empty>
    ) : run.kind === "single-rpm" ? (
      <SingleView run={run as SingleRpmStudy} refRun={null} />
    ) : run.status === "error" && !pts.length ? (
      <ErrorBlock detail={run.error} onRetry={() => void hub.run()} retryLabel="Run again">{errorWords(run)}</ErrorBlock>
    ) : !pts.length ? (
      <div className="nx-cf-wait"><p>{live ? (progress(run).now ?? "Waiting for the first speed") : "It stopped before the first speed finished."}</p></div>
    ) : !traces.length ? (
      <Empty>Choose a trace from the menu at the axis.</Empty>
    ) : (
      <Panes
        label="Curves against engine speed"
        traces={traces}
        lo={lo}
        hi={hi}
        xLabel="rpm"
        tag={(x) => `${rpmText(x)}`}
        cursor={cursor}
        onCursor={setCursor}
        steps={steps}
        refLabel={ref ? refWord(R.name(ref)) : undefined}
        marks={sum.band ? [{ from: sum.band.fromRpm, to: sum.band.toRpm, tip: `Within 5 percent of peak power, ${rpmText(sum.band.fromRpm)} to ${rpmText(sum.band.toRpm)}` }] : undefined}
        foot={
          <span className="nx-cf-footcmds">
            rpm
            <ToolButton icon={IconAdjustmentsHorizontal} size={14} menu label="Traces and where they are measured" onClick={(e) => openMenu(e.currentTarget, [
              { head: "Traces" },
              ...have.map((m): MenuItem => ({ label: m.label, checked: shown.includes(m.id), run: () => setShown(shown.includes(m.id) ? shown.filter((x) => x !== m.id) : [...shown, m.id]) })),
              "-",
              { head: "Torque and power" },
              ...(Object.keys(BASIS) as Basis[]).map((b): MenuItem => ({ label: BASIS[b], checked: use === b, why: dyno && b !== "wheel" ? "The dyno measured at the wheels" : null, run: () => setBasis(b) })),
            ])} />
          </span>
        }
      />
    ),
    side: run ? (
      <RunInspector R={R} run={run} sum={sum} basis={use} vs={vsItems} onHot={setHot} overs={overs} lock={lock} cursor={cursor} />
    ) : (
      <Inspector>{open && <InputList onHot={setHot} />}</Inspector>
    ),
    strip,
  });
}

function RunInspector({ R, run, sum, basis, vs, onHot, overs, lock, cursor }: { R: ReturnType<typeof useRuns>; run: Run; sum: ReturnType<typeof summary>; basis: Basis; vs: () => MenuItem[]; onHot: (id: SegId | null) => void; overs: readonly SweepStudy[]; lock: string | null; cursor: number | null }) {
  const hub = useHub();
  const cfd = useCfd();
  const ref = R.ref;
  const open = hub.open;
  const live = isLive(run);
  const p = progress(run);
  const sweep = run.kind === "sweep" ? run : null;
  const pts = useMemo(() => (sweep ? pointsOf(sweep) : []), [sweep]);
  // Half a curve has no peak to measure against a whole one.
  const whole = !!sweep && !!ref && run.status === "done" && covers(sweep, ref);
  const rs = useMemo(() => (ref && whole ? summary(pointsOf(ref), basis) : null), [ref, whole, basis]);
  const car = carFor(run.configPath, cfd.state);
  const done = run.status === "done" && pts.length > 2;
  const score = useScore(done ? run.id : null, done ? { points: pts } : null, car.vehicle, cfd.state.referenceBaseline);
  const refScore = useScore(done && ref ? ref.id : null, done && ref ? { points: pointsOf(ref) } : null, car.vehicle, cfd.state.referenceBaseline);
  const diff = useMemo(() => (run.config && ref?.config ? changes(ref.config, run.config) : null), [run.config, ref]);
  const dyno = sweep?.dynoRef;
  const cmp = useMemo(() => (dyno ? compareDyno(pts.map((q) => ({ rpm: q.rpm, powerKw: q.lastCycle.wheelPowerKW })), dyno.points) : null), [dyno, pts]);
  const at = cursor === null ? null : (pts.reduce<(typeof pts)[number] | null>((a, q) => (a === null || Math.abs(q.rpm - cursor) < Math.abs(a.rpm - cursor) ? q : a), null));
  const refName = ref ? refWord(R.name(ref)) : "";
  const row = (k: string, v: string | null, d: number | null, dg: number, less: boolean | null, keyOf?: string) => (v === null ? null : <div key={keyOf ?? k}><dt>{k}</dt><dd className="nx-num">{v}</dd><dd className="nx-num">{rs || (k === "Autocross" && refScore.value) ? <Delta v={d} d={dg} less={less} /> : null}</dd></div>);
  const sub = live ? `${p.done} of ${p.of} ${p.unit}${p.now ? `. ${p.now}` : ""}` : sweep ? `${dateText(run.startedAt, { time: true })}. ${statusWord(run) ? `${statusWord(run)} after ${plural(pts.length, "point")}` : plural(pts.length, "point")}${run.finishedAt ? ` in ${spanText(run.finishedAt - run.startedAt)}` : ""}.` : `${dateText(run.startedAt, { time: true })}.`;

  return (
    <Inspector>
      <div className="nx-cf-h">
        <h2 className="nx-h-obj nx-cf-grow"><span className="nx-cf-name2"><RunName run={run} fallback={R.name(run)} /></span></h2>
        <ToolButton icon={IconDots} label="More" menu onClick={(e) => openMenu(e.currentTarget, R.menu(run), { align: "end" })} />
      </div>
      <p className="nx-q nx-seltext">{sub}</p>
      {live && (
        <div className="nx-cf-live">
          <Pie value={p.of ? p.done / p.of : null} label={`${p.done} of ${p.of}`} />
          <span className="nx-cut">{run.status === "cancelling" ? "Stopping after this cycle. What is done stays." : "It goes on while you are elsewhere."}</span>
          <Button small busy={run.status === "cancelling"} keys="Mod+." onClick={() => void hub.stop(run.id)}>Stop</Button>
        </div>
      )}
      {run.status === "error" && <div className="nx-cf-banner"><Mark name="blocked" title="Failed" /><span className="nx-seltext">{errorWords(run)}</span></div>}
      {run.status === "cancelled" && pts.length > 0 && <p className="nx-q nx-s12">Only the points that finished are drawn.</p>}
      {sweep && (
        <>
          <div className="nx-cf-vsrow"><span className="nx-q">{BASIS[basis]}</span><Command className="nx-cf-vs" aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, vs(), { align: "end" })}>{ref ? `Against ${refName}` : "Against nothing"}</Command></div>
          <dl className="nx-cf-facts">
            {row("Peak torque", sum.torque ? `${num(sum.torque.y, 1)} Nm` : null, sum.torque && rs?.torque ? sum.torque.y - rs.torque.y : null, 1, false)}
            {row("at", sum.torque ? `${rpmText(sum.torque.x)} rpm` : null, sum.torque && rs?.torque ? sum.torque.x - rs.torque.x : null, 0, null, "tq-at")}
            {row("Peak power", sum.power ? `${num(sum.power.y, 1)} kW` : null, sum.power && rs?.power ? sum.power.y - rs.power.y : null, 1, false)}
            {row("at", sum.power ? `${rpmText(sum.power.x)} rpm` : null, sum.power && rs?.power ? sum.power.x - rs.power.x : null, 0, null, "kw-at")}
            {row("Peak VE", sum.ve ? `${num(sum.ve.y, 1)} %` : null, sum.ve && rs?.ve ? sum.ve.y - rs.ve.y : null, 1, false)}
            {row(`Mean, ${BAND[0] / 1000}k to ${BAND[1] / 1000}k`, sum.mean !== null ? `${num(sum.mean, 1)} Nm` : null, sum.mean !== null && rs?.mean != null ? sum.mean - rs.mean : null, 1, false)}
            {row("Autocross", score.value ? `${num(score.value.autocross.lapTimeS, 2)} s` : score.busy ? "..." : null, score.value && refScore.value && sweep && ref && covers(ref, sweep) ? score.value.autocross.lapTimeS - refScore.value.autocross.lapTimeS : null, 2, true)}
            {sum.knock !== null && <div><dt>Knock</dt><dd className={sum.knock > 1 ? "nx-num nx-danger" : "nx-num"} data-tip={sum.knock > 1 ? "Above 1 the mixture would knock as simulated" : "Highest of the run. Above 1 it would knock."}>{num(sum.knock, 2)}</dd><dd /></div>}
          </dl>
          {score.value && <p className="nx-q nx-s12">{car.known ? `Autocross is this curve in the ${car.key} car.` : "This design has no car number in its file name, so its lap uses the SDM26 car. You can change the car in Lap."}</p>}
        </>
      )}
      {at && (
        <Section title={`At ${rpmText(at.rpm)} rpm`}>
          <Facts rows={[
            ["Cycles", `${at.nCyclesRun}${at.convergedCycle >= 0 ? `, settled at ${at.convergedCycle}` : ", not settled"}`],
            ["IMEP", `${num(at.lastCycle.imepBar, 2)} bar`],
            ["Exhaust gas", `${num(at.lastCycle.egtMean, 0)} K`],
            ["Residual gas", `${num(at.lastCycle.fResidual * 100, 1)} %`],
            at.lastCycle.knockIntegral !== undefined && ["Knock", num(at.lastCycle.knockIntegral, 2)],
            ["Mass error", at.nonconservationMax.toExponential(1) + " kg"],
            ["Took", at.wallTimeS ? spanText(at.wallTimeS * 1000) : null],
          ]} />
        </Section>
      )}
      {sweep && (dyno || pts.length > 1) && (
        <Section title="Dyno" command={<Command onClick={() => void attachDyno(hub, cfd, sweep)}>{dyno ? "Replace..." : "Attach..."}</Command>}>
          {dyno ? (
            <>
              <Facts rows={[
                ["File", dyno.label],
                cmp && ["Model off by", `${num(cmp.rmseKw, 2)} kW, ${cmp.biasKw >= 0 ? "reads high" : "reads low"} ${num(Math.abs(cmp.biasKw), 2)}`],
                cmp && ["Over", `${plural(cmp.n, "point")}, ${rpmText(cmp.rpmMin)} to ${rpmText(cmp.rpmMax)}`],
              ]} />
              {!cmp && <p className="nx-q nx-s12">No speed was both run and measured.</p>}
              <p className="nx-q nx-s12">Both at the wheels.</p>
              <Command onClick={() => { cfd.setSweepDynoRef(sweep.id, undefined); hub.note.show({ text: `Took ${dyno.label} off`, action: { label: "Undo", run: () => cfd.setSweepDynoRef(sweep.id, dyno) } }); }}>Take it off</Command>
            </>
          ) : <p className="nx-q nx-s12">A CSV of speed and wheel power or torque.</p>}
        </Section>
      )}
      {overs.length > 0 && sweep && (
        <Section title="Also drawn" count={overs.length}>
          {overs.map((s, i) => (
            <div key={s.id} className="nx-cf-chg"><span className="nx-cf-nm"><i style={{ background: `var(--nx-${OVER[i]})` }} /><span className="nx-cut">{s.name ?? `${s.configPath === run.configPath ? R.name(s) : s.configPath.split(/[\\/]/).pop()}`}</span></span><Command onClick={() => cfd.setSweepCompareMulti(sweep.id, overIds(sweep).filter((x) => x !== s.id))}>Remove</Command></div>
          ))}
        </Section>
      )}
      {sweep && <OverPicker sweep={sweep} />}
      {diff && diff.length > 0 && (
        <Section title={`Changed since ${refName}`} count={diff.length}>
          {diff.slice(0, 14).map((c) => <div key={c.id} className="nx-cf-chg nx-num"><span className="nx-q nx-cut">{c.label}</span><span className="nx-cf-chv"><span className="nx-q">{c.from} to</span> <b>{c.to} {c.unit}</b></span></div>)}
          {diff.length > 14 && <p className="nx-q nx-s12">and {diff.length - 14} more</p>}
        </Section>
      )}
      {diff && diff.length === 0 && <p className="nx-q nx-s12 nx-cf-pt">The same inputs as {refName}.</p>}
      {pts.length > 0 && sweep && <PointTable sweep={sweep} basis={basis} />}
      {lock && run.config ? (
        <RanInputs raw={run.config} name={R.name(run)} onUse={() => hub.edit(structuredClone(run.config!), `Took the inputs of ${R.name(run)}`)} why={open ? null : "Reading the design"} />
      ) : open ? (
        <InputList onHot={onHot} note={!run.config ? `${R.name(run)} did not keep its inputs. These are the file's now.` : undefined} />
      ) : null}
      <Section title="How it ran">
        <Facts rows={[
          ["Physics", presetOf(run.params.overrides)],
          ["Joins as", run.params.junctionKind === "characteristic" ? "Characteristic" : "Stagnation"],
          ["Cycles", `up to ${run.params.nCyclesMax}, at least ${run.params.convergenceMinCycles}`],
          ["Settled within", `${num(run.params.convergenceTolImep * 100, 2)} % of IMEP`],
          ["Kept", [run.params.captureWaves && "waves", run.params.capturePvLoops && "P V", run.params.capturePipeProfiles && "profiles"].filter(Boolean).join(", ") || "numbers only"],
          sweep?.summary && ["Solver time", spanText(sweep.summary.totalWallTimeS * 1000)],
          ["File", <span key="f" className="nx-cf-path">{run.configPath}</span>],
        ]} />
      </Section>
    </Inspector>
  );
}

/** Any other sweep on this computer can be drawn over this one. */
function OverPicker({ sweep }: { sweep: SweepStudy }) {
  const hub = useHub();
  const cfd = useCfd();
  const now = overIds(sweep);
  const others = hub.studies.filter((s): s is SweepStudy => s.kind === "sweep" && s.id !== sweep.id && s.points.length > 1 && !now.includes(s.id));
  if (!others.length) return null;
  return (
    <Command className="nx-cf-add" aria-haspopup="menu" why={now.length >= MAX_OVER ? `${MAX_OVER} at most` : null} onClick={(e) => openMenu(e.currentTarget, hub.designs.filter((d) => others.some((s) => s.configPath === d.path)).map((d): MenuItem => {
      const n = runNumbers(d.runs);
      return { label: d.name, items: others.filter((s) => s.configPath === d.path).sort((a, b) => b.startedAt - a.startedAt).map((s): MenuItem => ({ label: `${s.name ?? `Run ${n.get(s.id)}`}, ${dateText(s.startedAt, { time: true })}`, run: () => cfd.setSweepCompareMulti(sweep.id, [...now, s.id]) })) };
    }))}>Draw another run too...</Command>
  );
}

function PointTable({ sweep, basis }: { sweep: SweepStudy; basis: Basis }) {
  const hub = useHub();
  const [open, setOpen] = useStored("helios.next.fold.cfdpoints", false);
  const pts = useMemo(() => pointsOf(sweep), [sweep]);
  const [sel, setSel] = useState(NO_SELECTION);
  type P = (typeof pts)[number];
  const cols = useMemo((): Column<P>[] => [
    { id: "rpm", head: "rpm", width: 56, align: "end", cell: (p) => <span className="nx-num nx-b5">{rpmText(p.rpm)}</span> },
    ...(["tq", "kw", "ve"] as const).map((id): Column<P> => { const m = metric(id); return { id, head: m.label, width: "flex", grow: 1, align: "end", cell: (p) => { const v = m.get(p.lastCycle, basis); return v === undefined ? "" : <span className="nx-num">{num(v, m.digits)}</span>; } }; }),
    { id: "ki", head: "Knock", width: 48, align: "end", hideBelow: 300, cell: (p) => (p.lastCycle.knockIntegral === undefined ? "" : <span className={p.lastCycle.knockIntegral > 1 ? "nx-num nx-danger" : "nx-num"}>{num(p.lastCycle.knockIntegral, 2)}</span>) },
  ], [basis]);
  const groups = useMemo(() => [{ id: "p", items: pts }], [pts]);
  return (
    <Section title={<button type="button" className="nx-cf-fold" aria-expanded={open} onClick={() => setOpen(!open)}>Every speed</button>} count={pts.length} command={open && <Command onClick={() => void copied(hub.note.show, buildSweepCsv(sweep), "the table")}>Copy</Command>}>
      {open && (
        <div className="nx-cf-ptable" style={{ height: Math.min(320, 34 + pts.length * 24) }}>
          <DataList label="Every speed" groups={groups} getId={(p) => String(p.rpm)} getLabel={(p) => rpmText(p.rpm)} columns={cols} rowHeight={24} head selection={sel} onSelect={setSel} multi={false} />
        </div>
      )}
    </Section>
  );
}

/** Rename in place. */
function RunName({ run, fallback }: { run: Run; fallback: string }) {
  const cfd = useCfd();
  const [t, setT] = useState<string | null>(null);
  const el = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const on = (e: Event) => (e as CustomEvent<string>).detail === run.id && setT(run.name ?? fallback);
    window.addEventListener("helios-cfd-rename", on);
    return () => window.removeEventListener("helios-cfd-rename", on);
  }, [run, fallback]);
  useEffect(() => { if (t !== null && document.activeElement !== el.current) { el.current?.focus(); el.current?.select(); } }, [t]);
  if (t === null) return <span onDoubleClick={() => setT(run.name ?? fallback)}>{fallback}</span>;
  const done = (save: boolean) => {
    const v = t.trim();
    setT(null);
    if (save && v !== (run.name ?? fallback)) cfd.renameStudy(run.id, v || null);
  };
  return <input ref={el} className="nx-cf-rename" aria-label="Name of this run" value={t} maxLength={80} onChange={(e) => setT(e.target.value)} onBlur={() => done(true)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); done(true); } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(false); } }} />;
}
