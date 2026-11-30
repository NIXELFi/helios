/* One run: its laps, the course, and every trace of a lap against another. One cursor through all of it. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { IconPlayerPauseFilled, IconPlayerPlayFilled } from "@tabler/icons-react";
import { hasTelemetry, type SimRun } from "../../modules/sim/api";
import { ModuleBar, useModuleActive, useModuleKeys } from "../shell";
import { plainError, useMedia, Button, Empty, Command, ErrorBlock, LoadingRows, ToolButton, openMenu, tokens, useThemeTick, dateText, type MenuItem } from "../kit";
import { Panes, num, type Trace } from "../cfd/parts/Panes";
import { TrackRibbon, type Colored } from "../cfd/parts/Track";
import { useHub, useLap, best, type LapState } from "./hub";
import { useRunActions } from "./actions";
import { Frame } from "./parts/Frame";
import { tracedLine } from "./parts/CoursePic";
import { LapTable, RunSide } from "./RunSide";
import { SpeedKey, speedColors } from "./parts/speed";
import { LapStrip } from "./Runs";
import { sectorFracs } from "./Board";
import { courseLabel } from "./model/boards";
import { at, gapTo, outline, slope, type LapTrace } from "./model/trace";
import { time, who, whose } from "./words";

export function RunScreen({ id }: { id: string }) {
  const hub = useHub();
  const { c } = hub;
  const run = hub.byId.get(id) ?? null;
  if (!run) return (
    <>
      <ModuleBar title="Run" />
      <Frame body={c.loading || (c.sync.kind === "syncing" && !c.shared.length) ? <LoadingRows label="Reading" /> : <Empty note="It was deleted, or its driver has not shared it." action={<Button kind="filled" onClick={() => hub.go({ at: "runs" })}>Show all runs</Button>}>This run is not here.</Empty>} />
    </>
  );
  return <One key={run.runId} run={run} />;
}

interface Against { run: SimRun; lap: number | null }

function One({ run }: { run: SimRun }) {
  const hub = useHub();
  const { c, isMe } = hub;
  const A = useRunActions(run);
  const [lap, setLap] = useState<number | null>(run.stats.bestLapNumber ?? run.laps[0]?.lap ?? null);
  const [chosen, setChosen] = useState<Against | "none" | null>(null);
  const mine = useLap(run, lap);
  const auto = useMemo((): Against | null => {
    const l = A.leader && A.leader.runId !== run.runId ? A.leader : A.myBest && A.myBest.runId !== run.runId ? A.myBest : null;
    if (l) return { run: l, lap: l.stats.bestLapNumber ?? null };
    // The record has nobody ahead of it: another lap of the same run then.
    return null;
  }, [A.leader, A.myBest, run.runId]);
  const ownBest = run.stats.bestLapNumber ?? null;
  const ref: Against | null = chosen === "none" ? null : (chosen ?? (auto && (auto.run.remote ? null : auto)) ?? (lap !== null && ownBest !== null && lap !== ownBest ? { run, lap: ownBest } : null));
  const offered = chosen === null && auto?.run.remote && hasTelemetry(auto.run) ? auto : null;
  const theirs = useLap(ref?.run ?? null, ref?.lap ?? null);
  const t = mine.trace;
  const r = theirs.trace;
  const [cursor, setCursor] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const active = useModuleActive();
  const playRef = useRef<{ t0: number; from: number } | null>(null);
  const cur = useRef(cursor);
  cur.current = cursor;
  const toggle = useCallback(() => {
    if (!t) return false;
    setPlaying((p) => !p);
    return undefined;
  }, [t]);
  useEffect(() => setPlaying(false), [lap, run.runId]);
  useEffect(() => {
    if (!playing || !t || !active) return;
    const end = t.t[t.t.length - 1]!;
    const at0 = cur.current !== null ? at(t.s, t.t, cur.current) : 0;
    playRef.current = { t0: performance.now(), from: at0 >= end - 0.05 ? 0 : at0 };
    let f = 0;
    const step = (now: number) => {
      const p = playRef.current!;
      const sec = p.from + (now - p.t0) / 1000;
      if (sec >= end) { setCursor(t.s[t.s.length - 1]!); setPlaying(false); return; }
      setCursor(at(t.t, t.s, sec));
      f = requestAnimationFrame(step);
    };
    f = requestAnimationFrame(step);
    return () => cancelAnimationFrame(f);
  }, [playing, t, active]);
  const move = (x: number | null) => { if (playing) { if (x === null) return; setPlaying(false); } setCursor(x); };
  useModuleKeys({
    " ": t ? toggle : null,
    l: () => { if (A.noLap) return false; c.openInLogs(run); return undefined; },
    w: () => { if (A.watchWhy) return false; c.replay(run.runId, null); return undefined; },
    Escape: cursor !== null ? () => { setPlaying(false); setCursor(null); } : null,
  });

  const refName = ref ? (ref.run.runId === run.runId ? `lap ${ref.lap}` : who(ref.run, isMe)) : "";
  const refMenu = (): MenuItem[] => [
    ...(A.leader && A.leader.runId !== run.runId ? [{ label: `The record, ${time(best(A.leader))}, ${A.leader.driver}`, checked: ref?.run.runId === A.leader.runId, run: () => setChosen({ run: A.leader!, lap: A.leader!.stats.bestLapNumber ?? null }) }] : []),
    ...(A.myBest && A.myBest.runId !== run.runId ? [{ label: `Your best, ${time(best(A.myBest))}`, checked: ref?.run.runId === A.myBest.runId, run: () => setChosen({ run: A.myBest!, lap: A.myBest!.stats.bestLapNumber ?? null }) }] : []),
    ...A.ghosts.filter((g) => g.runId !== A.leader?.runId && g.runId !== A.myBest?.runId).slice(0, 10).map((g): MenuItem => ({ label: `${isMe(g.driverId) ? "Your" : whose(g, isMe)} ${time(best(g))}, ${dateText(g.startedAt, { column: true })}`, checked: ref?.run.runId === g.runId, run: () => setChosen({ run: g, lap: g.stats.bestLapNumber ?? null }) })),
    "-",
    { label: "Another lap of this run", items: run.laps.filter((l) => l.lap !== lap).map((l): MenuItem => ({ label: `Lap ${l.lap}, ${time(l.total)}`, checked: ref?.run.runId === run.runId && ref.lap === l.lap, run: () => setChosen({ run, lap: l.lap }) })) },
    { label: "Nothing", checked: ref === null, run: () => setChosen("none") },
  ];
  const short = useMedia("(max-height: 869px)");
  const lapInfo = run.laps.find((l) => l.lap === lap);

  return (
    <>
      <ModuleBar
        title={`${run.driver}, ${time(best(run)) || "no time"}`}
        sub={`${courseLabel(run.track)}, ${dateText(run.startedAt, { time: true })}`}
        titleMenu={() => [{ label: "Runs", run: () => hub.go({ at: "runs", run: run.runId }) }, { label: courseLabel(run.track), run: () => hub.go({ at: "board", track: run.track }) }]}
        center={t ? <span className="nx-sm-transport"><ToolButton icon={playing ? IconPlayerPauseFilled : IconPlayerPlayFilled} label={playing ? "Pause" : "Play"} keys="Space" onClick={() => toggle()} /><span className="nx-num nx-sm-clock">{clock(cursor !== null ? at(t.s, t.t, cursor) : t.t[t.t.length - 1]!)}</span></span> : undefined}
        inspector={{ shown: hub.inspector, onChange: hub.setInspector }}
      />
      <Frame
        className="nx-sm-run"
        stageHeight={short ? 212 : undefined}
        fill={mine.state !== "ready" && mine.state !== "loading"}
        stage={<div className="nx-sm-runtop">
          <RunStage run={run} t={t} r={r} refName={refName} cursor={cursor} onAt={(f) => t && move(f * (t.s[t.s.length - 1] ?? 1))} />
          <div className="nx-sm-runlaps">
            <div className="nx-sm-runlapshead"><b className="nx-b6">Laps</b>{hasTelemetry(run) && <Command aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, refMenu(), { align: "end" })}>{ref ? `Against ${refName}${ref.run.runId !== run.runId ? `, ${time(best(ref.run))}` : ""}` : "Against..."}</Command>}</div>
            <div className="nx-scroll nx-sm-runlapsbody">{run.laps.length ? <LapTable run={run} value={lap} onPick={setLap} digits={3} /> : <p className="nx-q">No lap was finished.</p>}</div>
          </div>
        </div>}
        body={
          mine.state === "ready" && t ? <>
            {offered && <div className="nx-sm-offer"><span className="nx-q">{whose(offered.run, isMe)} {time(best(offered.run))} is in the team's copy.</span><Command onClick={() => setChosen(offered)}>Compare with it</Command></div>}
            {ref && theirs.state === "idle" && <Loader l={theirs} />}
            {ref && theirs.state === "loading" && <div className="nx-sm-offer nx-q">Reading {refName === "you" ? "your" : `${refName}'s`} lap</div>}
            {ref && (theirs.state === "failed" || theirs.state === "missing" || theirs.state === "none") && <div className="nx-sm-offer nx-q nx-seltext">{theirs.state === "failed" ? <>{refName === "you" ? "Your" : `${refName}'s`} lap could not be read. {plainError(theirs.error) ?? theirs.error} <Command onClick={theirs.load}>Try again</Command></> : "The log of that run does not hold that lap."}</div>}
            <Traces t={t} r={r} refName={refName} cursor={cursor} onCursor={move} />
          </> : (
            <div className="nx-sm-nolap">
              {mine.state === "loading" ? <LoadingRows label="Reading the log" /> : mine.state === "idle" ? <p className="nx-sm-noline1"><span className="nx-q">{whose(run, isMe)} lap is in the team's copy.</span><Button small onClick={mine.load}>Show the lap</Button></p>
                : mine.state === "failed" ? <ErrorBlock detail={mine.error} onRetry={mine.load}>The log could not be read.</ErrorBlock>
                : A.gone ? <p className="nx-sm-noline1 nx-q">{A.noLap}. The times and laps above stand.</p>
                : mine.state === "missing" ? <p className="nx-sm-noline1 nx-q">{lapInfo ? `The log does not hold lap ${lapInfo.lap}, so there are no traces of it.` : "The log holds no lap."}</p>
                : <p className="nx-sm-noline1 nx-q">{A.noLap ?? "There is no log of this run"}.</p>}
            </div>
          )
        }
        side={<RunSide run={run} open filled={!A.noLap} />}
        strip={run.laps.length > 1 && !short ? <LapStrip run={run} value={lap} onPick={setLap} /> : undefined}
      />
    </>
  );
}
function Loader({ l }: { l: LapState }) {
  const load = l.load;
  useEffect(() => { load(); }, [load]);
  return null;
}
const clock = (v: number) => { const s = Math.round(v * 1000) / 1000; const m = Math.floor(s / 60); return `${m}:${(s - m * 60).toFixed(3).padStart(6, "0")}`; };

function RunStage({ run, t, r, refName, cursor, onAt }: { run: SimRun; t: LapTrace | null; r: LapTrace | null; refName: string; cursor: number | null; onAt: (f: number) => void }) {
  const tick = useThemeTick();
  const traced = tracedLine(run.track);
  const line = useMemo(() => traced?.line ?? (t ? outline(t) : null), [traced, t]);
  const colors = useMemo((): Colored[] => {
    void tick;
    if (!t || !r) return speedColors(t);
    const k = tokens(document.querySelector(".nx"), ["gain", "loss", "glyph"]);
    const g = gapTo(t, r, 220);
    const sl = slope(g);
    const end = g[g.length - 1]!.s || 1;
    const top = Math.max(1e-6, ...sl.map(Math.abs));
    return g.map((p, i) => { const f = Math.abs(sl[i]!) / top; return { frac: p.s / end, color: f < 0.06 ? k.glyph : sl[i]! > 0 ? k.loss : k.gain, width: 3 + Math.round(f * 4) * 1.6 }; });
  }, [t, r, tick]);
  const marks = useMemo(() => (t ? sectorFracs(run, t) : []), [run, t]);
  const ink = useMemo(() => { void tick; return tokens(document.querySelector(".nx"), ["glyph"]).glyph; }, [tick]);
  const end = t ? t.s[t.s.length - 1]! || 1 : 1;
  const other = t && r && cursor !== null ? Math.min(1, at(r.t, r.s, at(t.s, t.t, cursor)) / (r.s[r.s.length - 1]! || 1)) : null;
  if (!line || line.length < 2) return <section className="nx-stage nx-sm-stage"><p className="nx-sm-noline nx-q">No outline of this course.</p></section>;
  return (
    <section className="nx-stage nx-onstage nx-sm-stage" aria-label="Course">
      <TrackRibbon line={line} closed={traced?.closed ?? false} colors={colors} marks={marks} at={t && cursor !== null ? cursor / end : null} others={other !== null ? [{ frac: other, color: ink }] : []} onAt={t ? onAt : undefined} label={`${courseLabel(run.track)}${r ? `, against ${refName}` : ""}`} />
      {t && !r && <div className="nx-sm-stagekey"><SpeedKey t={t} /></div>}
      {r && <div className="nx-sm-stagekey"><span><i style={{ background: "var(--nx-gain)" }} />faster</span><span><i style={{ background: "var(--nx-loss)" }} />slower than {refName}</span></div>}
    </section>
  );
}

function Traces({ t, r, refName, cursor, onCursor }: { t: LapTrace; r: LapTrace | null; refName: string; cursor: number | null; onCursor: (x: number | null) => void }) {
  const traces = useMemo((): Trace[] => {
    const thin = (l: LapTrace, y: readonly number[]) => { const k = Math.max(1, Math.floor(l.s.length / 1400)); const o: { x: number; y: number }[] = []; for (let i = 0; i < l.s.length; i += k) o.push({ x: l.s[i]!, y: y[i]! }); return o; };
    const has = (y: readonly number[]) => y.some((v) => Number.isFinite(v));
    const mk = (id: string, label: string, unit: string, digits: number, hue: string, key: "v" | "aps" | "brake" | "steer" | "rpm", weight: number): Trace | null => has(t[key]) ? { id, label, unit, digits, hue, pts: thin(t, t[key]), ref: r && has(r[key]) ? thin(r, r[key]) : null, less: null, weight, rest: "none" } : null;
    return [
      r ? { id: "gap", label: "Delta", unit: "s", digits: 3, hue: "ink", pts: gapTo(t, r, 400).map((g) => ({ x: g.s, y: g.gap })), less: true, zero: true, rest: "last", weight: 1 } : null,
      mk("v", "Speed", "km/h", 1, "tr-speed", "v", 1.7), mk("aps", "Accelerator", "%", 0, "tr-aps", "aps", 1), mk("brake", "Brake", "%", 0, "tr-brake", "brake", 1), mk("steer", "Steering", "deg", 0, "tr-steer", "steer", 1), mk("rpm", "Engine", "rpm", 0, "tr-rpm", "rpm", 1),
    ].filter((x): x is Trace => !!x);
  }, [t, r]);
  const end = t.s[t.s.length - 1]!;
  return <Panes label="The lap against distance" traces={traces} lo={0} hi={end} xLabel="m" tag={(x) => `${num(x, 0)} m`} cursor={cursor} onCursor={onCursor} refLabel={refName} minPane={58} foot="m" />;
}
