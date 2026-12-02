/* A run driven: where the car is held back, what a change is worth, and what it scores. */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { IconDots } from "@tabler/icons-react";
import { useCfd } from "../../modules/cfd/state/CfdContext";
import { compareDynoBanded } from "../../modules/cfd/lib/analytics/dynoCompare";
import { buildDesignReportHtml } from "../../modules/cfd/lib/export/designReport";
import { buildLapChannelsCsv } from "../../modules/cfd/lib/export/lapChannelsCsv";
import { fileTimestamp, openDirectory, openTextFile, saveTextFile, slugify } from "../../modules/cfd/lib/export/io";
import { basename } from "../../modules/cfd/lib/cfdPath";
import {
  AUTOCROSS_2026, AUTOCROSS_2026_VISUAL, ENDURANCE_2026, ENDURANCE_2026_VISUAL, G, REFERENCE_2026, autocrossLapOpts, comboLabel, designSensitivities, distillTir, dropoffPctFromSens, enduranceLapOpts, fuelMapFromSweep, loadTeamData, peakTorque, predictSkidpad, simAccel, simLap, skidpad, sprocketOptions, sweepFinalDrive, tirMuLat, tirMuLong, topSpeedMps, tractiveMap, trackLength, vehiclePresetForKey,
  type FdSweepRow, type LapResult, type LimitState, type ReferenceBaseline, type SensitivityRow, type VehicleConfig,
} from "../../modules/cfd/lib/performance";
import type { SweepStudy } from "../../modules/cfd/state/types";
import { useModuleKeys } from "../shell";
import { Button, Command, Empty, Facts, Inspector, NumberField, Popup, Section, Segmented, ToolButton, cx, openMenu, tokens, useStored, useThemeTick, type MenuItem } from "../kit";
import { saved } from "./exports";
import { useHub } from "./hub";
import { pointsOf, rpmText, type Pt } from "./model/runs";
import { Delta, Panes, num, signed, type Trace } from "./parts/Panes";
import { TrackRibbon } from "./parts/Track";
import { RunStrip } from "./parts/RunStrip";
import { carFor, curveOf, sourceKey, useScore } from "./score";
import { useFrame } from "./frame";
import { refWord, useRuns } from "./Curves";
import { remembered, useWork } from "./work";
import { openReport } from "./Report";

type Event = "autocross" | "endurance" | "accel" | "force" | "skidpad";
const EVENTS: readonly { id: Event; label: string }[] = [{ id: "autocross", label: "Autocross" }, { id: "endurance", label: "Endurance" }, { id: "accel", label: "Acceleration" }, { id: "force", label: "Driving force" }, { id: "skidpad", label: "Skidpad" }];
const LIMITS: readonly { id: LimitState; label: string; hue: string }[] = [{ id: "power", label: "Power", hue: "tr-rpm" }, { id: "grip", label: "Traction", hue: "tr-tps" }, { id: "corner", label: "Corner", hue: "tr-steer" }, { id: "brake", label: "Brake", hue: "tr-brake" }, { id: "coast", label: "Coast", hue: "glyph" }];
const COURSE = { autocross: { track: AUTOCROSS_2026, line: AUTOCROSS_2026_VISUAL, opts: autocrossLapOpts }, endurance: { track: ENDURANCE_2026, line: ENDURANCE_2026_VISUAL, opts: enduranceLapOpts } } as const;

export function Lap() {
  const hub = useHub();
  const cfd = useCfd();
  const R = useRuns();
  const frame = useFrame();
  const [ev, setEv] = useStored<Event>("helios.next.cfd.event", "autocross");
  const [engine, setEngine] = useState<"sim" | "dyno">("sim");
  const [cursor, setCursor] = useState<number | null>(null);
  const run = R.run?.kind === "sweep" && R.run.points.length > 1 ? R.run : ([...R.runs].reverse().find((r): r is SweepStudy => r.kind === "sweep" && r.points.length > 1) ?? null);
  const ref = run && R.ref && R.ref.id !== run.id ? R.ref : null;
  useEffect(() => setCursor(null), [run?.id, ev]);
  useModuleKeys({ "Mod+Enter": () => void hub.run() });

  const car = carFor(run?.configPath ?? hub.openPath ?? "", cfd.state);
  const v = car.vehicle;
  const base = cfd.state.referenceBaseline;
  const pts = useMemo(() => (run ? pointsOf(run) : []), [run]);
  const dyno = engine === "dyno" && run?.dynoRef ? run.dynoRef : null;
  const src = useMemo(() => ({ points: pts, dyno }), [pts, dyno]);
  const refPts = useMemo(() => (ref ? pointsOf(ref) : []), [ref]);
  const ok = pts.length > 1;
  const score = useScore(run?.id ?? null, ok ? src : null, v, base);
  const refScore = useScore(ref?.id ?? null, ref && refPts.length > 1 ? { points: refPts } : null, v, base);
  const key = run && ok ? sourceKey(run.id, src, v, null) : null;
  const rkey = ref && refPts.length > 1 ? sourceKey(ref.id, { points: refPts }, v, null) : null;
  const course = ev === "autocross" || ev === "endurance" ? COURSE[ev] : null;
  const lap = useWork<{ a: LapResult; b: LapResult | null }>(key && course ? `lap|${ev}|${key}|${rkey}` : null, function* () {
    const go = (k: string, s: Parameters<typeof curveOf>[0]) => remembered(`one|${ev}|${k}`, () => simLap(curveOf(s, v), v, course!.track, { ...course!.opts(), fuelMap: fuelMapFromSweep([...s.points]) ?? undefined, channels: true }));
    yield;
    const a = go(key!, src);
    yield;
    return { a, b: rkey ? go(rkey, { points: refPts }) : null };
  });

  const strip = <RunStrip runs={R.runs} numbers={R.numbers} value={R.run?.id ?? null} refId={R.ref?.id ?? null} onChange={R.pick} menu={R.menu} />;
  if (!run || !ok) {
    return frame.layout({ body: <Empty>{R.run?.kind === "single-rpm" ? "One speed has no curve to drive. Run a range." : "A run with two speeds or more can be driven."}</Empty>, side: <Inspector><VehiclePane car={car} /></Inspector>, strip });
  }
  const refName = ref ? refWord(R.name(ref)) : "";
  const pick = <Popup<Event> small label="Event" value={ev} options={EVENTS} onChange={setEv} />;
  const a = lap.value?.a ?? null;
  const b = lap.value?.b ?? null;

  let stage: ReactNode;
  let body: ReactNode;
  if (course) {
    stage = <LapStage ev={ev as "autocross" | "endurance"} lap={a} refLap={b} refName={refName} at={cursor} onAt={setCursor} pick={pick} busy={lap.busy} />;
    body = a ? <LapPanes lap={a} refLap={b} refName={refName} at={cursor} onAt={setCursor} len={trackLength(course.track)} /> : lap.error ? <Empty>The lap could not be worked out. {lap.error}</Empty> : <div className="nx-cf-wait"><p>Driving the lap</p></div>;
  } else if (ev === "accel") {
    stage = null;
    body = <AccelPanes curve={curveOf(src, v)} refCurve={ref ? curveOf({ points: refPts }, v) : null} v={v} refName={refName} pick={pick} />;
  } else if (ev === "force") {
    stage = null;
    body = <ForcePanes curve={curveOf(src, v)} v={v} pick={pick} />;
  } else {
    stage = null;
    body = <SkidPane v={v} pick={pick} />;
  }
  const s = score.value;
  const rs = refScore.value;
  const row = (k: string, t: string | null, d: number | null, dg: number, p: number | null, of: number) => (
    <div key={k} className="nx-cf-evrow"><span className="nx-q">{k}</span><span className="nx-num nx-b5">{t}</span><span className="nx-num">{d !== null && <Delta v={d} d={dg} less />}</span><span className="nx-num" data-tip={p === null ? "Set the best times below" : `of ${of}`}>{p === null ? <span className="nx-q">none</span> : num(p, 1)}</span></div>
  );
  const menu = (): MenuItem[] => [
    { label: "Lap channels, CSV...", why: a ? null : "No lap here", run: () => a && void saved(hub.note.show, () => saveTextFile(`lap-${ev}-${slugify(R.name(run))}-${fileTimestamp()}`, "csv", buildLapChannelsCsv({ configName: basename(run.configPath), vehicleName: v.name, event: ev, trackName: course?.line.name ?? ev, generatedAt: new Date().toISOString() }, a))) },
    { label: "Design review page...", run: () => void saved(hub.note.show, () => { const c = curveOf(src, v); return saveTextFile(`cfd-design-review-${slugify(basename(run.configPath))}-${fileTimestamp()}`, "html", buildDesignReportHtml({ configName: basename(run.configPath), generatedAt: new Date().toISOString(), vehicle: v, events: s, accel: simAccel(c, v), skid: skidpad(v, 4.9), tractive: tractiveMap(c, v), peak: peakTorque(c), autocross: AUTOCROSS_2026_VISUAL, endurance: ENDURANCE_2026_VISUAL })); }) },
    { label: "Report...", run: () => openReport([run.id]) },
  ];
  const side = (
    <Inspector>
      <div className="nx-cf-h"><h2 className="nx-h-obj nx-num">{s?.totalPoints != null ? `${num(s.totalPoints, 1)} points` : s ? R.name(run) : "Scoring"}</h2>{s?.totalPoints != null && rs?.totalPoints != null && <Delta v={s.totalPoints - rs.totalPoints} d={1} less={false} />}<ToolButton icon={IconDots} label="Save" menu onClick={(e) => openMenu(e.currentTarget, menu(), { align: "end" })} /></div>
      <div className="nx-cf-vsrow"><span className="nx-q">{R.name(run)} in {car.label}</span><Command aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, [{ label: "Nothing", checked: !ref, run: () => R.setRef(null) }, "-", ...[...R.runs].reverse().filter((r): r is SweepStudy => r.kind === "sweep" && r.id !== run.id && r.points.length > 1).map((r): MenuItem => ({ label: R.name(r), checked: r.id === ref?.id, run: () => R.setRef(r.id) }))], { align: "end" })}>{ref ? `Against ${refName}` : "Against nothing"}</Command></div>
      {run.dynoRef && run.dynoRef.points.length > 1 && <div className="nx-cf-setrow"><span className="nx-q">Curve</span><Segmented label="Curve" items={[{ id: "sim", label: "Simulated" }, { id: "dyno", label: "Dyno" }]} value={engine} onChange={setEngine} /></div>}
      {s ? (
        <div className="nx-cf-ev">
          <div className="nx-cf-evrow nx-cf-evh"><span /><span>Seconds</span><span /><span>Points</span></div>
          {row("Autocross", num(s.autocross.lapTimeS, 2), rs ? s.autocross.lapTimeS - rs.autocross.lapTimeS : null, 2, s.autocross.points, 125)}
          {row("Endurance lap", num(s.endurance.lapTimeS, 2), rs ? s.endurance.lapTimeS - rs.endurance.lapTimeS : null, 2, s.endurance.points, 275)}
          {row("Acceleration", num(s.accel.timeS, 3), rs ? s.accel.timeS - rs.accel.timeS : null, 3, s.accel.points, 100)}
          {row("Efficiency", s.efficiency.factor !== null ? num(s.efficiency.factor, 3) : "", null, 2, s.efficiency.points, 100)}
        </div>
      ) : <p className="nx-q">Driving every event.</p>}
      <p className="nx-q nx-s12">Skidpad is not scored: it does not depend on the engine.{s && ` ${num(s.endurance.co2KgPerLap * 1000, 0)} g of CO2 a lap.`}</p>
      {run.dynoRef && <DynoBands run={run} />}
      <FinalDrive id={run.id} src={src} v={v} base={base} />
      {a && <Telemetry lap={a} />}
      <WorthPane id={run.id} src={src} v={v} base={base} />
      <VehiclePane car={car} />
      <BaselinePane base={base} />
    </Inspector>
  );
  return frame.layout({ stage, body, side, strip, className: "nx-cf-lap" });
}

/* ---------- the course ---------- */

function LapStage({ ev, lap, refLap, refName, at, onAt, pick, busy }: { ev: "autocross" | "endurance"; lap: LapResult | null; refLap: LapResult | null; refName: string; at: number | null; onAt: (m: number) => void; pick: ReactNode; busy: boolean }) {
  const [by, setBy] = useStored<"limit" | "gear" | "gain">("helios.next.cfd.lapby", "limit");
  const tick = useThemeTick();
  const ch = lap?.channels;
  const len = ch ? ch.distM[ch.distM.length - 1]! : 1;
  const line = COURSE[ev].line;
  const how = by === "gain" && !refLap ? "limit" : by;
  const gearHues = ["tr-speed", "tr-aps", "tr-tps", "tr-brake", "tr-damper", "tr-rpm"] as const;
  const legend = useMemo(() => {
    if (!ch) return [];
    if (how === "limit") {
      const t = new Map<LimitState, number>();
      ch.limit.forEach((l, i) => t.set(l, (t.get(l) ?? 0) + (ch.tS[i]! - (i ? ch.tS[i - 1]! : 0))));
      return LIMITS.filter((l) => (t.get(l.id) ?? 0) > 0.05).map((l) => ({ label: l.label, hue: l.hue as string, text: `${num(t.get(l.id)!, 1)} s` }));
    }
    if (how === "gear") return [...new Set(ch.gear)].sort().map((g) => ({ label: `Gear ${g}`, hue: gearHues[(g - 1) % 6]! as string, text: `${num((lap!.telemetry.timeInGearFrac[g - 1] ?? 0) * 100, 0)} %` }));
    return [{ label: "faster", hue: "gain", text: "" }, { label: `slower than ${refName}`, hue: "loss", text: "" }];
  }, [ch, how, lap, refName]);
  const colors = useMemo(() => {
    if (!ch) return [];
    void tick;
    const names = [...LIMITS.map((l) => l.hue), ...gearHues, "gain", "loss", "glyph"] as const;
    const t = tokens(document.querySelector(".nx"), names) as Record<string, string>;
    const rc = refLap?.channels;
    return ch.distM.map((d, i) => {
      const frac = d / len;
      if (how === "limit") return { frac, color: t[LIMITS.find((l) => l.id === ch.limit[i])!.hue]! };
      if (how === "gear") return { frac, color: t[gearHues[(ch.gear[i]! - 1) % 6]!]! };
      if (!rc) return { frac, color: t.glyph! };
      const dv = ch.vMps[i]! - interp(rc.distM, rc.vMps, d);
      return { frac, color: Math.abs(dv) < 0.05 ? t.glyph! : dv > 0 ? t.gain! : t.loss! };
    });
  }, [ch, how, refLap, len, tick]);
  return (
    <section className="nx-stage nx-onstage nx-cf-stage" aria-label="Course">
      <TrackRibbon line={line.centerline} closed={line.closed} colors={colors} at={at !== null ? at / len : null} onAt={(f) => onAt(f * len)} pad={{ l: 230, r: 60, t: 50, b: 34 }} label={`${EVENTS.find((e) => e.id === ev)!.label} course`} />
      <div className="nx-cf-lg">
        <span className="nx-cf-lgrow">
          {pick}
          <Popup small label="Color by" value={how} options={[{ id: "limit", label: "What limits the car" }, { id: "gear", label: "Gear" }, { id: "gain", label: "Gain and loss", why: refLap ? null : "Choose a run to measure against" }]} onChange={setBy} />
        </span>
        {legend.map((l) => <div key={l.label}><i style={{ background: `var(--nx-${l.hue})` }} /><span>{l.label}</span><b className="nx-num">{l.text}</b></div>)}
      </div>
      <div className="nx-cf-lapt">
        {lap ? <div className="nx-h-big nx-num">{num(lap.lapTimeS, 2)}</div> : busy ? <div className="nx-q">Driving the lap</div> : null}
        {lap && refLap && <div><Delta v={lap.lapTimeS - refLap.lapTimeS} d={3} less /> <span className="nx-q">against {refName}</span></div>}
      </div>
      <div className="nx-cf-scale">{num(trackLength(COURSE[ev].track), 0)} m. {ev === "endurance" ? "Race pace. " : ""}The outline was traced, the lap runs on its radii.</div>
    </section>
  );
}
export function interp(xs: readonly number[], ys: readonly number[], x: number): number {
  let lo = 0;
  let hi = xs.length - 1;
  if (hi < 0) return NaN;
  if (x <= xs[0]!) return ys[0]!;
  if (x >= xs[hi]!) return ys[hi]!;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m]! <= x) lo = m; else hi = m; }
  return ys[lo]! + ((x - xs[lo]!) / (xs[hi]! - xs[lo]! || 1)) * (ys[hi]! - ys[lo]!);
}

/**
 * Seconds behind along the lap, on an even grid and without the spikes: the solver
 * counts a whole shift at one place, so two laps that shift 3 m apart differ by a
 * shift for 3 m and by nothing after it. A middle value over 20 m keeps every step
 * that lasts. The last point is the true difference: `total` when the caller has the
 * two lap times, because the solver counts a shift across the line in the time only.
 */
export function gapOf(a: { distM: readonly number[]; tS: readonly number[] }, b: { distM: readonly number[]; tS: readonly number[] }, total?: number): Pt[] {
  const end = a.distM[a.distM.length - 1] ?? 0;
  const n = Math.max(2, Math.min(600, Math.round(end / 2)));
  const raw = Array.from({ length: n + 1 }, (_, i) => {
    const x = (end * i) / n;
    return { x, y: interp(a.distM, a.tS, x) - interp(b.distM, b.tS, x) };
  });
  const half = Math.max(1, Math.round(10 / (end / n || 1)));
  return raw.map((p, i) => {
    if (i === n && total !== undefined) return { x: p.x, y: total };
    if (i === 0 || i === n) return p;
    const r = Math.min(half, i, n - i);
    const w = raw.slice(i - r, i + r + 1).map((q) => q.y).sort((x, y) => x - y);
    return { x: p.x, y: w[w.length >> 1]! };
  });
}

function LapPanes({ lap, refLap, refName, at, onAt, len }: { lap: LapResult; refLap: LapResult | null; refName: string; at: number | null; onAt: (n: number | null) => void; len: number }) {
  const [shown, setShown] = useStored<string[]>("helios.next.cfd.lappanes", ["v", "gap", "rpm"]);
  const ch = lap.channels!;
  const rc = refLap?.channels ?? null;
  const all = useMemo((): Trace[] => {
    const mk = (y: readonly number[], k = 1): Pt[] => ch.distM.map((x, i) => ({ x, y: y[i]! * k }));
    const rk = (y: readonly number[], k = 1): Pt[] | null => (rc ? rc.distM.map((x, i) => ({ x, y: y[i]! * k })) : null);
    const lim = (x: number | null) => { if (x === null) return null; const i = ch.distM.findIndex((d) => d >= x); return LIMITS.find((l) => l.id === ch.limit[i < 0 ? ch.limit.length - 1 : i])?.label.toLowerCase() ?? null; };
    const gap: Pt[] = rc && refLap ? gapOf(ch, rc, lap.lapTimeS - refLap.lapTimeS) : [];
    return [
      { id: "v", label: "Speed", unit: "km/h", digits: 1, hue: "tr-speed", pts: mk(ch.vMps, 3.6), ref: rc ? rk(rc.vMps, 3.6) : null, rest: "none", weight: 5, under: (x) => <span className="nx-q">{lim(x)}{x !== null && rc ? `, ${refName} ${num(interp(rc.distM, rc.vMps, x) * 3.6, 1)}` : ""}</span> },
      ...(gap.length ? [{ id: "gap", label: "Time", unit: "s", digits: 3, hue: "ink", pts: gap, zero: true, bare: true, less: true, rest: "last" as const, weight: 3, ends: ["behind", "ahead"] as const, say: (x: number | null) => { const d = x === null ? gap[gap.length - 1]!.y : interp(gap.map((g) => g.x), gap.map((g) => g.y), x); return <>{signed(d, 3)}<i>s</i></>; }, under: () => <span className="nx-q nx-cf-against" data-tip="Both laps stand still while they shift. Two shifts a few meters apart would draw a spike that is not a gain or a loss, so the line is evened over 20 m. A shift across the finish line counts at the end."><span>against</span><span className="nx-cut">{refName}</span></span> }] : []),
      { id: "rpm", label: "Engine speed", unit: "rpm", digits: 0, hue: "tr-rpm", pts: mk(ch.rpm), ref: rc ? rk(rc.rpm) : null, rest: "none", weight: 3, under: (x) => (x === null ? null : <span className="nx-q">gear {ch.gear[Math.max(0, ch.distM.findIndex((d) => d >= x))]}</span>) },
      { id: "thr", label: "Throttle", unit: "%", digits: 0, hue: "tr-aps", pts: mk(ch.throttle, 100), rest: "none", weight: 2 },
      { id: "brk", label: "Brake", unit: "%", digits: 0, hue: "tr-brake", pts: mk(ch.brake, 100), rest: "none", weight: 2 },
      { id: "lat", label: "Across", unit: "g", digits: 2, hue: "tr-lat", pts: mk(ch.latG), rest: "none", weight: 2 },
      { id: "long", label: "Along", unit: "g", digits: 2, hue: "tr-steer", pts: mk(ch.longG), rest: "none", weight: 2 },
      { id: "fuel", label: "Fuel burned", unit: "g", digits: 1, hue: "tr-oil", pts: mk(ch.fuelCumKg, 1000), rest: "last", weight: 2 },
    ];
  }, [ch, rc, refName, lap, refLap]);
  const traces = all.filter((t) => shown.includes(t.id));
  return <Panes label="Lap against distance" traces={traces.length ? traces : all.slice(0, 1)} lo={0} hi={len} xLabel="m" tag={(x) => `${num(x, 0)} m`} cursor={at} onCursor={onAt} refLabel={refName} foot={<span className="nx-cf-footcmds nx-cf-footends"><Command aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, all.map((t): MenuItem => ({ label: t.label, checked: shown.includes(t.id), run: () => setShown(shown.includes(t.id) ? shown.filter((x) => x !== t.id) : [...shown, t.id]) })))}>Traces</Command><span>m</span></span>} />;
}

function AccelPanes({ curve, refCurve, v, refName, pick }: { curve: ReturnType<typeof curveOf>; refCurve: ReturnType<typeof curveOf> | null; v: VehicleConfig; refName: string; pick: ReactNode }) {
  const [x, setX] = useState<number | null>(null);
  const a = useMemo(() => simAccel(curve, v), [curve, v]);
  const b = useMemo(() => (refCurve ? simAccel(refCurve, v) : null), [refCurve, v]);
  const traces: Trace[] = [
    { id: "v", label: "Speed", unit: "km/h", digits: 1, hue: "tr-speed", pts: a.trace.map((s) => ({ x: s.x, y: s.v * 3.6 })), ref: b?.trace.map((s) => ({ x: s.x, y: s.v * 3.6 })), less: false, rest: "last", weight: 4 },
    { id: "r", label: "Engine speed", unit: "rpm", digits: 0, hue: "tr-rpm", pts: a.trace.map((s) => ({ x: s.x, y: s.rpm })), ref: b?.trace.map((s) => ({ x: s.x, y: s.rpm })), rest: "last", weight: 3 },
  ];
  return (
    <div className="nx-cf-withbar">
      <div className="nx-cf-intabs">{pick}<b className="nx-num">{num(a.timeS, 3)} s</b>{b && <span><Delta v={a.timeS - b.timeS} d={3} less /> <span className="nx-q">against {refName}</span></span>}<span className="nx-q nx-num">{num(a.trapSpeedMps * 3.6, 1)} km/h at the line, gear {a.finishGear}</span>{!a.finished && <span className="nx-danger">It never reached 75 m. Check the gearing.</span>}</div>
      <Panes label="Acceleration against distance" traces={traces} lo={0} hi={75} xLabel="m" tag={(n) => `${num(n, 1)} m`} cursor={x} onCursor={setX} refLabel={refName} />
      {a.shiftPoints.length > 0 && <div className="nx-cf-shifts nx-num">{a.shiftPoints.map((s) => <span key={s.fromGear}><b>{s.fromGear} to {s.toGear}</b> <span className="nx-q">at {rpmText(s.shiftRpm)}, {num(s.speedMps * 3.6, 0)} km/h, {num(s.distanceM, 1)} m, lands at {rpmText(s.landRpm)}</span></span>)}</div>}
    </div>
  );
}

function ForcePanes({ curve, v, pick }: { curve: ReturnType<typeof curveOf>; v: VehicleConfig; pick: ReactNode }) {
  const [x, setX] = useState<number | null>(null);
  const t = useMemo(() => tractiveMap(curve, v), [curve, v]);
  const kph = t.speedsMps.map((s) => s * 3.6);
  const mk = (y: readonly number[]): Pt[] => kph.map((k, i) => ({ x: k, y: y[i]! })).filter((p) => Number.isFinite(p.y));
  const hues = ["tr-rpm", "tr-tps", "tr-aps", "tr-brake", "tr-damper", "tr-steer"] as const;
  return (
    <div className="nx-cf-withbar">
      <div className="nx-cf-intabs">{pick}<span className="nx-q nx-num">Top speed by gearing {num(topSpeedMps(v) * 3.6, 0)} km/h</span><span className="nx-cf-leg">{t.perGearForce.map((_, i) => <span key={i}><i style={{ background: `var(--nx-${hues[i % 6]})` }} />gear {i + 1}</span>)}<span><i style={{ background: "var(--nx-best)" }} />grip</span><span><i style={{ background: "var(--nx-glyph)" }} />drag and roll</span></span></div>
      <Panes label="Driving force against speed" lo={kph[0] ?? 0} hi={kph[kph.length - 1] ?? 1} xLabel="km/h" tag={(n) => `${num(n, 0)} km/h`} cursor={x} onCursor={setX} traces={[{
        id: "f", label: "At the tires", unit: "N", digits: 0, hue: "tr-speed", pts: mk(t.envelopeForce), rest: "peak",
        extra: [...t.perGearForce.map((y, i) => ({ id: `g${i}`, label: `Gear ${i + 1}`, hue: hues[i % 6]!, pts: mk(y) })), { id: "lim", label: "Grip", hue: "best", pts: mk(t.tractionLimit), dash: true }, { id: "res", label: "Drag and roll", hue: "glyph", pts: mk(t.resistance) }],
      }]} />
    </div>
  );
}

function SkidPane({ v, pick }: { v: VehicleConfig; pick: ReactNode }) {
  const [t, setT] = useStored("helios.next.cfd.skid", 4.9);
  const s = useMemo(() => skidpad(v, t), [v, t]);
  const p = useMemo(() => predictSkidpad(v), [v]);
  return (
    <div className="nx-cf-withbar">
      <div className="nx-cf-intabs">{pick}<span className="nx-q">For a time of</span><NumberField small width={84} label="Skidpad time" unit="s" value={t} min={3} max={12} step={0.05} onCommit={(n) => n !== null && setT(n)} /></div>
      <div className="nx-cf-skid nx-scroll">
        <div className="nx-cf-bignum"><span className="nx-h-big nx-num">{num(p.timeS, 2)} s</span><span className="nx-q">what the grip model predicts for this car</span></div>
        <Facts rows={[["Radius", `${num(s.radiusM, 2)} m`], ["Speed", `${num(s.speedKph, 1)} km/h`], ["Across", `${num(s.lateralG, 2)} g`]]} />
        <div className="nx-cf-gears">{s.perGear.map((g) => { const good = g.rpm <= v.revLimitRpm && g.rpm >= 0.5 * v.shiftRpm; return <div key={g.gear} className={cx(good && "nx-cf-goodgear")}><span className="nx-q">Gear {g.gear}</span><b className="nx-num">{rpmText(g.rpm)}</b><span className="nx-q nx-s12">{g.rpm > v.revLimitRpm ? "past the limit" : good ? "pulls" : "too low"}</span></div>; })}</div>
        <p className="nx-q nx-s12">Skidpad does not depend on the engine, only on which gear holds it.</p>
      </div>
    </div>
  );
}

/* ---------- inspector pieces ---------- */

function DynoBands({ run }: { run: SweepStudy }) {
  const bands = useMemo(() => compareDynoBanded(pointsOf(run).map((p) => ({ rpm: p.rpm, powerKw: p.lastCycle.wheelPowerKW })), run.dynoRef!.points), [run]);
  const live = bands.filter((b) => b.cmp);
  if (!live.length) return null;
  const NAMES: Record<string, string> = { wot: "From 6,000", peak: "7k to 11.5k", high: "From 10,500" };
  return <Section title="How far from the dyno"><Facts rows={live.map((b) => [NAMES[b.key] ?? b.label, `${num(b.cmp!.rmseKw, 2)} kW, ${b.cmp!.biasKw >= 0 ? "high" : "low"} by ${num(Math.abs(b.cmp!.biasKw), 2)}`] as const)} /><p className="nx-q nx-s12">{run.dynoRef!.label}, at the wheels.</p></Section>;
}

type Src = Parameters<typeof curveOf>[0];
function FinalDrive({ id, src, v, base }: { id: string; src: Src; v: VehicleConfig; base: ReferenceBaseline }) {
  const [open, setOpen] = useStored("helios.next.fold.cfdfd", false);
  const [hov, setHov] = useState<FdSweepRow | null>(null);
  const w = useWork<FdSweepRow[]>(open ? `fd|${sourceKey(id, src, v, base)}` : null, function* () {
    const c = curveOf(src, v);
    const fuelMap = fuelMapFromSweep([...src.points]) ?? undefined;
    const out: FdSweepRow[] = [];
    for (const o of sprocketOptions()) { out.push(...sweepFinalDrive(c, v, base, [o], { fuelMap })); yield; }
    return out;
  });
  const rows = w.value;
  const points = rows?.some((r) => r.events.totalPoints !== null) ?? false;
  const val = (r: FdSweepRow) => (points ? (r.events.totalPoints ?? 0) : r.events.autocross.lapTimeS);
  const best = rows?.reduce<FdSweepRow | null>((a, r) => (a === null || (points ? val(r) > val(a) : val(r) < val(a)) ? r : a), null);
  const now = rows?.reduce<FdSweepRow | null>((a, r) => (a === null || Math.abs(r.fd - v.finalDrive) < Math.abs(a.fd - v.finalDrive) ? r : a), null);
  const cur = hov ?? now ?? null;
  const W = 300;
  const H = 96;
  const ys = rows?.map(val) ?? [];
  const [lo, hi] = [Math.min(...ys), Math.max(...ys)];
  const x = (fd: number) => 8 + ((fd - 2.4) / 2) * (W - 16);
  const y = (n: number) => (points ? H - 10 - ((n - lo) / (hi - lo || 1)) * (H - 26) : 16 + ((n - lo) / (hi - lo || 1)) * (H - 26));
  return (
    <Section title={<button type="button" className="nx-cf-fold" aria-expanded={open} onClick={() => setOpen(!open)}>Final drive</button>} command={<span className="nx-q nx-num">{num(v.finalDrive, 3)}</span>}>
      {open && (!rows ? <p className="nx-q">Trying every sprocket pair.</p> : (
        <>
          <div className="nx-cf-fd">
            <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Score against final drive" onPointerLeave={() => setHov(null)} onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); const fd = 2.4 + (((e.clientX - r.left) / r.width) * W - 8) / (W - 16) * 2; setHov(rows.reduce((a, b) => (Math.abs(b.fd - fd) < Math.abs(a.fd - fd) ? b : a))); }}>
              <path d={rows.map((r, i) => `${i ? "L" : "M"}${x(r.fd).toFixed(1)} ${y(val(r)).toFixed(1)}`).join("")} fill="none" stroke="var(--nx-tr-speed)" strokeWidth={1.5} />
              {rows.map((r) => <circle key={r.fd} cx={x(r.fd)} cy={y(val(r))} r={1.8} fill="var(--nx-tr-speed)" />)}
              {best && <circle cx={x(best.fd)} cy={y(val(best))} r={5} fill="none" stroke="var(--nx-best)" strokeWidth={2} />}
              {cur && <circle cx={x(cur.fd)} cy={y(val(cur))} r={5} fill="var(--nx-ink)" />}
            </svg>
          </div>
          {cur && <p className="nx-num"><b>{num(cur.fd, 3)}</b> <span className="nx-q">{cur.combos.slice(0, 3).map(comboLabel).join(" or ")}{cur.combos.length > 3 ? " and more" : ""}.</span> {points ? `${num(val(cur), 1)} points` : `${num(val(cur), 2)} s`}{now && cur !== now ? <> <Delta v={val(cur) - val(now)} d={points ? 1 : 2} less={!points} /></> : null}</p>}
          {best && now && best !== now && <p className="nx-q nx-s12 nx-num">Best is {num(best.fd, 3)}, {best.combos.slice(0, 2).map(comboLabel).join(" or ")}. Front 12 to 16 teeth, rear 36 to 56.</p>}
        </>
      ))}
    </Section>
  );
}

function WorthPane({ id, src, v, base }: { id: string; src: Src; v: VehicleConfig; base: ReferenceBaseline }) {
  const [open, setOpen] = useStored("helios.next.fold.cfdworth", false);
  const w = useWork<SensitivityRow[]>(open ? `worth|${sourceKey(id, src, v, base)}` : null, function* () {
    yield;
    return designSensitivities(curveOf(src, v), v, base, { fuelMap: fuelMapFromSweep([...src.points]) ?? undefined }).rows;
  });
  const rows = w.value ?? [];
  const points = rows.some((r) => r.dPoints !== null);
  const val = (r: SensitivityRow) => (points ? (r.dPoints ?? 0) : r.dAxS);
  const max = Math.max(1e-9, ...rows.map((r) => Math.abs(val(r))));
  return (
    <Section title={<button type="button" className="nx-cf-fold" aria-expanded={open} onClick={() => setOpen(!open)}>What a change is worth</button>}>
      {open && (w.busy ? <p className="nx-q">Trying one change at a time.</p> : w.error ? <p className="nx-q">{w.error}</p> : (
        <>
          <div className="nx-cf-bars nx-cf-barsone">
            {rows.map((r) => { const n = val(r); const good = points ? n > 0 : n < 0; return <div key={r.key} className="nx-cf-bar" data-tip={`Autocross ${signed(r.dAxS, 3)} s, endurance ${signed(r.dEnS, 3)} s a lap`}><span className="nx-cut">{leverLabel(r)}</span><span className="nx-cf-bt nx-cf-solo"><i className={good ? "nx-cf-fup" : "nx-cf-fdn"} style={{ left: 0, width: `${(100 * Math.abs(n)) / max}%` }} /></span><span className="nx-num">{signed(n, points ? 1 : 3)}</span></div>; })}
          </div>
          <p className="nx-q nx-s12">{points ? "Points" : "Autocross seconds"}, one change at a time.</p>
        </>
      ))}
    </Section>
  );
}
const leverLabel = (r: SensitivityRow) => { const t = r.label.replace(/−/g, "-").replace(/µ|μ/g, "grip").replace(/η/g, "efficiency").replace(/·/g, ",").replace(/²/g, "2"); return t.charAt(0).toUpperCase() + t.slice(1); };

function Telemetry({ lap }: { lap: LapResult }) {
  const t = lap.telemetry;
  const hues = ["tr-speed", "tr-aps", "tr-tps", "tr-brake", "tr-damper", "tr-rpm"] as const;
  const sum = t.timeInGearFrac.reduce((a, b) => a + b, 0) || 1;
  return (
    <Section title="The lap">
      <div className="nx-cf-gearbar" role="img" aria-label={t.timeInGearFrac.map((f, i) => `Gear ${i + 1} ${Math.round((100 * f) / sum)} percent`).join(", ")}>
        {t.timeInGearFrac.map((f, i) => ((100 * f) / sum < 0.5 ? null : <span key={i} style={{ width: `${(100 * f) / sum}%`, ["--g" as string]: `var(--nx-${hues[i % 6]})` }} data-tip={`Gear ${i + 1}, ${Math.round((100 * f) / sum)} % of the lap`}>{(100 * f) / sum > 8 ? i + 1 : ""}</span>))}
      </div>
      <Facts rows={[
        ["Engine speed", `${rpmText(t.avgRpm)} mean, ${rpmText(t.maxRpm)} most`],
        ["Shifts up", String(t.shiftCount)],
        ["Speed", `${num(t.vMinKph, 0)} to ${num(t.vMaxKph, 0)} km/h`],
        ["On throttle", `${num(t.pctOnThrottle * 100, 0)} %`],
        ["By power", `${num(t.pctPowerLimited * 100, 0)} %`],
        ["In corners", `${num(t.pctCornerLimited * 100, 0)} %`],
        ["Most", `${num(t.maxLatG, 2)} g across, ${num(t.maxBrakeG, 2)} braking, ${num(t.maxAccelG, 2)} pulling`],
        t.balanceMargin != null && ["Balance", Math.abs(t.balanceMargin) < 0.015 ? "Neutral" : t.balanceMargin > 0 ? `Loose by ${num(t.balanceMargin * 100, 1)} %` : `Pushes by ${num(-t.balanceMargin * 100, 1)} %`],
      ]} />
    </Section>
  );
}

/** Facts of a known car cannot be typed over: the model puts them back. They are shown as facts. */
function VehiclePane({ car }: { car: ReturnType<typeof carFor> }) {
  const hub = useHub();
  const cfd = useCfd();
  const v = car.vehicle;
  const [open, setOpen] = useStored("helios.next.fold.cfdcar", false);
  const set = (p: Partial<VehicleConfig>, say?: string) => {
    const was = cfd.state.vehicles?.[car.key] ?? cfd.state.vehicleConfig;
    cfd.setVehicleConfig({ ...v, ...p });
    if (say) hub.note.show({ text: say, action: { label: "Undo", run: () => cfd.setVehicleConfig({ ...was, name: car.key }) } });
  };
  const f = (label: string, k: keyof VehicleConfig, unit: string, o: { min?: number; max?: number; step?: number; why?: string | null } = {}) => (
    <div className="nx-cf-in" key={k}><span className="nx-cf-l nx-cut">{label}</span>{o.why ? <span className="nx-cf-fact nx-num" data-tip={o.why}>{num(Number(v[k]), 3).replace(/\.?0+$/, "")} {unit}</span> : <NumberField small label={label} unit={unit || undefined} value={v[k] as number} min={o.min} max={o.max} step={o.step} onCommit={(n) => n !== null && set({ [k]: n } as Partial<VehicleConfig>)} />}</div>
  );
  const fixed = car.known ? `A fact of ${car.key}. The file name says which car this is.` : null;
  const tire = v.tire;
  const fz = (v.massKg * G) / 4;
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const dir = safeGet("helios.cfd.teamDataDir");
  const importTir = async () => {
    setErr(null);
    try {
      const p = await openTextFile("tir");
      if (p) set({ tire: distillTir(p.contents, basename(p.path), tire?.scale ?? 0.7) }, `Tires from ${basename(p.path)}`);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  };
  const team = async (d?: string) => {
    setErr(null);
    setMsg(null);
    try {
      const at = d ?? (await openDirectory());
      if (!at) return;
      const td = await loadTeamData(at, v.name);
      const p: Partial<VehicleConfig> = {};
      const got: string[] = [];
      if (td.tire) { p.tire = { ...td.tire, scale: tire?.scale ?? td.tire.scale, scaleLong: tire?.scaleLong ?? td.tire.scaleLong }; got.push(`tires from ${td.tireFile}`); }
      if (td.aero) { p.claM2 = td.aero.claM2; p.cdaM2 = td.aero.cdaM2; if (Number.isFinite(td.aero.aeroFrontFrac) && v.roll) p.roll = { ...v.roll, aeroFrontFrac: td.aero.aeroFrontFrac }; got.push(`aero from ${td.aeroFile}`); }
      try { localStorage.setItem("helios.cfd.teamDataDir", at); } catch { /* it is only a convenience */ }
      if (got.length) set(p, `Took ${got.join(" and ")}`);
      setMsg(td.notes.length ? td.notes.join("; ") : got.length ? null : "Nothing usable was found there.");
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  };
  const gridOff = tire ? "The tire model sets it" : null;
  return (
    <Section title={<button type="button" className="nx-cf-fold" aria-expanded={open} onClick={() => setOpen(!open)}>Car</button>} command={<span className="nx-q">{car.known ? car.key : "Other car"}</span>}>
      {!open ? <Facts rows={[["Mass with driver", `${num(v.massKg, 0)} kg`], ["Downforce, drag", `${num(v.claM2, 2)}, ${num(v.cdaM2, 2)} m2`], ["Grip", tire ? tire.label : `${num(v.muLat, 2)} across, ${num(v.muLong, 2)} along`]]} /> : (
        <>
          {f("Mass with driver", "massKg", "kg", { min: 1, step: 1, why: fixed })}
          {f("Front weight", "weightDistFront", "", { min: 0, max: 1, step: 0.01 })}
          {f("CG height", "cgHeightM", "m", { min: 0.01, step: 0.005 })}
          {f("Wheelbase", "wheelbaseM", "m", { min: 0.1, step: 0.01 })}
          {f("Track", "trackWidthM", "m", { min: 0.1, step: 0.01 })}
          {f("Downforce, ClA", "claM2", "m2", { step: 0.05 })}
          {f("Drag, CdA", "cdaM2", "m2", { step: 0.01 })}
          {f("Air density", "airDensityKgM3", "kg/m3", { min: 0.1, step: 0.01 })}
          {f("Grip across", "muLat", "", { step: 0.01, why: gridOff })}
          {f("Grip along", "muLong", "", { step: 0.01, why: gridOff })}
          {f("Load sensitivity", "tireLoadSensitivity", "", { step: 0.01, why: gridOff })}
          {!tire && Number.isFinite(v.tireLoadSensitivity) && <p className="nx-q nx-s12">Loses {num(dropoffPctFromSens(v.tireLoadSensitivity), 1)} % of grip each time the load doubles.</p>}
          {f("Rolling resistance", "crr", "", { step: 0.005 })}
          {f("Driveline", "drivetrainEff", "", { min: 0.1, max: 1, step: 0.01 })}
          {f("Final drive", "finalDrive", "", { step: 0.05, why: fixed })}
          {f("Primary", "primaryReduction", "", { step: 0.001, why: fixed })}
          {f("Tire radius", "tireRadiusM", "m", { min: 0.01, step: 0.005, why: fixed })}
          <div className="nx-cf-in"><span className="nx-cf-l">Gears</span>{car.known ? <span className="nx-cf-fact nx-num" data-tip={fixed ?? undefined}>{v.gearRatios.map((g) => num(g, 3)).join(", ")}</span> : <span className="nx-cf-gearsin">{v.gearRatios.map((g, i) => <NumberField key={i} small width={58} label={`Gear ${i + 1}`} value={g} min={0.1} onCommit={(n) => n !== null && set({ gearRatios: v.gearRatios.map((x, j) => (j === i ? n : x)) })} />)}</span>}</div>
          {f("Shift at", "shiftRpm", "rpm", { step: 100 })}
          {f("Rev limit", "revLimitRpm", "rpm", { step: 100, why: fixed })}
          {f("Shift takes", "shiftTimeS", "s", { min: 0, step: 0.01 })}
          {v.roll && (["rsdFront", "hRollArmM", "rcFrontM", "rcRearM", "aeroFrontFrac"] as const).map((k) => <div className="nx-cf-in" key={k}><span className="nx-cf-l nx-cut">{{ rsdFront: "Roll stiffness, front", hRollArmM: "Roll arm", rcFrontM: "Roll center, front", rcRearM: "Roll center, rear", aeroFrontFrac: "Aero, front" }[k]}</span><NumberField small label={k} unit={/M$/.test(k) ? "m" : undefined} value={v.roll![k]} step={0.005} onCommit={(n) => n !== null && set({ roll: { ...v.roll!, [k]: n } })} /></div>)}
          <div className="nx-cf-tire">
            <span className="nx-b5">Tires</span>
            {tire ? <p className="nx-seltext">{tire.label} <span className="nx-q nx-num">{num(tirMuLat(tire, fz), 2)} across and {num(tirMuLong(tire, fz), 2)} along at rest</span></p> : <p className="nx-q">No tire model. The grip above is used.</p>}
            {tire && <TireChart tire={tire} fz={fz} />}
            {tire && <div className="nx-cf-three"><label>Scale across<NumberField small label="Scale across" value={tire.scale} min={0.1} max={2} step={0.005} onCommit={(n) => n !== null && set({ tire: { ...tire, scale: n } })} /></label><label>along<NumberField small label="Scale along" value={tire.scaleLong ?? tire.scale} min={0.1} max={2} step={0.005} onCommit={(n) => n !== null && set({ tire: { ...tire, scaleLong: n } })} /></label></div>}
            <div className="nx-actions"><Button small onClick={() => void importTir()}>{tire ? "Other .tir..." : "Tire model, .tir..."}</Button><Button small onClick={() => void team()}>Team data folder...</Button>{dir && <Command onClick={() => void team(dir)}>Again from {basename(dir)}</Command>}{tire && <Command onClick={() => { const { tire: _t, ...rest } = v; cfd.setVehicleConfig(rest as VehicleConfig); hub.note.show({ text: `Took ${tire.label} off`, action: { label: "Undo", run: () => cfd.setVehicleConfig({ ...rest, tire }) } }); }}>Remove</Command>}</div>
            {err && <p className="nx-danger nx-s12 nx-seltext" role="alert">{err}</p>}
            {msg && <p className="nx-q nx-s12 nx-seltext">{msg}</p>}
          </div>
          <Command onClick={() => set(vehiclePresetForKey(car.key), `${car.key} is as it came`)}>Back to {car.known ? car.key : "the usual car"}</Command>
        </>
      )}
    </Section>
  );
}
const safeGet = (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } };

function TireChart({ tire, fz }: { tire: NonNullable<VehicleConfig["tire"]>; fz: number }) {
  const xs = Array.from({ length: 48 }, (_, i) => 150 + i * 50);
  const lat = xs.map((x) => tirMuLat(tire, x));
  const lon = xs.map((x) => tirMuLong(tire, x));
  const lo = Math.min(...lat, ...lon);
  const hi = Math.max(...lat, ...lon);
  const X = (x: number) => 6 + ((x - 150) / 2350) * 288;
  const Y = (y: number) => 78 - ((y - lo) / (hi - lo || 1)) * 66;
  const line = (v: number[]) => v.map((y, i) => `${i ? "L" : "M"}${X(xs[i]!).toFixed(1)} ${Y(y).toFixed(1)}`).join("");
  return <svg viewBox="0 0 300 96" className="nx-cf-tirechart" role="img" aria-label="Grip against load on one tire"><line x1={X(fz)} x2={X(fz)} y1={6} y2={80} stroke="var(--nx-line2)" /><path d={line(lat)} fill="none" stroke="var(--nx-tr-lat)" strokeWidth={1.6} /><path d={line(lon)} fill="none" stroke="var(--nx-tr-aps)" strokeWidth={1.6} /><text x={6} y={93} className="nx-cf-axt">150 N</text><text x={294} y={93} textAnchor="end" className="nx-cf-axt">2,500 N a tire</text><text x={X(fz) + 4} y={14} className="nx-cf-axt">at rest</text></svg>;
}

function BaselinePane({ base }: { base: ReferenceBaseline }) {
  const hub = useHub();
  const cfd = useCfd();
  const [open, setOpen] = useStored("helios.next.fold.cfdbase", false);
  const put = (p: Partial<ReferenceBaseline>) => cfd.setReferenceBaseline({ ...base, ...p });
  const f = (label: string, k: keyof ReferenceBaseline, unit: string) => <div className="nx-cf-in" key={k}><span className="nx-cf-l nx-cut">{label}</span><NumberField small allowEmpty placeholder="none" label={label} unit={unit || undefined} value={base[k] ?? null} min={0} onCommit={(n) => put({ [k]: n } as Partial<ReferenceBaseline>)} /></div>;
  const is2026 = JSON.stringify(base) === JSON.stringify(REFERENCE_2026);
  return (
    <Section title={<button type="button" className="nx-cf-fold" aria-expanded={open} onClick={() => setOpen(!open)}>Best times of the field</button>} command={<span className="nx-q">{is2026 ? "2026" : base.enduranceTMin ? "Yours" : "Not set"}</span>}>
      {open && (
        <>
          {f("Acceleration", "accelTMin", "s")}{f("Autocross", "autocrossTMin", "s")}{f("Endurance lap", "enduranceTMin", "s")}{f("Least CO2 a lap", "co2MinPerLap", "kg")}{f("Most CO2 a lap", "co2MaxPerLap", "kg")}{f("Lowest factor", "effMin", "")}{f("Highest factor", "effMax", "")}
          <Command why={is2026 ? "They are 2026 already" : null} onClick={() => { const was = base; cfd.setReferenceBaseline(REFERENCE_2026); hub.note.show({ text: "Best times of 2026", action: { label: "Undo", run: () => cfd.setReferenceBaseline(was) } }); }}>Use 2026</Command>
          <p className="nx-q nx-s12">Points need these. Without one, that event has no points.</p>
        </>
      )}
    </Section>
  );
}
