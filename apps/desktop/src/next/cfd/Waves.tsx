/* Pressure on its way through the engine: the gas path above, crank angle down, one cursor through both. */
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { IconDots, IconPlayerPauseFilled, IconPlayerPlayFilled } from "@tabler/icons-react";
import { useCfd } from "../../modules/cfd/state/CfdContext";
import { useWaveCapture } from "../../modules/cfd/results/wave-viewer/useWaveCapture";
import { buildWaveFrameCsv } from "../../modules/cfd/lib/export/buildWaveCsv";
import { fileTimestamp, savePngFile, saveTextFile } from "../../modules/cfd/lib/export/io";
import { P_ATM } from "../../modules/cfd/results/wave-viewer/fields";
import type { PipeProfileArtifact, PvLoopArtifact, WaveCapturePacked } from "../../modules/cfd/state/types";
import { useModuleActive, useModuleKeys } from "../shell";
import { Button, Command, Empty, ErrorBlock, Facts, Icon, Inspector, LoadingRows, Popup, Section, Segmented, ToolButton, openMenu, plural, reducedMotion, tokens, useCanvas, useStored, useThemeTick, type MenuItem } from "../kit";
import { useHub } from "./hub";
import { getAt } from "../../modules/cfd/editor/lib/path-helpers";
import { gasPath, type SegId } from "./model/gaspath";
import { KINDS, cell, ductsFor, extent, frameAt, frameOrder, kindOf, lift, valveSpans, type Duct, type WaveKind } from "./model/waves";
import { metric, pointsOf, rpmText, series, valueAt, type Run } from "./model/runs";
import { boxes, css, diverging, heat, layout, niceTicks, type Box } from "./parts/draw";
import { Panes, linePath, num, range, type Trace } from "./parts/Panes";
import { PathStage, isDark } from "./parts/Path";
import { saved } from "./exports";
import { useFrame } from "./frame";
import { useRuns } from "./Curves";
import { CyclePanes, settledText } from "./Single";

type Mode = "map" | "pipes" | "pv" | "profile" | "cycles";
const MODES: readonly { id: Mode; label: string }[] = [{ id: "map", label: "Waves" }, { id: "pipes", label: "Every pipe" }, { id: "pv", label: "P V" }, { id: "profile", label: "Profiles" }, { id: "cycles", label: "Cycles" }];

/** Speeds of a run that have something saved. */
export function captured(run: Run | null): number[] {
  if (!run) return [];
  if (run.kind === "single-rpm") return run.summary?.captureDir ? [Math.round(run.params.rpm)] : [];
  return pointsOf(run).filter((p) => p.captureDir).map((p) => Math.round(p.rpm));
}

export function Waves() {
  const hub = useHub();
  const cfd = useCfd();
  const R = useRuns();
  const frame = useFrame();
  const active = useModuleActive();
  const run = R.run;
  const [mode, setMode] = useStored<Mode>("helios.next.cfd.wavemode", "map");
  const [kind, setKind] = useStored<WaveKind>("helios.next.cfd.wavekind", "pressure");
  const [cyl, setCyl] = useState(0);
  const [deg, setDeg] = useState(430);
  const [play, setPlay] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [want, setWant] = useState<number | null>(null);

  const rpms = useMemo(() => (run?.kind === "single-rpm" ? [Math.round(run.params.rpm)] : run ? pointsOf(run).map((p) => Math.round(p.rpm)) : []), [run]);
  const caps = useMemo(() => captured(run), [run]);
  const kept = run ? { waves: run.params.captureWaves, pv: run.params.capturePvLoops, profiles: run.params.capturePipeProfiles } : { waves: false, pv: false, profiles: false };
  const rpm = want !== null && rpms.includes(want) ? want : (caps.length ? caps.reduce((a, b) => (Math.abs(b - 8500) < Math.abs(a - 8500) ? b : a)) : (rpms[0] ?? null));
  const haveHere = rpm !== null && caps.includes(rpm);
  const load = run && haveHere && kept.waves && (mode === "map" || mode === "pipes");

  useEffect(() => { if (!active) setPlay(false); }, [active]);
  useEffect(() => setPlay(false), [run?.id, rpm, mode]);
  useEffect(() => {
    if (!play) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      setDeg((d) => (d + dt * 240 * speed) % 720);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [play, speed]);
  useModuleKeys({
    " ": () => { if (load) setPlay((p) => !p); else return false; },
    ArrowUp: [() => setDeg((d) => Math.max(0, d - 2)), { repeat: true }],
    ArrowDown: [() => setDeg((d) => Math.min(719, d + 2)), { repeat: true }],
    ArrowLeft: () => step(-1),
    ArrowRight: () => step(1),
    "Mod+Enter": () => void hub.run(),
  });
  const step = (d: number) => {
    const list = caps.length ? caps : rpms;
    const i = list.indexOf(rpm ?? -1);
    const n = list[Math.max(0, Math.min(list.length - 1, i + d))];
    if (n !== undefined) setWant(n);
  };

  const raw = run?.config ?? hub.open?.saved ?? null;
  const modeWhy = (m: Mode): string | null => (m === "map" || m === "pipes" ? (kept.waves ? null : "This run did not keep waves") : m === "pv" ? (kept.pv ? null : "This run did not keep P V loops") : m === "profile" ? (kept.profiles ? null : "This run did not keep pipe profiles") : null);
  const head = (
    <div className="nx-cf-wtop">
      <Segmented label="What was saved" items={MODES.map((m) => ({ ...m, why: modeWhy(m.id) }))} value={mode} onChange={setMode} />
      {run && <Popup small label="Run" value={run.id} options={[...R.runs].reverse().map((r) => ({ id: r.id, label: `${R.name(r)}${captured(r).length ? `, ${r.params.captureWaves ? "waves" : "loops"}` : ""}` }))} onChange={R.pick} />}
    </div>
  );
  const strip = run && rpms.length > 1 ? <SpeedStrip run={run} rpm={rpm} caps={caps} onPick={setWant} play={load ? play : null} onPlay={() => setPlay((p) => !p)} speed={speed} onSpeed={setSpeed} /> : load ? <div className="nx-cf-rpm"><PlayButtons play={play} onPlay={() => setPlay((p) => !p)} speed={speed} onSpeed={setSpeed} /></div> : undefined;

  const none = (body: JSX.Element) => frame.layout({ stage: <PathStage raw={raw} title={run ? R.name(run) : ""} readOnly="Inputs are changed in Curves or Inputs" />, body, side: <Inspector>{head}{run && rpm !== null && <PointFacts run={run} rpm={rpm} />}</Inspector>, strip });
  if (!run) return none(<Empty>This design has not been run.</Empty>);
  if (mode === "cycles") {
    const p = run.kind === "sweep" ? pointsOf(run).find((q) => Math.round(q.rpm) === rpm) : null;
    const cycles = run.kind === "single-rpm" ? run.cycles : (p?.cycles ?? []);
    return none(cycles.length ? <CyclePanes cycles={cycles} tol={run.params.convergenceTolImep} converged={run.kind === "single-rpm" ? (run.summary?.convergedCycle ?? null) : (p?.convergedCycle ?? null)} /> : <Empty note="Cycle history is the first thing dropped when this computer's store is full, and imported results may not have it.">The cycles of {rpm !== null ? `${rpmText(rpm)} rpm` : "this run"} are not kept.</Empty>);
  }
  const why = modeWhy(mode);
  if (why) return none(<Empty action={<div className="nx-actions"><Button why={hub.runWhy} onClick={() => { hub.setPrefs({ waves: true, pv: true, profiles: true }); void hub.run(); }}>Run again and keep them</Button></div>} note="Waves are large: a speed can take tens of megabytes.">{why}.</Empty>);
  if (rpm === null || !haveHere) return none(<Empty>{caps.length ? `Nothing was saved at ${rpm !== null ? rpmText(rpm) : "that speed"}.` : "Not stored on this computer."}</Empty>);
  if (mode === "pv") return none(<Pv run={run} rpm={rpm} />);
  if (mode === "profile") return none(<Profiles run={run} rpm={rpm} />);
  return <WaveBody key={`${run.id}:${rpm}`} {...{ run, rpm, raw, kind, setKind, cyl, setCyl, deg, setDeg, play, head, strip, mode, caps, refRun: R.ref, name: R.name(run) }} cfdBridge={cfd.bridge} />;
}

/** What the run says about this speed, beside whatever was saved of it. */
function PointFacts({ run, rpm }: { run: Run; rpm: number }) {
  const p = run.kind === "sweep" ? pointsOf(run).find((q) => Math.round(q.rpm) === rpm) : null;
  const c = p?.lastCycle ?? (run.kind === "single-rpm" ? run.cycles[run.cycles.length - 1] : null);
  if (!c) return null;
  const cov = run.kind === "single-rpm" ? settledText(run) : null;
  const conv = p ? p.convergedCycle : run.kind === "single-rpm" ? (run.summary?.convergedCycle ?? -1) : -1;
  return (
    <Section title={`${rpmText(rpm)} rpm`}>
      <Facts rows={[
        ["Torque", `${num(c.brakeTorqueNm, 2)} Nm at the crank`],
        ["Power", `${num(c.brakePowerKW, 2)} kW`],
        ["VE", `${num(c.veAtm * 100, 1)} %`],
        ["IMEP, BMEP", `${num(c.imepBar, 3)}, ${num(c.bmepBar, 3)} bar`],
        ["Exhaust gas", `${num(c.egtMean, 0)} K`],
        ["Residual gas", `${num(c.fResidual * 100, 1)} %`],
        c.knockIntegral !== undefined && ["Knock", num(c.knockIntegral, 3)],
        ["Air a cycle", `${num(c.intakeMassPerCycleG, 3)} g`],
        ["Settled", conv >= 0 ? `at cycle ${conv}` : "not by the last cycle"],
        cov !== null && ["IMEP varies", cov],
      ]} />
    </Section>
  );
}

function WaveBody({ run, rpm, raw, kind, setKind, cyl, setCyl, deg, setDeg, play, head, strip, mode, refRun, name, cfdBridge }: {
  run: Run; rpm: number; raw: ReturnType<typeof useHub>["open"] extends null ? never : Record<string, unknown> | null; kind: WaveKind; setKind: (k: WaveKind) => void; cyl: number; setCyl: (n: number) => void; deg: number; setDeg: (n: number) => void; play: boolean; head: JSX.Element; strip: JSX.Element | undefined; mode: Mode; caps: number[]; refRun: Run | null; name: string; cfdBridge: ReturnType<typeof useCfd>["bridge"];
}) {
  const hub = useHub();
  const frame = useFrame();
  const { state, data, error } = useWaveCapture(cfdBridge, run.id, run.kind, rpm);
  const K = kindOf(kind);
  const ambient = Number(raw ? (getAt(raw, "p_ambient") ?? P_ATM) : P_ATM);
  const path = useMemo(() => gasPath(raw), [raw]);
  const c = data ? Math.min(cyl, data.manifest.nCylinders - 1) : 0;
  const ducts = useMemo(() => (data ? ductsFor(data, c) : []), [data, c]);
  const allDucts = useMemo(() => (data ? Array.from({ length: data.manifest.nCylinders }, (_, i) => ductsFor(data, i)).flat() : []), [data]);
  const span = useMemo(() => (data ? extent(data, allDucts, kind, ambient) : { lo: 0, hi: 1 }), [data, allDucts, kind, ambient]);
  const order = useMemo(() => (data ? frameOrder(data, c, raw) : null), [data, c, raw]);
  const tick = useThemeTick();
  const lut = useMemo(() => (K.diverging ? diverging(isDark()) : heat(isDark())), [K.diverging, tick]);
  const valves = useMemo(() => valveSpans(raw), [raw]);
  const f = order ? frameAt(order, deg) : 0;
  const norm = useCallback((v: number) => (v - span.lo) / (span.hi - span.lo || 1), [span]);

  const field = useMemo(() => {
    if (!data) return null;
    return (x: number, B: Box[]): string | null => {
      for (const d of ducts) {
        const b = B.find((q) => q.id === d.seg);
        if (b && x >= b.x0 && x <= b.x1) return css(lut, norm(cell(data, d, f, (x - b.x0) / (b.x1 - b.x0 || 1), kind, ambient)));
      }
      return null;
    };
  }, [data, ducts, f, kind, ambient, lut, norm]);
  const pCyl = data ? (data.cylArr[c]![1]![f]! - ambient) / 1000 : 0;
  const cylinder = useMemo(() => ({ deg, color: data && kind === "pressure" ? css(lut, norm(Math.max(span.lo, Math.min(span.hi, pCyl)))) : null, intakeLift: lift(valves.intake, deg), exhaustLift: lift(valves.exhaust, deg) }), [deg, data, kind, lut, norm, pCyl, span, valves]);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const png = async () => {
    const cv = canvasRef.current;
    const blob = cv ? await new Promise<Blob | null>((r) => cv.toBlob(r, "image/png")) : null;
    if (!blob) throw new Error("No picture could be taken");
    return savePngFile(`cfd-waves-${rpm}rpm-${fileTimestamp()}`, new Uint8Array(await blob.arrayBuffer()));
  };
  const menu = (): MenuItem[] => [
    { label: "Picture of the map...", why: data ? null : "Reading", run: () => void saved(hub.note.show, png) },
    { label: "This crank angle, CSV...", why: data ? null : "Reading", run: () => data && void saved(hub.note.show, () => saveTextFile(`cfd-waves-${rpm}rpm-${Math.round(deg)}deg`, "csv", buildWaveFrameCsv(data, f))) },
  ];

  const ends = data ? { intake: ducts.find((d) => d.seg === "runner"), exhaust: ducts.find((d) => d.seg === "primary"), plenum: ducts.find((d) => d.seg === "plenum"), collector: ducts.find((d) => d.seg === "collector") } : null;
  const val = (d: Duct | undefined, u: number, frameIdx = f) => (data && d ? cell(data, d, frameIdx, u, kind, ambient) : null);
  const ivc = order && valves.intake ? frameAt(order, valves.intake.close % 720) : null;
  const big = ivc !== null ? val(ends?.intake, 1, ivc) : null;
  const fmt = (v: number | null) => (v === null ? "" : `${kind === "pressure" || kind === "velocity" ? (v > 0 ? "+" : "") : ""}${num(v, K.digits)} ${K.unit}`);

  const side = (
    <Inspector>
      {head}
      <div className="nx-cf-h nx-cf-pt2">
        <h2 className="nx-h-obj nx-num">{rpmText(rpm)} rpm</h2>
        <Popup<WaveKind> small label="Quantity" value={kind} options={KINDS.map((k) => ({ id: k.id, label: k.label }))} onChange={setKind} />
        <ToolButton icon={IconDots} label="Save" menu onClick={(e) => openMenu(e.currentTarget, menu(), { align: "end" })} />
      </div>
      {data && (
        <>
          {big !== null && mode === "map" && <div className="nx-cf-big nx-num">{fmt(big).replace(` ${K.unit}`, "")}<i>{K.unit} at intake closing</i></div>}
          <dl className="nx-cf-rd">
            <dt><i style={{ background: "var(--nx-tr-speed)" }} />Intake port</dt><dd className="nx-num">{fmt(val(ends?.intake, 1))}</dd>
            <dt><i style={{ background: "var(--nx-tr-rpm)" }} />Exhaust port</dt><dd className="nx-num">{fmt(val(ends?.exhaust, 0))}</dd>
            {kind === "pressure" && <><dt><i />Cylinder</dt><dd className="nx-num">{fmt(pCyl)}</dd></>}
            <dt><i />Plenum</dt><dd className="nx-num">{fmt(val(ends?.plenum, 0.5))}</dd>
            <dt><i />Collector</dt><dd className="nx-num">{fmt(val(ends?.collector, 0.5))}</dd>
          </dl>
          <div className="nx-cf-setrow"><span className="nx-q">Cylinder</span><Segmented label="Cylinder" items={Array.from({ length: data.manifest.nCylinders }, (_, i) => ({ id: String(i), label: String(i + 1) }))} value={String(c)} onChange={(v) => setCyl(Number(v))} /></div>
          {mode === "map" && order && <PortTraces {...{ data, order, ducts, kind, ambient, deg, setDeg, valves }} unit={K.unit} />}
          <div className="nx-cf-key nx-num"><span>{num(span.lo, K.digits)}</span><KeyBar lut={lut} /><span>{K.diverging ? "+" : ""}{num(span.hi, K.digits)} {K.unit}</span></div>
          <p className="nx-q nx-s12">{kind === "pressure" ? "Above or below the air outside." : kind === "velocity" || kind === "mach" ? "Orange flows toward the tail." : "One scale for every pipe."}{data.manifest.incomplete ? " The last cycle was cut short." : ""}</p>
        </>
      )}
    </Inspector>
  );
  const body = state === "loading" ? (
    <LoadingRows label={`Reading the waves at ${rpmText(rpm)} rpm`} />
  ) : state === "error" || !data || !order ? (
    <ErrorBlock detail={error}>Not stored on this computer. The saved waves of this speed may have been cleared.</ErrorBlock>
  ) : mode === "pipes" ? (
    <EveryPipe {...{ data, raw, kind, ambient, lut, norm, deg, setDeg }} onCanvas={(el) => { canvasRef.current = el; }} />
  ) : (
    <WaveMap {...{ data, order, ducts, path, kind, ambient, lut, norm, deg, setDeg, valves }} live={!play} onCanvas={(el) => { canvasRef.current = el; }} />
  );
  return frame.layout({
    stage: <PathStage raw={raw} title={`${name} as it ran`} sub={run.config ? undefined : "Drawn from the file as it is now."} field={field} cylinder={cylinder} readOnly="Inputs are changed in Curves or Inputs" deps={[f, lut]} />,
    body, side, strip, className: "nx-cf-waves",
  });
}

function KeyBar({ lut }: { lut: Uint8ClampedArray }) {
  const { ref } = useCanvas((g, w, h) => {
    for (let x = 0; x < w; x++) { g.fillStyle = css(lut, x / (w - 1)); g.fillRect(x, 0, 1.5, h); }
  }, [lut]);
  return <canvas ref={ref} className="nx-cf-keybar" aria-hidden />;
}

const toDeg = (e: PointerEvent, el: HTMLElement) => { const r = el.getBoundingClientRect(); return Math.max(0, Math.min(719.9, ((e.clientY - r.top) / r.height) * 720)); };
function useDegDrag(setDeg: (n: number) => void) {
  const on = useRef(false);
  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) => { if (e.button !== 0) return; on.current = true; e.currentTarget.setPointerCapture(e.pointerId); setDeg(toDeg(e, e.currentTarget)); },
    onPointerMove: (e: PointerEvent<HTMLElement>) => { if (on.current) setDeg(toDeg(e, e.currentTarget)); },
    onPointerUp: () => { on.current = false; },
    onPointerCancel: () => { on.current = false; },
  };
}

/** Along the path, down the crank. Drawn once into a bitmap, so the cursor costs nothing. */
function WaveMap({ data, order, ducts, path, kind, ambient, lut, norm, deg, setDeg, valves, onCanvas }: { data: WaveCapturePacked; order: { deg: Float32Array; frame: Int32Array }; ducts: readonly Duct[]; path: ReturnType<typeof gasPath>; kind: WaveKind; ambient: number; lut: Uint8ClampedArray; norm: (v: number) => number; deg: number; setDeg: (n: number) => void; valves: ReturnType<typeof valveSpans>; live: boolean; onCanvas: (el: HTMLCanvasElement | null) => void }) {
  const drag = useDegDrag(setDeg);
  const map = useRef<{ key: string; cv: HTMLCanvasElement } | null>(null);
  const { ref } = useCanvas((g, w, h) => {
    if (!path) return;
    const L = layout([path], w, h, { room: 112 });
    const B = boxes(path, L);
    const seg = (id: SegId) => B.find((b) => b.id === id);
    const t = tokens(g.canvas, ["line2", "ink", "glyph", "tr-speed", "tr-rpm"]);
    const key = `${w}x${h}`;
    const cols = Math.ceil(w / 2);
    const rows = 360;
    {
      const cv = document.createElement("canvas");
      cv.width = cols;
      cv.height = rows;
      const x = cv.getContext("2d")!;
      const im = x.createImageData(cols, rows);
      const spots: ({ d: Duct; u: number } | null)[] = [];
      for (let cI = 0; cI < cols; cI++) {
        const px = cI * 2 + 1;
        let hit: { d: Duct; u: number } | null = null;
        for (const d of ducts) { const b = seg(d.seg); if (b && px >= b.x0 && px <= b.x1) hit = { d, u: (px - b.x0) / (b.x1 - b.x0 || 1) }; }
        spots.push(hit);
      }
      for (let r = 0; r < rows; r++) {
        const f = frameAt(order, r * 2);
        for (let cI = 0; cI < cols; cI++) {
          const s = spots[cI];
          if (!s) continue;
          const i = Math.max(0, Math.min(255, Math.round(norm(cell(data, s.d, f, s.u, kind, ambient)) * 255))) * 3;
          const o = (r * cols + cI) * 4;
          im.data[o] = lut[i]!;
          im.data[o + 1] = lut[i + 1]!;
          im.data[o + 2] = lut[i + 2]!;
          im.data[o + 3] = 255;
        }
      }
      x.putImageData(im, 0, 0);
      map.current = { key, cv };
    }
    g.imageSmoothingEnabled = true;
    g.drawImage(map.current!.cv, 0, 0, cols * 2, h);
    g.strokeStyle = t.line2;
    g.lineWidth = 1;
    for (const d of ducts) { const b = seg(d.seg)!; for (const px of [b.x0, b.x1]) { g.beginPath(); g.moveTo(Math.round(px) + 0.5, 0); g.lineTo(Math.round(px) + 0.5, h); g.stroke(); } }
    // Piston and valves in the gap where the cylinder is.
    const y = (a: number) => (a / 720) * h;
    const span = (s: { open: number; close: number } | null, px: number, color: string) => {
      if (!s) return;
      g.fillStyle = color;
      const a = ((s.open % 720) + 720) % 720;
      const b = ((s.close % 720) + 720) % 720;
      if (a < b) g.fillRect(px, y(a), 6, y(b) - y(a));
      else { g.fillRect(px, y(a), 6, h - y(a)); g.fillRect(px, 0, 6, y(b)); }
    };
    span(valves.intake, L.xc, t["tr-speed"]);
    span(valves.exhaust, L.xc + L.cw - 6, t["tr-rpm"]);
    g.strokeStyle = t.glyph;
    g.lineWidth = 1.2;
    g.beginPath();
    for (let a = 0; a <= 720; a += 4) { const px = L.xc + 12 + ((1 - Math.cos((a * Math.PI) / 180)) / 2) * (L.cw - 24); g[a ? "lineTo" : "moveTo"](px, y(a)); }
    g.stroke();
  }, [data, order, ducts, path, kind, ambient, lut, norm, valves]);
  useEffect(() => { onCanvas(ref.current); return () => onCanvas(null); }, [ref, onCanvas]);
  if (!path) return <Empty>This design cannot be drawn, so its waves have no place to stand.</Empty>;
  return (
    <div className="nx-cf-map" role="slider" tabIndex={0} aria-label="Crank angle" aria-orientation="vertical" aria-valuemin={0} aria-valuemax={720} aria-valuenow={Math.round(deg)} aria-valuetext={`${Math.round(deg)} degrees`} {...drag}
      onKeyDown={(e) => { const s = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0; if (!s) return; e.preventDefault(); e.stopPropagation(); setDeg(Math.max(0, Math.min(719.9, deg + s * (e.shiftKey ? 20 : 2)))); }}>
      <canvas ref={ref} className="nx-cf-fill" aria-hidden />
      {[0, 180, 360, 540].map((a) => (Math.abs(a - deg) < 24 ? null : <span key={a} className="nx-cf-degm nx-num" style={{ top: `${(a / 720) * 100}%` }}>{a}{a === 0 ? " deg" : ""}</span>))}
      <i className="nx-cf-line" style={{ top: `${(deg / 720) * 100}%` }} />
      <b className="nx-cf-deg nx-num" style={{ top: `${(deg / 720) * 100}%` }}>{Math.round(deg)} deg</b>
    </div>
  );
}

/** The two ports against crank angle, the same way down as the map. */
function PortTraces({ data, order, ducts, kind, ambient, deg, setDeg, valves, unit }: { data: WaveCapturePacked; order: { deg: Float32Array; frame: Int32Array }; ducts: readonly Duct[]; kind: WaveKind; ambient: number; deg: number; setDeg: (n: number) => void; valves: ReturnType<typeof valveSpans>; unit: string }) {
  const drag = useDegDrag(setDeg);
  const run = ducts.find((d) => d.seg === "runner");
  const prim = ducts.find((d) => d.seg === "primary");
  const pts = useMemo(() => {
    const mk = (d: Duct | undefined, u: number) => (d ? Array.from({ length: 241 }, (_, i) => { const a = i * 3; return { x: a, y: cell(data, d, frameAt(order, a), u, kind, ambient) }; }) : []);
    return { i: mk(run, 1), e: mk(prim, 0) };
  }, [data, order, run, prim, kind, ambient]);
  const { ref } = useCanvas((g, w, h) => {
    const t = tokens(g.canvas, ["tr-speed", "tr-rpm", "line", "ink2", "line2", "font"]);
    const [lo, hi] = range([pts.i, pts.e], true);
    const X = (v: number) => 10 + ((v - lo) / (hi - lo)) * (w - 20);
    const Y = (a: number) => (a / 720) * h;
    const shade = (s: { open: number; close: number } | null, c: string) => { if (!s) return; g.globalAlpha = 0.13; g.fillStyle = c; const a = s.open % 720; const b = s.close % 720; if (a < b) g.fillRect(0, Y(a), w, Y(b) - Y(a)); else { g.fillRect(0, Y(a), w, h - Y(a)); g.fillRect(0, 0, w, Y(b)); } g.globalAlpha = 1; };
    shade(valves.exhaust, t["tr-rpm"]);
    shade(valves.intake, t["tr-speed"]);
    g.font = `500 10px ${getComputedStyle(g.canvas).fontFamily}`;
    g.fillStyle = t.ink2;
    g.strokeStyle = t.line2;
    for (const v of niceTicks(lo, hi, 3)) { g.beginPath(); g.moveTo(X(v), 16); g.lineTo(X(v), h); g.stroke(); const s = `${v > 0 && lo < 0 ? "+" : ""}${num(v, Math.abs(hi - lo) < 4 ? 1 : 0)}`; const m = g.measureText(s).width; g.fillText(s, Math.max(2, Math.min(w - m - 2, X(v) - m / 2)), 11); }
    for (const [p, c] of [[pts.i, t["tr-speed"]], [pts.e, t["tr-rpm"]]] as const) { g.strokeStyle = c; g.lineWidth = 1.75; g.beginPath(); p.forEach((q, i) => g[i ? "lineTo" : "moveTo"](X(q.y), Y(q.x))); g.stroke(); }
  }, [pts, valves]);
  return (
    <div className="nx-cf-tr" {...drag} aria-hidden>
      <canvas ref={ref} className="nx-cf-fill" />
      <i className="nx-cf-line" style={{ top: `${(deg / 720) * 100}%` }} />
      <span className="nx-cf-trunit nx-q">{unit}</span>
    </div>
  );
}

/** All recorded pipes, each its own map, one crank cursor. */
function EveryPipe({ data, raw, kind, ambient, lut, norm, deg, setDeg, onCanvas }: { data: WaveCapturePacked; raw: Record<string, unknown> | null; kind: WaveKind; ambient: number; lut: Uint8ClampedArray; norm: (v: number) => number; deg: number; setDeg: (n: number) => void; onCanvas: (el: HTMLCanvasElement | null) => void }) {
  const order = useMemo(() => frameOrder(data, 0, raw), [data, raw]);
  return (
    <div className="nx-cf-everypipe nx-scroll">
      {data.manifest.pipes.map((p, i) => <PipeTile key={p.label} {...{ data, order, kind, ambient, lut, norm, deg, setDeg }} pipe={i} onCanvas={i === 0 ? onCanvas : undefined} />)}
      <p className="nx-q nx-s12">Crank angle of cylinder 1, down. Each pipe from the plenum side to the tail, left to right.</p>
    </div>
  );
}
function PipeTile({ data, order, pipe, kind, ambient, lut, norm, deg, setDeg, onCanvas }: { data: WaveCapturePacked; order: { deg: Float32Array; frame: Int32Array }; pipe: number; kind: WaveKind; ambient: number; lut: Uint8ClampedArray; norm: (v: number) => number; deg: number; setDeg: (n: number) => void; onCanvas?: (el: HTMLCanvasElement | null) => void }) {
  const drag = useDegDrag(setDeg);
  const meta = data.manifest.pipes[pipe]!;
  const d: Duct = { seg: "runner", pipe, nCells: meta.nCells };
  const { ref } = useCanvas((g, w, h) => {
    const cv = document.createElement("canvas");
    cv.width = meta.nCells;
    cv.height = 240;
    const x = cv.getContext("2d")!;
    const im = x.createImageData(meta.nCells, 240);
    for (let r = 0; r < 240; r++) {
      const f = frameAt(order, r * 3);
      for (let c = 0; c < meta.nCells; c++) {
        const i = Math.max(0, Math.min(255, Math.round(norm(cell(data, d, f, (c + 0.5) / meta.nCells, kind, ambient)) * 255))) * 3;
        const o = (r * meta.nCells + c) * 4;
        im.data[o] = lut[i]!; im.data[o + 1] = lut[i + 1]!; im.data[o + 2] = lut[i + 2]!; im.data[o + 3] = 255;
      }
    }
    x.putImageData(im, 0, 0);
    g.imageSmoothingEnabled = true;
    g.drawImage(cv, 0, 0, w, h);
  }, [data, order, pipe, kind, ambient, lut, norm]);
  useEffect(() => { onCanvas?.(ref.current); return () => onCanvas?.(null); }, [ref, onCanvas]);
  const name = meta.label.replace(/_/g, " ").replace(/^./, (s) => s.toUpperCase());
  return (
    <figure className="nx-cf-ptile">
      <div className="nx-cf-ptilepic" {...drag}><canvas ref={ref} className="nx-cf-fill" role="img" aria-label={name} /><i className="nx-cf-line" style={{ top: `${(deg / 720) * 100}%` }} /></div>
      <div className="nx-cf-ptcap"><span className="nx-b5">{name}</span><span className="nx-q nx-num">{num(meta.lengthM * 1000, 0)} mm</span></div>
    </figure>
  );
}

function PlayButtons({ play, onPlay, speed, onSpeed }: { play: boolean; onPlay: () => void; speed: number; onSpeed: (n: number) => void }) {
  return (
    <div className="nx-cf-tp">
      <button type="button" className="nx-cf-play" aria-label={play ? "Pause" : "Play"} data-tip={play ? "Pause" : "Play"} data-chord=" " onClick={onPlay}><Icon as={play ? IconPlayerPauseFilled : IconPlayerPlayFilled} /></button>
      <Command aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, [0.25, 0.5, 1, 2, 4].map((s) => ({ label: `${s}x`, checked: s === speed, run: () => onSpeed(s) })))}>{speed}x</Command>
      {reducedMotion() && <span className="nx-sr">Motion is reduced</span>}
    </div>
  );
}

/** Torque against speed as the strip: drag to another speed. Filled dots have something saved. */
function SpeedStrip({ run, rpm, caps, onPick, play, onPlay, speed, onSpeed }: { run: Run; rpm: number | null; caps: number[]; onPick: (n: number) => void; play: boolean | null; onPlay: () => void; speed: number; onSpeed: (n: number) => void }) {
  const pts = useMemo(() => series(pointsOf(run), metric("tq"), "brake"), [run]);
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useEffect(() => { const el = box.current; if (!el) return; const ro = new ResizeObserver(() => setW(el.clientWidth)); ro.observe(el); setW(el.clientWidth); return () => ro.disconnect(); }, []);
  const lo = pts[0]?.x ?? 0;
  const hi = pts[pts.length - 1]?.x ?? 1;
  const [ylo, yhi] = range([pts]);
  const H = 76;
  const x = (v: number) => 24 + ((v - lo) / (hi - lo || 1)) * (w - 64);
  const y = (v: number) => 62 - ((v - ylo) / (yhi - ylo)) * 44;
  const on = useRef(false);
  const list = caps.length ? caps : pts.map((p) => p.x);
  const pick = (e: PointerEvent) => { const r = box.current!.getBoundingClientRect(); const v = lo + ((e.clientX - r.left - 24) / (w - 64 || 1)) * (hi - lo); const n = list.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a), list[0]!); if (n !== rpm) onPick(n); };
  const at = rpm !== null ? valueAt(pts, rpm) : null;
  return (
    <div className="nx-cf-rpm">
      {play !== null ? <PlayButtons play={play} onPlay={onPlay} speed={speed} onSpeed={onSpeed} /> : <div className="nx-cf-tp nx-q nx-s12">{plural(caps.length, "speed")} saved</div>}
      <div ref={box} className="nx-cf-rpmplot" role="slider" tabIndex={0} aria-label="Speed" aria-valuemin={lo} aria-valuemax={hi} aria-valuenow={rpm ?? lo} aria-valuetext={rpm !== null ? `${rpmText(rpm)} rpm` : ""}
        onPointerDown={(e) => { if (e.button !== 0) return; on.current = true; e.currentTarget.setPointerCapture(e.pointerId); pick(e); }} onPointerMove={(e) => on.current && pick(e)} onPointerUp={() => { on.current = false; }}
        onKeyDown={(e) => { const s = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0; if (!s) return; e.preventDefault(); e.stopPropagation(); const i = list.indexOf(rpm ?? -1); const n = list[Math.max(0, Math.min(list.length - 1, i + s))]; if (n !== undefined) onPick(n); }}>
        {w > 0 && (
          <svg width={w} height={H + 18} aria-hidden>
            <path d={linePath(pts, x, y)} fill="none" style={{ stroke: "var(--nx-tr-rpm)" }} strokeWidth={1.75} strokeLinejoin="round" />
            {caps.map((c) => { const v = valueAt(pts, c); return v === null ? null : <circle key={c} cx={x(c)} cy={y(v)} r={2.6} style={{ fill: "var(--nx-tr-rpm)" }} />; })}
            {niceTicks(lo, hi, Math.max(3, Math.floor(w / 90))).map((t) => <text key={t} x={x(t)} y={H + 12} textAnchor="middle" className="nx-cf-axt">{num(t, 0)}</text>)}
            {rpm !== null && <line x1={x(rpm)} x2={x(rpm)} y1={4} y2={H} style={{ stroke: "var(--nx-ink)" }} />}
            {rpm !== null && at !== null && <circle cx={x(rpm)} cy={y(at)} r={4.5} style={{ fill: "var(--nx-tr-rpm)", stroke: "var(--nx-insp)" }} strokeWidth={2} />}
          </svg>
        )}
        {rpm !== null && w > 0 && <span className="nx-cf-rpmtag nx-num" style={{ left: Math.max(60, Math.min(w - 60, x(rpm) + 64)) }}>{at !== null && <b>{num(at, 1)} Nm</b>} at {rpmText(rpm)}</span>}
      </div>
    </div>
  );
}

/* ---------- saved loops and profiles ---------- */

function useCapture<T>(run: Run, rpm: number, file: "pv.json" | "profiles.json"): { data: T | null; error: string | null; busy: boolean; again: () => void } {
  const { bridge } = useCfd();
  const [s, setS] = useState<{ key: string; data: T | null; error: string | null }>({ key: "", data: null, error: null });
  const [n, setN] = useState(0);
  const key = `${run.id}:${rpm}:${file}:${n}`;
  useEffect(() => {
    let off = false;
    bridge.loadCapture(run.id, run.kind, rpm, file).then((d) => !off && setS({ key, data: d as T, error: null })).catch((e) => !off && setS({ key, data: null, error: e instanceof Error ? e.message : String(e) }));
    return () => { off = true; };
  }, [bridge, run.id, run.kind, rpm, file, key]);
  return { data: s.key === key ? s.data : null, error: s.key === key ? s.error : null, busy: s.key !== key, again: () => setN((x) => x + 1) };
}
const DEGS = [0, 180, 360, 540, 720] as const;
const CYL_HUES = ["tr-speed", "tr-rpm", "tr-aps", "tr-brake", "tr-damper", "tr-tps", "tr-oil", "tr-lat"] as const;

function Pv({ run, rpm }: { run: Run; rpm: number }) {
  const c = useCapture<PvLoopArtifact>(run, rpm, "pv.json");
  const [log, setLog] = useStored("helios.next.cfd.pvlog", false);
  const [x, setX] = useState<number | null>(null);
  const loops = useMemo(() => (c.data?.cylinders ?? []).map((s) => s.filter((p) => Number.isFinite(p.pressure) && p.volume > 0)), [c.data]);
  const traces = useMemo((): Trace[] => {
    const by = loops.map((s) => [...s].sort((a, b) => a.thetaLocalDeg - b.thetaLocalDeg));
    const ex = (get: (p: (typeof by)[number][number]) => number) => by.slice(1).map((s, i) => ({ id: String(i), label: `Cylinder ${i + 2}`, hue: CYL_HUES[i + 1]!, pts: thin(s.map((p) => ({ x: p.thetaLocalDeg, y: get(p) }))) }));
    const main = (get: (p: (typeof by)[number][number]) => number) => thin((by[0] ?? []).map((p) => ({ x: p.thetaLocalDeg, y: get(p) })));
    return [
      { id: "p", label: "Pressure", unit: "bar", digits: 1, hue: CYL_HUES[0], pts: main((p) => p.pressure / 1e5), extra: ex((p) => p.pressure / 1e5), weight: 4 },
      { id: "t", label: "Gas", unit: "K", digits: 0, hue: CYL_HUES[0], pts: main((p) => p.temperature), extra: ex((p) => p.temperature), weight: 2 },
      { id: "x", label: "Burned", unit: "%", digits: 0, hue: CYL_HUES[0], pts: main((p) => p.xB * 100), extra: ex((p) => p.xB * 100), rest: "none", weight: 2 },
    ];
  }, [loops]);
  if (c.busy) return <LoadingRows label="Reading the P V loops" />;
  if (c.error || !loops.length) return <ErrorBlock detail={c.error} onRetry={c.again}>Not stored on this computer. The P V loops of this speed may have been cleared.</ErrorBlock>;
  return (
    <div className="nx-cf-two">
      <div className="nx-cf-chart">
        <div className="nx-cf-charth"><span className="nx-b6">Pressure and volume</span><span className="nx-cf-leg">{loops.map((_, i) => <span key={i}><i style={{ background: `var(--nx-${CYL_HUES[i % 8]})` }} />{i + 1}</span>)}</span><Command onClick={() => setLog(!log)}>{log ? "Linear" : "Log"}</Command></div>
        <PvChart loops={loops} log={log} />
      </div>
      <Panes label="Against crank angle" traces={traces} lo={0} hi={720} xTicks={DEGS} xLabel="deg after firing" tag={(v) => `${Math.round(v)} deg`} cursor={x} onCursor={setX} />
    </div>
  );
}
const thin = <T,>(a: T[], n = 360): T[] => { const k = Math.max(1, Math.floor(a.length / n)); return k === 1 ? a : a.filter((_, i) => i % k === 0 || i === a.length - 1); };

function PvChart({ loops, log }: { loops: readonly { volume: number; pressure: number }[][]; log: boolean }) {
  const { ref } = useCanvas((g, w, h) => {
    const names = ["line", "line2", "ink2", ...CYL_HUES] as const;
    const t = tokens(g.canvas, names);
    const all = loops.flat();
    const vx = (v: number) => (log ? Math.log10(v * 1e6) : v * 1e6);
    const py = (p: number) => (log ? Math.log10(Math.max(1e-3, p / 1e5)) : p / 1e5);
    const xs = all.map((p) => vx(p.volume));
    const ys = all.map((p) => py(p.pressure));
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = log ? Math.min(...ys) : 0, y1 = Math.max(...ys) * (log ? 1 : 1.06);
    const X = (v: number) => 44 + ((v - x0) / (x1 - x0 || 1)) * (w - 60);
    const Y = (v: number) => h - 28 - ((v - y0) / (y1 - y0 || 1)) * (h - 44);
    g.font = `400 10px ${getComputedStyle(g.canvas).fontFamily}`;
    g.lineWidth = 1;
    const lab = (v: number, axis: "x" | "y") => num(log ? 10 ** v : v, log && 10 ** v < 1 ? 1 : 0) + (axis === "x" ? "" : "");
    for (const v of niceTicks(y0, y1, 5)) { g.strokeStyle = t.line; g.beginPath(); g.moveTo(44, Y(v)); g.lineTo(w - 16, Y(v)); g.stroke(); g.fillStyle = t.ink2; const s = lab(v, "y"); g.fillText(s, 38 - g.measureText(s).width, Y(v) + 3.5); }
    for (const v of niceTicks(x0, x1, 5)) { g.strokeStyle = t.line; g.beginPath(); g.moveTo(X(v), 16); g.lineTo(X(v), h - 28); g.stroke(); g.fillStyle = t.ink2; const s = lab(v, "x"); g.fillText(s, X(v) - g.measureText(s).width / 2, h - 14); }
    g.fillText("bar", 8, 12);
    g.fillText("cc", w - 26, h - 2);
    loops.forEach((l, i) => { g.strokeStyle = t[CYL_HUES[i % 8]!]; g.lineWidth = i === 0 ? 1.75 : 1.2; g.beginPath(); thin([...l], 900).forEach((p, k) => g[k ? "lineTo" : "moveTo"](X(vx(p.volume)), Y(py(p.pressure)))); g.stroke(); });
  }, [loops, log]);
  return <canvas ref={ref} className="nx-cf-pv" role="img" aria-label="Pressure against volume, one loop a cylinder" />;
}

function Profiles({ run, rpm }: { run: Run; rpm: number }) {
  const c = useCapture<PipeProfileArtifact>(run, rpm, "profiles.json");
  const [at, setAt] = useState<string | null>(null);
  const [x, setX] = useState<number | null>(null);
  const list = c.data?.profiles ?? [];
  const p = list.find((q) => q.label === at) ?? list.find((q) => q.role === "runner") ?? list[0] ?? null;
  const traces = useMemo((): Trace[] => {
    if (!p) return [];
    const mk = (v: number[], k = 1, o = 0) => p.xM.map((m, i) => ({ x: m * 1000, y: (v[i]! - o) * k }));
    return [
      { id: "p", label: "Pressure", unit: "kPa", digits: 2, hue: "tr-speed", pts: mk(p.p, 0.001, P_ATM), weight: 3 },
      { id: "u", label: "Velocity", unit: "m/s", digits: 1, hue: "tr-rpm", pts: mk(p.u), weight: 3 },
      { id: "t", label: "Temperature", unit: "K", digits: 0, hue: "tr-brake", pts: mk(p.t), weight: 2 },
      { id: "r", label: "Density", unit: "kg/m3", digits: 3, hue: "tr-steer", pts: mk(p.rho), weight: 2 },
    ];
  }, [p]);
  if (c.busy) return <LoadingRows label="Reading the pipe profiles" />;
  if (c.error || !p) return <ErrorBlock detail={c.error} onRetry={c.again}>Not stored on this computer. The profiles of this speed may have been cleared.</ErrorBlock>;
  return (
    <div className="nx-cf-withbar">
      <div className="nx-cf-intabs"><Popup small label="Pipe" value={p.label} options={list.map((q) => ({ id: q.label, label: q.label.replace(/_/g, " ").replace(/^./, (s) => s.toUpperCase()) }))} onChange={setAt} /><span className="nx-q">At the end of the last cycle. Pressure is above or below one atmosphere.</span></div>
      <Panes label="Along the pipe" traces={traces} lo={0} hi={p.lengthM * 1000} xLabel="mm" tag={(v) => `${num(v, 0)} mm`} cursor={x} onCursor={setX} />
    </div>
  );
}
