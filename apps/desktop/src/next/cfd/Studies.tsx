/* A study varies the inputs and keeps what each one did. One input is a map; more are points and lines. */
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { IconDots } from "@tabler/icons-react";
import { useCfd } from "../../modules/cfd/state/CfdContext";
import { useOptimizationLive, useElapsedSeconds } from "../../modules/cfd/state/useOptimizationLive";
import { refineBounds, sensitivityTornado } from "../../modules/cfd/lib/analytics/optimizationStats";
import { buildSensitivityTsv, buildTrialsTsv } from "../../modules/cfd/lib/export/buildCsv";
import { EVENT_RANK_METRICS, type EventMetricKey, type EventScores } from "../../modules/cfd/lib/performance";
import { refineName, sweepFromTrialName } from "../../modules/cfd/lib/studyName";
import { findPreset } from "../../modules/cfd/lib/presets";
import type { OptimizationStudy, OptimizationTrial } from "../../modules/cfd/state/types";
import { useModuleKeys } from "../shell";
import { Button, Command, DataList, Empty, ErrorBlock, Facts, Inspector, Mark, NO_SELECTION, Pie, Popup, Section, Segmented, Strip, ToolButton, cx, dateText, handSelection, only, openContextMenu, openMenu, plural, tokens, useCanvas, useStored, useThemeTick, type Column, type MenuItem, type Selection } from "../kit";
import { copied, exportMenu } from "./exports";
import { useHub } from "./hub";
import { applyParams, changes, paramWords, shown, type Raw } from "./model/fields";
import { errorWords, isLive, metric, nextRunNo, runsOf, series, spanText, statusWord, studiesOf, summary, type Pt } from "./model/runs";
import { EVENT_WORDS, digitsFor, knockOf, needsPoints, objectiveWords, rankedBy, sig, studyTitle, trialWords, type RankBy } from "./model/study";
import { sweepParams } from "./model/setup";
import { css, heat, inkOn, iso, niceTicks } from "./parts/draw";
import { Delta, MiniCurve, num, range, signed, tone } from "./parts/Panes";
import { PathStage, isDark } from "./parts/Path";
import { scaleOf } from "./Library";
import { carFor, scoreSource, sourceKey } from "./score";
import { StudySetup, prefill } from "./StudySetup";
import { remembered, useWork } from "./work";
import { useFrame } from "./frame";
import { openReport } from "./Report";
import { useRefine } from "./refine";

const TQ = metric("tq");

export function Studies() {
  const hub = useHub();
  const cfd = useCfd();
  const path = hub.openPath;
  const place = hub.place.at === "design" ? hub.place : null;
  const list = useMemo(() => (path ? studiesOf(hub.studies, path) : []), [hub.studies, path]);
  const making = place?.study === "new" || !list.length;
  const study = list.find((s) => s.id === place?.study) ?? (making ? null : (list[0] ?? null));
  const pick = (id: string) => place && hub.go({ ...place, study: id }, { replace: true });
  useModuleKeys({ "Mod+.": () => { if (study && isLive(study)) void hub.stop(study.id); else return false; } });

  const strip = list.length ? (
    <Strip title="Studies" count={list.length} label="Studies" currentKey={study?.id ?? null} command={<Command onClick={() => pick("new")}>New study</Command>}>
      <div role="listbox" aria-label="Studies" aria-orientation="horizontal" className="nx-cf-runs"
        onKeyDown={(e) => { const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0; if (!d) return; const i = list.findIndex((s) => s.id === study?.id); const n = list[Math.max(0, Math.min(list.length - 1, i + d))]; if (n) pick(n.id); e.preventDefault(); e.stopPropagation(); }}>
        {list.map((s) => <StudyTile key={s.id} s={s} on={s.id === study?.id} onPick={() => pick(s.id)} menu={studyMenu(s, hub, cfd)} />)}
      </div>
    </Strip>
  ) : undefined;

  if (!study) {
    return <StudySetup onStarted={pick} onCancel={list.length ? () => pick(list[0]!.id) : undefined} stage={<PathStage raw={hub.open?.draft ?? null} readOnly="Inputs are changed in Curves or Inputs" />} />;
  }
  return <StudyBody key={study.id} study={study} strip={strip} />;
}

function studyMenu(s: OptimizationStudy, hub: ReturnType<typeof useHub>, cfd: ReturnType<typeof useCfd>): MenuItem[] {
  return [
    { label: "Copy of this study...", run: () => { prefill(s); hub.go({ at: "design", path: s.configPath, view: "studies", study: "new" }); } },
    { label: "Export", items: exportMenu(s, cfd, hub.note.show) },
    { label: "Copy trials as a table", run: () => void copied(hub.note.show, buildTrialsTsv(s), "the trials") },
    { label: "Report...", run: () => openReport([s.id]) },
    "-",
    isLive(s) ? { label: "Stop", keys: "Mod+.", run: () => void hub.stop(s.id) } : { label: "Delete", run: () => hub.remove(s) },
  ];
}

const curveOfTrial = (t: OptimizationTrial): Pt[] => series([...(t.sweepPoints ?? [])].sort((a, b) => a.rpm - b.rpm), TQ, "brake");

function StudyTile({ s, on, onPick, menu }: { s: OptimizationStudy; on: boolean; onPick: () => void; menu: MenuItem[] }) {
  const done = s.trials.filter((t) => t.status === "done" && t.objectiveValue !== null);
  const one = s.parameterPaths.length === 1 ? s.parameterPaths[0]! : null;
  const { ref } = useCanvas((g, w, h) => {
    const lut = heat(isDark());
    if (one && done.some((t) => t.sweepPoints?.length)) {
      const rows = done.filter((t) => t.sweepPoints?.length).sort((a, b) => b.parameterValues[one]! - a.parameterValues[one]!);
      const cols = rows[0]!.sweepPoints!.length;
      const all = rows.flatMap((t) => t.sweepPoints!.map((p) => p.lastCycle.brakeTorqueNm));
      const lo = Math.min(...all);
      const hi = Math.max(...all);
      const cv = document.createElement("canvas");
      cv.width = cols;
      cv.height = rows.length;
      const x = cv.getContext("2d")!;
      rows.forEach((t, r) => [...t.sweepPoints!].sort((a, b) => a.rpm - b.rpm).forEach((p, c) => { x.fillStyle = css(lut, (p.lastCycle.brakeTorqueNm - lo) / (hi - lo || 1)); x.fillRect(c, r, 1, 1); }));
      g.imageSmoothingEnabled = true;
      g.drawImage(cv, 0, 0, w, h);
      return;
    }
    const px = s.parameterPaths[0];
    const py = s.parameterPaths[1];
    if (!px) return;
    const t = tokens(g.canvas, ["glyph"]);
    const v = done.map((d) => ({ x: d.parameterValues[px] ?? 0, y: py ? (d.parameterValues[py] ?? 0) : d.objectiveValue!, o: d.objectiveValue! }));
    if (!v.length) return;
    const mm = (k: "x" | "y" | "o") => [Math.min(...v.map((q) => q[k])), Math.max(...v.map((q) => q[k]))] as const;
    const [x0, x1] = mm("x");
    const [y0, y1] = mm("y");
    const [o0, o1] = mm("o");
    for (const q of v) {
      const z = (q.o - o0) / (o1 - o0 || 1);
      g.beginPath();
      g.arc(10 + ((q.x - x0) / (x1 - x0 || 1)) * (w - 20), h - 10 - ((q.y - y0) / (y1 - y0 || 1)) * (h - 20), 3.4, 0, 7);
      g.fillStyle = css(lut, s.objectiveDirection === "maximize" ? z : 1 - z);
      g.fill();
      g.strokeStyle = t.glyph;
      g.lineWidth = 0.8;
      g.stroke();
    }
  }, [s.trials]);
  const live = isLive(s);
  return (
    <div data-key={s.id} data-tile role="option" aria-selected={on} tabIndex={on ? 0 : -1} aria-label={`${studyTitle(s)}, ${live ? "running" : statusWord(s) || dateText(s.startedAt)}`} className={cx("nx-cf-run nx-cf-stile", on && "nx-sel")} onClick={onPick} onContextMenu={(e) => { onPick(); openContextMenu(e, menu); }}>
      <div className="nx-cf-runpic" data-tilepic><canvas ref={ref} className="nx-cf-fill" aria-hidden />{live && <span className="nx-cf-prog" aria-hidden><i style={{ transform: `scaleX(${done.length / Math.max(1, s.params.nTrials)})` }} /></span>}</div>
      <div className="nx-b6 nx-cut">{studyTitle(s)}</div>
      <div className="nx-cf-rl2 nx-s12">{live && <Mark name="ask" title="Running" />}<span className="nx-cut">{live ? `${done.length} of ${plural(s.params.nTrials, "trial")}` : `${plural(s.params.nTrials, "trial")}, ${(statusWord(s) || dateText(s.startedAt, { column: true })).replace(/^S(topped)/, "s$1")}`}</span></div>
    </div>
  );
}

type Look = "map" | "points" | "lines" | "weight" | "best";
const LOOKS: Record<Look, string> = { map: "Map", points: "Points", lines: "Lines", weight: "What matters", best: "Progress" };

function StudyBody({ study, strip }: { study: OptimizationStudy; strip: JSX.Element | undefined }) {
  const hub = useHub();
  const cfd = useCfd();
  const frame = useFrame();
  const refine = useRefine();
  const [by, setBy] = useState<RankBy>(() => { const r = study.params.rankBy; return r && EVENT_RANK_METRICS.some((m) => m.key === r) ? (r as EventMetricKey) : "objective"; });
  const one = study.parameterPaths.length === 1 ? study.parameterPaths[0]! : null;
  const hasCurves = study.trials.some((t) => (t.sweepPoints?.length ?? 0) > 1);
  const looks: Look[] = [...(one && hasCurves ? (["map"] as const) : []), "points", ...(study.parameterPaths.length > 1 ? (["lines", "weight"] as const) : []), "best"];
  const [lookPick, setLook] = useState<Look | null>(null);
  const look = lookPick && looks.includes(lookPick) ? lookPick : looks[0]!;
  const [pParam, setPParam] = useState(study.parameterPaths[0] ?? "");
  const [sel, setSel] = useState<Selection>(NO_SELECTION);
  const car = carFor(study.configPath, cfd.state);
  const base = cfd.state.referenceBaseline;

  const doneKey = study.trials.filter((t) => t.sweepPoints?.length).map((t) => t.trialIdx).join();
  const scores = useWork<Map<number, EventScores>>(doneKey && hasCurves ? `study|${study.id}|${doneKey}|${JSON.stringify(car.vehicle)}|${JSON.stringify(base)}` : null, function* () {
    const m = new Map<number, EventScores>();
    for (const t of study.trials) {
      const pts = t.sweepPoints;
      if (!pts || pts.length < 2) continue;
      yield;
      m.set(t.trialIdx, remembered(`trial|${sourceKey(`${study.id}:${t.trialIdx}`, { points: pts }, car.vehicle, base)}`, () => scoreSource({ points: pts }, car.vehicle, base)));
    }
    return m;
  });
  // A study that is still running keeps the scores it had until the next ones are in.
  const lastScores = useRef<Map<number, EventScores> | null>(null);
  if (scores.value) lastScores.current = scores.value;
  const live = useMemo(() => rankedBy(study, by, scores.value ?? lastScores.current), [study, by, scores.value]);
  const view = useOptimizationLive(live);
  const elapsed = useElapsedSeconds(study);
  const ranked = view.ranked;
  const values = ranked.map((r) => r.trial.objectiveValue as number);
  const dg = by === "objective" ? digitsFor(values) : EVENT_WORDS[by].includes(", s") ? 3 : 1;
  const less = live.objectiveDirection === "minimize";

  const pickedId = only(sel);
  const trial = (pickedId !== null ? live.trials.find((t) => String(t.trialIdx) === pickedId) : null) ?? ranked[0]?.trial ?? null;
  // What a trial is for is in the pane at the right.
  const { setInspector } = frame;
  const pickTrial = useCallback((i: number) => { setSel(handSelection(String(i))); setInspector(true); }, [setInspector]);

  // The design now, and the trial put into it.
  const design = hub.open?.draft ?? study.config ?? null;
  const from: Raw | null = study.config ?? hub.open?.saved ?? null;
  const put = useMemo(() => (trial && from ? applyParams(from, trial.parameterValues, study.params.lockedPairs) : null), [trial, from, study.params.lockedPairs]);
  const takeInputs = () => {
    if (!trial || !hub.open) return;
    const r = applyParams(hub.open.draft, trial.parameterValues, study.params.lockedPairs);
    hub.edit(r.raw, `${hub.open.name} has trial ${trial.trialIdx + 1}: ${trialWords(study, trial)}`);
  };
  const useWhy = !trial ? "No trial yet" : !hub.open ? "Reading the design" : put?.left.length ? `${put.left.map((p) => paramWords(p).label).join(", ")} cannot be written to the file. Sweep it instead.` : !changes(hub.open.draft, applyParams(hub.open.draft, trial.parameterValues, study.params.lockedPairs).raw).length ? "The design has these already" : null;
  const sweepWhy = !trial || !Object.keys(trial.parameterValues).length ? "No trial yet" : hub.running.some((s) => s.kind === "sweep") ? "A sweep is running. One at a time." : null;
  const sweepIt = async () => {
    if (!trial) return;
    try {
      // The preset the trial ran with, then its values and the ones locked to them.
      const own: Record<string, number> = { ...trial.parameterValues };
      for (const p of study.params.lockedPairs) if (own[p.leader] !== undefined) own[p.follower] = own[p.leader]!;
      const overrides = [...(study.params.overrides ?? []).filter((o) => !(o.path in own)), ...Object.entries(own).map(([p, value]) => ({ path: p, value }))];
      const id = await cfd.startSweep(study.configPath, sweepParams({ ...hub.prefs, kind: "sweep" }, overrides), { name: sweepFromTrialName(study.configPath, trial.trialIdx).replace(/—/g, ",").replace("opt #", "trial "), config: put && !put.left.length ? put.raw : undefined, runNo: nextRunNo(runsOf(hub.studies, study.configPath)) });
      hub.go({ at: "design", path: study.configPath, view: "curves", run: id });
    } catch (e) {
      hub.note.show({ text: `The sweep did not start. ${e instanceof Error ? e.message : String(e)}`, tone: "error" });
    }
  };
  const narrow = async (rounds: number) => {
    const best = ranked[0]?.trial;
    if (!best) return;
    try {
      const id = await cfd.startOptimization(study.configPath, { ...study.params, tunables: refineBounds(study.params.tunables, best.parameterValues, 0.3), seed: null, rankBy: by === "objective" ? null : by }, { name: refineName(study.configPath, best.trialIdx).replace(/—/g, ","), config: study.config });
      if (rounds > 1) refine.start(id, rounds, best.objectiveValue as number);
      hub.go({ at: "design", path: study.configPath, view: "studies", study: id }, { replace: true });
    } catch (e) {
      hub.note.show({ text: `It did not start. ${e instanceof Error ? e.message : String(e)}`, tone: "error" });
    }
  };
  useModuleKeys({ u: () => { if (useWhy) return false; takeInputs(); } });

  const running = isLive(study);
  const stage = <PathStage raw={put?.raw ?? design} refRaw={design} title={trial ? `Trial ${trial.trialIdx + 1}` : studyTitle(study)} sub={trial ? `${trialWords(study, trial)}. Dashed is the design now.` : undefined} readOnly="Use the trial to change the design" />;
  const body = study.status === "error" && !view.nDone ? (
    <ErrorBlock detail={study.error}>{errorWords(study)}</ErrorBlock>
  ) : !view.nDone ? (
    <Empty>{running ? (needsPoints(by) && study.trials.some((t) => t.status === "done") ? "Scoring the trials." : "Waiting for the first trial.") : needsPoints(by) ? "Points need the best times of the field. Set them in Lap." : by !== "objective" && !hasCurves ? "The curves of this study are not kept, so it can only be ranked by its own score." : "No trial finished."}</Empty>
  ) : (
    <div className="nx-cf-withbar">
      <div className="nx-cf-intabs">
        <Segmented label="Show" items={looks.map((id) => ({ id, label: LOOKS[id] }))} value={look} onChange={setLook} />
        {look === "points" && study.parameterPaths.length > 1 && <Popup small label="Input" value={pParam} options={study.parameterPaths.map((p) => ({ id: p, label: paramWords(p).label }))} onChange={setPParam} />}
        <span className="nx-cf-footr">{running && <><Pie value={view.nDone / study.params.nTrials} label={`${view.nDone} of ${study.params.nTrials}`} /><span className="nx-q nx-num">{view.nDone} of {study.params.nTrials}, {spanText(elapsed * 1000)}{view.eta !== null && view.nDone >= 3 ? `, about ${spanText(view.eta * 1000)} left` : ""}</span><Button small busy={study.status === "cancelling"} keys="Mod+." onClick={() => void hub.stop(study.id)}>Stop</Button></>}</span>
      </div>
      {look === "map" && one ? <TrialMap study={live} param={one} trial={trial} onPick={pickTrial} now={nowOf(design, one)} dg={dg} title={by === "objective" ? objectiveWords(study.params.objective) : EVENT_WORDS[by]} />
        : look === "points" ? <Points study={live} param={one ?? pParam} trial={trial} onPick={pickTrial} less={less} dg={dg} title={by === "objective" ? objectiveWords(study.params.objective) : EVENT_WORDS[by]} now={nowOf(design, one ?? pParam)} ranks={view.rankByIdx} />
        : look === "lines" ? <Lines study={live} trial={trial} onPick={pickTrial} less={less} dg={dg} title={by === "objective" ? objectiveWords(study.params.objective) : EVENT_WORDS[by]} />
        : look === "weight" ? <Weight study={live} less={less} onPick={(p) => { setPParam(p); setLook("points"); }} onCopy={() => void copied(hub.note.show, buildSensitivityTsv(sensitivityTornado(live.trials, live.parameterPaths).map((e) => ({ label: e.path, value: e.rho, favorable: (e.rho > 0) !== less, n: e.n })) as never, by), "the table")} />
        : <Best study={live} history={view.history} trial={trial} onPick={pickTrial} dg={dg} />}
    </div>
  );

  const groups = useMemo(() => [{ id: "t", items: ranked }], [ranked]);
  const best = ranked[0]?.trial.objectiveValue ?? null;
  const cols = useMemo((): Column<(typeof ranked)[number]>[] => [
    { id: "r", head: "", width: 28, align: "end", cell: (r) => <span className="nx-q nx-num">{r.rank}</span> },
    { id: "v", head: "Inputs", width: "flex", cell: (r) => <span className="nx-cut nx-num">{trialWords(study, r.trial)}{(knockOf(r.trial) ?? 0) > 1 && <span className="nx-danger" data-tip={`Knock ${num(knockOf(r.trial)!, 2)}. Above 1 it would knock as simulated.`}> knock</span>}</span> },
    { id: "o", head: "", width: 74, winWidth: 80, align: "end", cell: (r) => <span className="nx-num">{num(r.trial.objectiveValue as number, dg)}</span> },
    { id: "d", head: "", width: 64, winWidth: 70, align: "end", cell: (r) => (best === null || r.rank === 1 ? <span className="nx-q">best</span> : <span className={cx("nx-num", tone((r.trial.objectiveValue as number) - best, dg, less))}>{signed((r.trial.objectiveValue as number) - best, dg)}</span>) },
  ], [study, dg, best, less]);

  const tPts = trial?.sweepPoints ? [...trial.sweepPoints].sort((a, b) => a.rpm - b.rpm) : [];
  const sm = tPts.length > 1 ? summary(tPts, "brake") : null;
  const bestTrial = ranked[0]?.trial ?? null;
  const refT = bestTrial && trial && bestTrial.trialIdx !== trial.trialIdx ? bestTrial : (ranked[1]?.trial ?? null);
  const rsm = refT?.sweepPoints && refT.sweepPoints.length > 1 ? summary([...refT.sweepPoints].sort((a, b) => a.rpm - b.rpm), "brake") : null;
  const refCurve = refT ? curveOfTrial(refT) : null;
  const mine = trial ? curveOfTrial(trial) : [];
  const ar = refine.state?.studyId === study.id ? refine.state : null;

  const side = (
    <Inspector className="nx-cf-studyside">
      <div className="nx-cf-h"><h2 className="nx-h-obj nx-cut" data-tip={studyTitle(study)}>{studyTitle(study)}</h2><ToolButton icon={IconDots} label="More" menu onClick={(e) => openMenu(e.currentTarget, studyMenu(study, hub, cfd), { align: "end" })} /></div>
      <p className="nx-q">{dateText(study.startedAt, { time: true })}. {running ? `${view.nDone} of ${study.params.nTrials} trials.` : `${statusWord(study) ? `${statusWord(study)} after ` : ""}${plural(view.nDone, "trial")}${study.finishedAt ? ` in ${spanText(study.finishedAt - study.startedAt)}` : ""}.`}</p>
      {study.status === "error" && <div className="nx-cf-banner"><Mark name="blocked" title="Failed" /><span className="nx-seltext">{errorWords(study)}</span></div>}
      {trial && mine.length > 1 && <div className="nx-cf-minibox"><MiniCurve pts={mine} refPts={refCurve} {...scaleOf([mine, refCurve ?? []])} w={320} h={110} /></div>}
      {sm && (
        <dl className="nx-cf-facts">
          {sm.torque && <div><dt>Peak torque</dt><dd className="nx-num">{num(sm.torque.y, 1)} Nm</dd><dd className="nx-num"><Delta v={rsm?.torque ? sm.torque.y - rsm.torque.y : null} d={1} less={false} /></dd></div>}
          {sm.power && <div><dt>Peak power</dt><dd className="nx-num">{num(sm.power.y, 1)} kW</dd><dd className="nx-num"><Delta v={rsm?.power ? sm.power.y - rsm.power.y : null} d={1} less={false} /></dd></div>}
          {sm.mean !== null && <div><dt>Mean, 7k to 11k</dt><dd className="nx-num">{num(sm.mean, 2)} Nm</dd><dd className="nx-num"><Delta v={rsm?.mean != null ? sm.mean - rsm.mean : null} d={2} less={false} /></dd></div>}
          {trial && knockOf(trial) !== null && <div><dt>Knock</dt><dd className={cx("nx-num", knockOf(trial)! > 1 && "nx-danger")}>{num(knockOf(trial)!, 2)}</dd><dd /></div>}
        </dl>
      )}
      {sm && refT && <p className="nx-q nx-s12">Against {bestTrial?.trialIdx === trial?.trialIdx ? "the second best" : "the best"}.</p>}
      {trial && (
        <div className="nx-actions nx-cf-acts">
          <Button why={useWhy} keys="u" onClick={takeInputs}>Use {study.parameterPaths.length === 1 ? trialWords(study, trial) : "these"}</Button>
          <Button why={sweepWhy} onClick={() => void sweepIt()}>Sweep it</Button>
          <ToolButton icon={IconDots} label="More for this trial" menu onClick={(e) => openMenu(e.currentTarget, [
            { label: "Copy its inputs", run: () => void copied(hub.note.show, study.parameterPaths.map((p) => `${p}\t${trial.parameterValues[p] ?? ""}`).join("\n"), "the inputs") },
            { label: "Narrow around the best", why: running ? "It is still running" : bestTrial ? null : "No trial yet", run: () => void narrow(1) },
            ...[2, 3, 5].map((n): MenuItem => ({ label: `Narrow, up to ${n} rounds`, why: running ? "It is still running" : bestTrial ? null : "No trial yet", run: () => void narrow(n) })),
          ], { align: "end" })} />
        </div>
      )}
      {useWhy && trial && put?.left.length ? <p className="nx-q nx-s12">{useWhy}</p> : null}
      {ar && <div className="nx-cf-banner"><Mark name="ask" title="Narrowing" /><span>Round {ar.round} of {ar.totalRounds}. Stops when a round gains less than half a percent.</span><Command onClick={refine.stop}>Stop after this one</Command></div>}
      {trial && study.parameterPaths.length > 1 && <Facts rows={study.parameterPaths.map((p) => { const w = paramWords(p); const v = trial.parameterValues[p]; return v === undefined ? null : ([w.label, `${sig(v * w.factor)} ${w.unit}`] as const); })} />}
      <div className="nx-cf-byrow"><span className="nx-b6">By</span>
        <Popup<RankBy> small label="Rank by" value={by} options={[{ id: "objective", label: objectiveWords(study.params.objective) }, "-", ...EVENT_RANK_METRICS.map((m) => ({ id: m.key as RankBy, label: EVENT_WORDS[m.key], why: !hasCurves ? "The curves are not kept" : needsPoints(m.key) && !base?.enduranceTMin ? "Set the best times in Lap" : null }))]} onChange={setBy} />
        {scores.busy && by !== "objective" && <Mark name="ask" title="Scoring" />}
      </div>
      <div className="nx-cf-triallist">
        <DataList label="Trials" groups={groups} getId={(r) => String(r.trial.trialIdx)} getLabel={(r) => trialWords(study, r.trial)} columns={cols} selection={pickedId === null && trial ? { ...NO_SELECTION, ids: new Set([String(trial.trialIdx)]), lead: String(trial.trialIdx), anchor: String(trial.trialIdx), hand: false } : sel} onSelect={setSel} multi={false} menu={(r) => [{ label: "Use these inputs", keys: "u", run: () => { pickTrial(r.trial.trialIdx); takeInputs(); } }, { label: "Copy its inputs", run: () => void copied(hub.note.show, study.parameterPaths.map((p) => `${p}\t${r.trial.parameterValues[p] ?? ""}`).join("\n"), "the inputs") }]} />
      </div>
      <Section title="How it was set up">
        <Facts rows={[
          ["Score", `${objectiveWords(study.params.objective)}, ${study.params.objective.direction === "maximize" ? "more is better" : "less is better"}`],
          ...study.params.tunables.map((t) => { const w = paramWords(t.path); return [w.label, `${shown(t.min, w.factor)} to ${shown(t.max, w.factor)} ${w.unit}${t.step ? ` by ${shown(t.step, w.factor)}` : ""}`] as const; }),
          study.params.lockedPairs.length > 0 && ["Held together", study.params.lockedPairs.map((p) => `${paramWords(p.leader).label} and ${paramWords(p.follower).label.toLowerCase()}`).join("; ")],
          ["Chosen by", study.params.sampler === "lhs" ? "Latin hypercube" : "Chance"],
          ["Physics", study.params.overrides?.length ? findNote(study) : "As the file says"],
        ]} />
      </Section>
    </Inspector>
  );
  return frame.layout({ stage, body, side, strip, className: "nx-cf-study" });
}
const findNote = (s: OptimizationStudy) => { const p = findPreset("option-b"); const same = p.overrides.every((o) => s.params.overrides?.some((x) => x.path === o.path && x.value === o.value)); return same ? "Option B" : `${s.params.overrides!.length} values set`; };
/** The design's own value of a varied input, when it is one number. */
function nowOf(raw: Raw | null, param: string): number | null {
  if (!raw) return null;
  // Writing back a probe value shows where the input lives; reading it needs no second table.
  const probe = applyParams(raw, { [param]: -12345.5 });
  if (probe.left.length) return null;
  const c = changes(raw, probe.raw).find((x) => x.to.startsWith("-1"));
  const w = paramWords(param);
  const n = c ? Number(c.from) : NaN;
  return Number.isFinite(n) ? n / w.factor : null;
}

/* ---------- pictures of a study ---------- */

/** Torque over speed for each value, with what the score makes of it beside. */
function TrialMap({ study, param, trial, onPick, now, dg, title }: { study: OptimizationStudy; param: string; trial: OptimizationTrial | null; onPick: (i: number) => void; now: number | null; dg: number; title: string }) {
  const rows = useMemo(() => study.trials.filter((t) => t.status === "done" && (t.sweepPoints?.length ?? 0) > 1 && t.parameterValues[param] !== undefined).sort((a, b) => a.parameterValues[param]! - b.parameterValues[param]!), [study.trials, param]);
  const w0 = paramWords(param);
  const box = useRef<HTMLDivElement>(null);
  const [hov, setHov] = useState<number | null>(null);
  const tick = useThemeTick();
  const geo = useRef<{ L: number; T: number; w: number; h: number; lo: number; hi: number } | null>(null);
  const { ref } = useCanvas((g, W, H) => {
    if (rows.length < 2) return;
    const t = tokens(g.canvas, ["ink", "ink2", "line", "line2", "content", "tr-rpm"]);
    const lut = heat(isDark());
    const L = 80;
    const T = 34;
    const SW = Math.min(220, Math.max(120, W * 0.2));
    const w = W - L - SW - 44;
    const h = H - T - 44;
    const lo = rows[0]!.parameterValues[param]!;
    const hi = rows[rows.length - 1]!.parameterValues[param]!;
    geo.current = { L, T, w, h, lo, hi };
    const rp = [...rows[0]!.sweepPoints!].map((p) => p.rpm).sort((a, b) => a - b);
    const r0 = rp[0]!;
    const r1 = rp[rp.length - 1]!;
    const curves = rows.map((r) => ({ v: r.parameterValues[param]!, pts: curveOfTrial(r) }));
    const all = curves.flatMap((c) => c.pts.map((p) => p.y));
    const tlo = Math.min(...all);
    const thi = Math.max(...all);
    const X = (rpm: number) => L + ((rpm - r0) / (r1 - r0 || 1)) * w;
    const Y = (v: number) => T + h - ((v - lo) / (hi - lo || 1)) * h;
    // One smooth field, linear between what was really run.
    const nx = 120;
    const ny = 90;
    const at = (pts: Pt[], x: number) => { for (let i = 1; i < pts.length; i++) if (x <= pts[i]!.x + 1e-9) { const a = pts[i - 1]!; const b = pts[i]!; return a.y + ((x - a.x) / (b.x - a.x || 1)) * (b.y - a.y); } return pts[pts.length - 1]?.y ?? NaN; };
    const grid: number[][] = [];
    for (let j = 0; j < ny; j++) {
      const v = lo + ((hi - lo) * j) / (ny - 1);
      let k = curves.findIndex((c) => c.v >= v - 1e-12);
      if (k < 0) k = curves.length - 1;
      const b = curves[k]!;
      const a = curves[Math.max(0, k - 1)]!;
      const f = b.v === a.v ? 1 : (v - a.v) / (b.v - a.v);
      const row: number[] = [];
      for (let i = 0; i < nx; i++) { const x = r0 + ((r1 - r0) * i) / (nx - 1); row.push(at(a.pts, x) * (1 - f) + at(b.pts, x) * f); }
      grid.push(row);
    }
    const cv = document.createElement("canvas");
    cv.width = nx;
    cv.height = ny;
    const c = cv.getContext("2d")!;
    const im = c.createImageData(nx, ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const q = Math.max(0, Math.min(255, Math.round(((grid[j]![i]! - tlo) / (thi - tlo || 1)) * 255))) * 3; const o = ((ny - 1 - j) * nx + i) * 4; im.data[o] = lut[q]!; im.data[o + 1] = lut[q + 1]!; im.data[o + 2] = lut[q + 2]!; im.data[o + 3] = 255; }
    c.putImageData(im, 0, 0);
    g.imageSmoothingEnabled = true;
    g.drawImage(cv, L, T, w, h);
    g.font = `500 10px ${getComputedStyle(g.canvas).fontFamily}`;
    g.lineWidth = 0.8;
    for (const lv of niceTicks(tlo, thi, 7)) {
      const z = (lv - tlo) / (thi - tlo || 1);
      g.strokeStyle = inkOn(lut, z) === "#211D1A" ? "rgba(33,29,26,.45)" : "rgba(241,237,234,.5)";
      const seg = iso(grid, lv);
      g.beginPath();
      for (const s of seg) { g.moveTo(L + (s[0] / (nx - 1)) * w, T + h - (s[1] / (ny - 1)) * h); g.lineTo(L + (s[2] / (nx - 1)) * w, T + h - (s[3] / (ny - 1)) * h); }
      g.stroke();
      const mid = seg[Math.floor(seg.length * 0.5)];
      if (mid) { const x = L + (mid[0] / (nx - 1)) * w; const y = T + h - (mid[1] / (ny - 1)) * h; if (x > L + 14 && x < L + w - 14 && y > T + 12 && y < T + h - 8) { const s = num(lv, 0); const m = g.measureText(s).width; g.fillStyle = css(lut, z); g.fillRect(x - m / 2 - 2, y - 6, m + 4, 12); g.fillStyle = inkOn(lut, z); g.fillText(s, x - m / 2, y + 3.5); } }
    }
    // The ridge: where each value makes its most.
    g.setLineDash([2, 4]);
    g.strokeStyle = "rgba(20,14,12,.8)";
    g.lineWidth = 1.6;
    g.beginPath();
    curves.forEach((q, i) => { const p = q.pts.reduce((a, b) => (b.y > a.y ? b : a), q.pts[0]!); g[i ? "lineTo" : "moveTo"](X(p.x), Y(q.v)); });
    g.stroke();
    g.setLineDash([]);
    // Axes.
    g.fillStyle = t.ink2;
    for (const v of niceTicks(lo * w0.factor, hi * w0.factor, Math.max(3, Math.floor(h / 48)))) { const s = num(v, hi * w0.factor - lo * w0.factor < 8 ? 1 : 0); g.fillText(s, L - 8 - g.measureText(s).width, Y(v / w0.factor) + 3.5); }
    for (const v of niceTicks(r0, r1, Math.max(3, Math.floor(w / 84)))) { const s = num(v, 0); g.fillText(s, X(v) - g.measureText(s).width / 2, T + h + 16); }
    g.fillText("rpm", L + w / 2 - 9, T + h + 34);
    g.fillStyle = t.ink;
    g.font = `500 ${12}px ${getComputedStyle(g.canvas).fontFamily}`;
    g.fillText("Torque, Nm", L, 20);
    g.fillStyle = t.ink2;
    g.fillText(`${w0.label}${w0.unit ? `, ${w0.unit}` : ""}`, L + g.measureText("Torque, Nm").width + 14, 20);
    // Score beside it.
    const sx = L + w + 24;
    const pts = rows.filter((r) => r.objectiveValue !== null).map((r) => ({ v: r.parameterValues[param]!, o: r.objectiveValue! }));
    const ol = Math.min(...pts.map((p) => p.o));
    const oh = Math.max(...pts.map((p) => p.o));
    const OX = (o: number) => sx + 10 + ((o - ol) / (oh - ol || 1)) * (SW - 20);
    g.fillStyle = t.content;
    g.strokeStyle = t.line2;
    g.lineWidth = 1;
    g.strokeRect(sx + 0.5, T + 0.5, SW, h);
    g.fillStyle = t.ink;
    g.save();
    g.beginPath();
    g.rect(sx, 0, SW + 20, 30);
    g.clip();
    let cut = title;
    while (cut.length > 4 && g.measureText(cut).width > SW + 8) cut = cut.slice(0, -1);
    g.fillText(cut === title ? title : `${cut.slice(0, -3).replace(/[ ,]+$/, "")}...`, sx, 20);
    g.restore();
    g.strokeStyle = t["tr-rpm"];
    g.lineWidth = 1.5;
    g.beginPath();
    pts.forEach((p, i) => g[i ? "lineTo" : "moveTo"](OX(p.o), Y(p.v)));
    g.stroke();
    g.fillStyle = t["tr-rpm"];
    for (const p of pts) { g.beginPath(); g.arc(OX(p.o), Y(p.v), 2.8, 0, 7); g.fill(); }
    g.font = `500 10px ${getComputedStyle(g.canvas).fontFamily}`;
    g.fillStyle = t.ink2;
    g.fillText(num(ol, dg), sx, T + h + 16);
    const hs = num(oh, dg);
    g.fillText(hs, sx + SW - g.measureText(hs).width, T + h + 16);
    // Cursors.
    const bar = (v: number, text: string, strong: boolean, right: boolean) => {
      const y = Math.round(Y(v)) + 0.5;
      g.strokeStyle = t.ink;
      g.lineWidth = strong ? 2 : 1;
      g.beginPath();
      g.moveTo(L, y);
      g.lineTo(sx + SW, y);
      g.stroke();
      g.font = `600 10px ${getComputedStyle(g.canvas).fontFamily}`;
      const m = g.measureText(text).width;
      const x = right ? L + w - m - 22 : L + 8;
      g.fillStyle = t.ink;
      g.beginPath();
      g.roundRect(x, y - 9, m + 12, 18, 4);
      g.fill();
      g.fillStyle = t.content;
      g.fillText(text, x + 6, y + 3.5);
    };
    if (now !== null && now >= lo && now <= hi) bar(now, `Now ${sig(now * w0.factor)}`, false, false);
    const cur = hov !== null ? rows.find((r) => r.trialIdx === hov) : trial;
    const cv2 = cur?.parameterValues[param];
    if (cv2 !== undefined) bar(cv2, sig(cv2 * w0.factor), true, true);
  }, [rows, trial, hov, now, title, dg, tick]);
  const near = (e: PointerEvent): number | null => {
    const G = geo.current;
    if (!G || !box.current) return null;
    const r = box.current.getBoundingClientRect();
    const v = G.lo + ((G.T + G.h - (e.clientY - r.top)) / G.h) * (G.hi - G.lo);
    if (e.clientX - r.left < G.L - 6) return null;
    return rows.reduce<OptimizationTrial | null>((a, b) => (a === null || Math.abs(b.parameterValues[param]! - v) < Math.abs(a.parameterValues[param]! - v) ? b : a), null)?.trialIdx ?? null;
  };
  if (rows.length < 2) return <Empty>The map needs two trials.</Empty>;
  return (
    <div ref={box} className="nx-cf-swp" role="slider" tabIndex={0} aria-label={`${w0.label} of the trial`} aria-valuemin={0} aria-valuemax={rows.length - 1} aria-valuenow={Math.max(0, rows.findIndex((r) => r.trialIdx === trial?.trialIdx))} aria-valuetext={trial ? trialWords(study, trial) : ""}
      onPointerMove={(e) => { const n = near(e); setHov(n); if (n !== null && e.buttons === 1) onPick(n); }} onPointerLeave={() => setHov(null)} onPointerDown={(e) => { const n = near(e); if (e.button === 0 && n !== null) onPick(n); }}
      onKeyDown={(e) => { const d = e.key === "ArrowUp" ? 1 : e.key === "ArrowDown" ? -1 : 0; if (!d) return; e.preventDefault(); e.stopPropagation(); const i = rows.findIndex((r) => r.trialIdx === trial?.trialIdx); const n = rows[Math.max(0, Math.min(rows.length - 1, i + d))]; if (n) onPick(n.trialIdx); }}>
      <canvas ref={ref} className="nx-cf-fill" role="img" aria-label={`Torque over speed for ${rows.length} values of ${w0.label}`} />
    </div>
  );
}

interface PlotProps { study: OptimizationStudy; trial: OptimizationTrial | null; onPick: (i: number) => void; dg: number }

function useDots(dots: readonly { i: number; x: number; y: number }[], onPick: (i: number) => void) {
  const [hov, setHov] = useState<number | null>(null);
  const near = (e: PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left;
    const py = e.clientY - r.top;
    let best: number | null = null;
    let bd = 18 * 18;
    for (const d of dots) { const q = (d.x - px) ** 2 + (d.y - py) ** 2; if (q < bd) { bd = q; best = d.i; } }
    return best;
  };
  return { hov, handlers: { onPointerMove: (e: PointerEvent<HTMLElement>) => setHov(near(e)), onPointerLeave: () => setHov(null), onPointerDown: (e: PointerEvent<HTMLElement>) => { const n = near(e); if (e.button === 0 && n !== null) onPick(n); } } };
}

function frameAxes(g: CanvasRenderingContext2D, W: number, H: number, x: readonly [number, number], y: readonly [number, number], xl: string, yl: string, xf: (v: number) => string, yf: (v: number) => string, t: Record<string, string>) {
  const L = 76;
  const T = 34;
  const w = W - L - 28;
  const h = H - T - 48;
  const X = (v: number) => L + ((v - x[0]) / (x[1] - x[0] || 1)) * w;
  const Y = (v: number) => T + h - ((v - y[0]) / (y[1] - y[0] || 1)) * h;
  const font = getComputedStyle(g.canvas).fontFamily;
  g.font = `500 10px ${font}`;
  g.lineWidth = 1;
  for (const v of niceTicks(y[0], y[1], Math.max(3, Math.floor(h / 56)))) { g.strokeStyle = t.line!; g.beginPath(); g.moveTo(L, Math.round(Y(v)) + 0.5); g.lineTo(L + w, Math.round(Y(v)) + 0.5); g.stroke(); g.fillStyle = t.ink2!; const s = yf(v); g.fillText(s, L - 8 - g.measureText(s).width, Y(v) + 3.5); }
  for (const v of niceTicks(x[0], x[1], Math.max(3, Math.floor(w / 90)))) { g.fillStyle = t.ink2!; const s = xf(v); g.fillText(s, X(v) - g.measureText(s).width / 2, T + h + 18); }
  g.fillText(xl, L + w / 2 - g.measureText(xl).width / 2, T + h + 38);
  g.fillStyle = t.ink!;
  g.font = `500 12px ${font}`;
  g.fillText(yl, L, 20);
  return { X, Y, L, T, w, h };
}

function Points({ study, param, trial, onPick, less, dg, title, now, ranks }: PlotProps & { param: string; less: boolean; title: string; now: number | null; ranks: ReadonlyMap<number, number> }) {
  const w0 = paramWords(param);
  const done = study.trials.filter((t) => t.objectiveValue !== null && t.parameterValues[param] !== undefined);
  const spots = useRef<{ i: number; x: number; y: number }[]>([]);
  const [, bump] = useState(0);
  const { hov, handlers } = useDots(spots.current, onPick);
  const tick = useThemeTick();
  const { ref } = useCanvas((g, W, H) => {
    if (!done.length) return;
    const t = tokens(g.canvas, ["ink", "ink2", "line", "line2", "content", "tr-rpm", "ring", "glyph"]);
    const lut = heat(isDark());
    const xs = done.map((d) => d.parameterValues[param]! * w0.factor);
    const [y0, y1] = range([done.map((d) => ({ x: 0, y: d.objectiveValue! }))]);
    const gx = (Math.max(...xs) - Math.min(...xs)) * 0.05 || 1;
    const A = frameAxes(g, W, H, [Math.min(...xs) - gx, Math.max(...xs) + gx], [y0, y1], `${w0.label}${w0.unit ? `, ${w0.unit}` : ""}`, title, (v) => num(v, gx < 1 ? 2 : 0), (v) => num(v, Math.max(0, dg - 1)), t);
    if (now !== null) { const px = A.X(now * w0.factor); if (px > A.L && px < A.L + A.w) { g.setLineDash([4, 3]); g.strokeStyle = t.ink; g.beginPath(); g.moveTo(px, A.T); g.lineTo(px, A.T + A.h); g.stroke(); g.setLineDash([]); g.fillStyle = t.ink; g.font = `600 10px ${getComputedStyle(g.canvas).fontFamily}`; g.fillText("Now", px + 5, A.T + 11); } }
    const n = done.length;
    spots.current = done.map((d) => ({ i: d.trialIdx, x: A.X(d.parameterValues[param]! * w0.factor), y: A.Y(d.objectiveValue!) }));
    for (const s of spots.current) { const r = ranks.get(s.i) ?? n; g.beginPath(); g.arc(s.x, s.y, s.i === hov ? 6 : 4.6, 0, 7); g.fillStyle = css(lut, 1 - (r - 1) / Math.max(1, n - 1) * 0.9); g.fill(); g.strokeStyle = t.glyph; g.lineWidth = 0.9; g.stroke(); }
    const c = spots.current.find((s) => s.i === trial?.trialIdx);
    if (c) { g.strokeStyle = t.ring; g.lineWidth = 2; g.beginPath(); g.arc(c.x, c.y, 8, 0, 7); g.stroke(); }
    if (hov !== null) { const s = spots.current.find((q) => q.i === hov); const d = done.find((q) => q.trialIdx === hov); if (s && d) tagAt(g, s.x, s.y - 12, `${trialWords(study, d)}, ${num(d.objectiveValue!, dg)}`, t, W); }
  }, [study.trials, param, trial, hov, now, title, dg, tick, ranks, less]);
  useEffect(() => bump((n) => n + 1), [study.trials, param]);
  return <div className="nx-cf-swp" {...handlers}><canvas ref={ref} className="nx-cf-fill" role="img" aria-label={`${title} against ${w0.label}`} /></div>;
}

function tagAt(g: CanvasRenderingContext2D, x: number, y: number, text: string, t: Record<string, string>, W: number) {
  g.font = `600 10px ${getComputedStyle(g.canvas).fontFamily}`;
  const m = g.measureText(text).width + 12;
  const px = Math.max(4, Math.min(W - m - 4, x - m / 2));
  g.fillStyle = t.ink!;
  g.beginPath();
  g.roundRect(px, Math.max(2, y - 18), m, 18, 4);
  g.fill();
  g.fillStyle = t.content!;
  g.fillText(text, px + 6, Math.max(2, y - 18) + 12.5);
}

function Lines({ study, trial, onPick, less, dg, title }: PlotProps & { less: boolean; title: string }) {
  const done = study.trials.filter((t) => t.objectiveValue !== null && study.parameterPaths.every((p) => t.parameterValues[p] !== undefined));
  const axes = useMemo(() => [...study.parameterPaths.map((p) => { const w = paramWords(p); return { label: w.label, unit: w.unit, get: (t: OptimizationTrial) => t.parameterValues[p]! * w.factor, d: null as number | null }; }), { label: title, unit: "", get: (t: OptimizationTrial) => t.objectiveValue!, d: dg }], [study.parameterPaths, title, dg]);
  const [hov, setHov] = useState<number | null>(null);
  const geo = useRef<{ xs: number[]; lines: { i: number; ys: number[] }[] }>({ xs: [], lines: [] });
  const tick = useThemeTick();
  const { ref } = useCanvas((g, W, H) => {
    if (!done.length) return;
    const t = tokens(g.canvas, ["ink", "ink2", "line2", "content", "ring"]);
    const lut = heat(isDark());
    const T = 44;
    const h = H - T - 34;
    const xs = axes.map((_, i) => 70 + (i * (W - 140)) / Math.max(1, axes.length - 1));
    const ext = axes.map((a) => { const v = done.map(a.get); return [Math.min(...v), Math.max(...v)] as const; });
    const Y = (i: number, v: number) => T + h - ((v - ext[i]![0]) / (ext[i]![1] - ext[i]![0] || 1)) * h;
    const [o0, o1] = ext[axes.length - 1]!;
    geo.current = { xs, lines: done.map((d) => ({ i: d.trialIdx, ys: axes.map((a, k) => Y(k, a.get(d))) })) };
    const draw = (d: OptimizationTrial, w: number, color: string, alpha: number) => { g.globalAlpha = alpha; g.strokeStyle = color; g.lineWidth = w; g.beginPath(); axes.forEach((a, i) => g[i ? "lineTo" : "moveTo"](xs[i]!, Y(i, a.get(d)))); g.stroke(); g.globalAlpha = 1; };
    const z = (d: OptimizationTrial) => { const q = (d.objectiveValue! - o0) / (o1 - o0 || 1); return less ? 1 - q : q; };
    [...done].sort((a, b) => z(a) - z(b)).forEach((d) => draw(d, 1.2, css(lut, 0.25 + z(d) * 0.75), 0.35 + z(d) * 0.5));
    const cur = done.find((d) => d.trialIdx === (hov ?? trial?.trialIdx));
    if (cur) draw(cur, 2.6, t.ink, 1);
    const font = getComputedStyle(g.canvas).fontFamily;
    axes.forEach((a, i) => {
      g.strokeStyle = t.line2;
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(xs[i]!, T);
      g.lineTo(xs[i]!, T + h);
      g.stroke();
      const c = (s: string, y: number, color: string, f: string) => { g.font = f; g.fillStyle = color; const m = g.measureText(s).width; g.fillText(s, Math.max(4, Math.min(W - m - 4, xs[i]! - m / 2)), y); };
      c(a.unit ? `${a.label}, ${a.unit}` : a.label, 18, t.ink, `500 12px ${font}`);
      const f = (v: number) => (a.d === null ? sig(v) : num(v, a.d));
      c(f(ext[i]![1]), T - 8, t.ink2, `500 10px ${font}`);
      c(f(ext[i]![0]), T + h + 16, t.ink2, `500 10px ${font}`);
      if (cur) { const v = a.get(cur); g.fillStyle = t.ink; g.beginPath(); g.arc(xs[i]!, Y(i, v), 3.6, 0, 7); g.fill(); tagAt(g, xs[i]! + 30, Y(i, v) + 9, f(v), t, W); }
    });
  }, [study.trials, axes, trial, hov, less, tick]);
  const near = (e: PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left;
    const py = e.clientY - r.top;
    const { xs, lines } = geo.current;
    let k = xs.findIndex((x) => x >= px);
    if (k <= 0) k = Math.min(1, xs.length - 1);
    const f = (px - xs[k - 1]!) / (xs[k]! - xs[k - 1]! || 1);
    let best: number | null = null;
    let bd = 14;
    for (const l of lines) { const y = l.ys[k - 1]! * (1 - f) + l.ys[k]! * f; if (Math.abs(y - py) < bd) { bd = Math.abs(y - py); best = l.i; } }
    return best;
  };
  return <div className="nx-cf-swp" onPointerMove={(e) => setHov(near(e))} onPointerLeave={() => setHov(null)} onPointerDown={(e) => { const n = near(e); if (e.button === 0 && n !== null) onPick(n); }}><canvas ref={ref} className="nx-cf-fill" role="img" aria-label={`Every trial as a line through ${axes.map((a) => a.label).join(", ")}`} /></div>;
}

/** How strongly each input moves the score, by rank correlation. */
function Weight({ study, less, onPick, onCopy }: { study: OptimizationStudy; less: boolean; onPick: (p: string) => void; onCopy: () => void }) {
  const rows = useMemo(() => sensitivityTornado(study.trials, study.parameterPaths), [study.trials, study.parameterPaths]);
  if (!rows.length) return <Empty>Four trials at least before this says anything.</Empty>;
  return (
    <div className="nx-cf-weight nx-scroll">
      <p className="nx-q">How the score moves when an input goes up. 1 is in step, 0 is no pattern.</p>
      <div className="nx-cf-bars">
        {rows.map((r) => { const good = r.rho > 0 !== less; return (
          <button key={r.path} type="button" className="nx-cf-bar" data-tip={`${r.n} trials. See the points.`} onClick={() => onPick(r.path)}>
            <span className="nx-cut">{paramWords(r.path).label}</span>
            <span className="nx-cf-bt"><i className={good ? "nx-cf-fup" : "nx-cf-fdn"} style={r.rho >= 0 ? { left: "50%", width: `${Math.abs(r.rho) * 50}%` } : { right: "50%", width: `${Math.abs(r.rho) * 50}%` }} /></span>
            <span className="nx-num">{signed(r.rho, 2)}</span>
          </button>
        ); })}
      </div>
      <p className="nx-q nx-s12">Blue: more of it scores better. Orange: worse.</p>
      <Command onClick={onCopy}>Copy as a table</Command>
    </div>
  );
}

function Best({ study, history, trial, onPick, dg }: PlotProps & { history: readonly { trialIdx: number; objective: number; bestSoFar: number }[] }) {
  const spots = useRef<{ i: number; x: number; y: number }[]>([]);
  const [, bump] = useState(0);
  const { hov, handlers } = useDots(spots.current, onPick);
  const tick = useThemeTick();
  const { ref } = useCanvas((g, W, H) => {
    if (!history.length) return;
    const t = tokens(g.canvas, ["ink", "ink2", "line", "content", "tr-rpm", "ring", "glyph"]);
    const [y0, y1] = range([history.map((p) => ({ x: 0, y: p.objective }))]);
    const A = frameAxes(g, W, H, [0, Math.max(1, study.params.nTrials - 1)], [y0, y1], "trial", "Best so far", (v) => num(v + 1, 0), (v) => num(v, Math.max(0, dg - 1)), t);
    g.strokeStyle = t["tr-rpm"];
    g.lineWidth = 2;
    g.beginPath();
    history.forEach((p, i) => { if (i) { g.lineTo(A.X(p.trialIdx), A.Y(history[i - 1]!.bestSoFar)); g.lineTo(A.X(p.trialIdx), A.Y(p.bestSoFar)); } else g.moveTo(A.X(p.trialIdx), A.Y(p.bestSoFar)); });
    g.stroke();
    spots.current = history.map((p) => ({ i: p.trialIdx, x: A.X(p.trialIdx), y: A.Y(p.objective) }));
    for (const s of spots.current) { g.beginPath(); g.arc(s.x, s.y, s.i === hov ? 5 : 3.4, 0, 7); g.fillStyle = t.content; g.fill(); g.strokeStyle = t.glyph; g.lineWidth = 1.4; g.stroke(); }
    const c = spots.current.find((s) => s.i === trial?.trialIdx);
    if (c) { g.strokeStyle = t.ring; g.lineWidth = 2; g.beginPath(); g.arc(c.x, c.y, 7, 0, 7); g.stroke(); }
    const d = history.find((p) => p.trialIdx === hov);
    const s = spots.current.find((q) => q.i === hov);
    if (d && s) tagAt(g, s.x, s.y - 10, `Trial ${d.trialIdx + 1}, ${num(d.objective, dg)}`, t, W);
  }, [history, trial, hov, dg, tick]);
  useEffect(() => bump((n) => n + 1), [history]);
  return <div className="nx-cf-swp" {...handlers}><canvas ref={ref} className="nx-cf-fill" role="img" aria-label="Score of each trial and the best so far" /></div>;
}
