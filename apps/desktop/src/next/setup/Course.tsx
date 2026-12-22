/* Lay out a course: gates, slaloms and boxes on the lot, in the order they are driven. */
import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { IconArrowsMaximize, IconChevronLeft, IconChevronRight, IconCopy, IconPlus } from "@tabler/icons-react";
import { buildTraced2026Map, clampSlalomSpacing, conesFor, generateRacingLine, lineEndpoints, makeBlock, makeTrackMap, pathLength, validateAutocross, type StartFinishLine, type TrackBlock, type TrackMap } from "@helios/setup";
import { ModuleBar, useModuleKeys } from "../shell";
import { Button, Checkbox, Command, DraftField, Empty, Inspector, MarkText, RowButton, Section, ToolButton, cx, openMenu, plural, useSize, type MenuItem } from "../kit";
import { Line, NumLine, TextLine, Words } from "../bench/Form";
import { CoursePic, boxOf, type Box } from "./CoursePic";
import { Frame } from "./Frame";
import { useHub } from "./hub";

const TYPE = { gate: "Gate", slalom: "Slalom", box: "Box" } as const;
const SHORT = { gate: "G", slalom: "SL", box: "B" } as const;
const RULE: Record<string, string> = { straights: "Straights", "constant-turns": "Turns", hairpins: "Hairpins", slaloms: "Slaloms", boxes: "Boxes", width: "Width", length: "Length", speed: "Time", incomplete: "Not finished" };
type LineKey = "start_line" | "finish_line";
const turn = (deg: number) => ((Math.round(deg) % 360) + 360) % 360;

export function CourseScreen({ id }: { id?: string | null }) {
  const hub = useHub();
  const map = hub.maps.find((m) => m.id === id) ?? hub.maps[0] ?? null;
  const add = (m: TrackMap) => void hub.put("track_maps", [m], `${m.name} added.`).then(() => hub.go({ at: "course", id: m.id }));
  const fresh = () => add(makeTrackMap("autocross", { name: `Course ${hub.maps.length + 1}` }));
  if (!map) return <><ModuleBar title="Courses" sub="None yet" commands={<ToolButton icon={IconPlus} label="New course" onClick={fresh} />} /><Frame body={<Empty note="Lay out gates and slaloms, and Helios draws the line and checks it against the FSAE autocross rules." action={<><Button kind="filled" icon={IconPlus} onClick={fresh}>New course</Button><Button onClick={() => add(buildTraced2026Map())}>Add the 2026 autocross</Button></>}>No courses yet.</Empty>} /></>;
  return <Editor key={map.id} map={map} fresh={fresh} add={add} />;
}

function Editor({ map: saved, fresh, add }: { map: TrackMap; fresh: () => void; add: (m: TrackMap) => void }) {
  const hub = useHub();
  const [drag, setDrag] = useState<TrackMap | null>(null);
  const map = drag ?? saved;
  const [on, setOn] = useState<string | null>(null);
  const [box, size] = useSize<HTMLDivElement>();
  const svg = useRef<SVGSVGElement>(null);
  const [cam, setCam] = useState<Box | null>(null);
  const undo = useRef<Partial<TrackMap>[]>([]);
  // The camera has the stage's shape, so one pixel is the same distance both ways.
  const view = useMemo((): Box => {
    const b = cam ?? boxOf(saved), k = Math.max(b.w / Math.max(1, size.w), b.h / Math.max(1, size.h)), w = k * Math.max(1, size.w), h = k * Math.max(1, size.h);
    return { x: b.x + (b.w - w) / 2, y: b.y + (b.h - h) / 2, w, h };
  }, [cam, saved, size.w, size.h]);
  const px = view.w / Math.max(1, size.w);
  const block = map.blocks.find((b) => b.id === on) ?? null;
  const line = on === "start_line" || on === "finish_line" ? map[on] : null;

  const save = (p: Partial<TrackMap>, keep = true) => {
    if (keep) undo.current = [...undo.current.slice(-49), Object.fromEntries(Object.keys(p).map((k) => [k, saved[k as keyof TrackMap]]))];
    const next = { ...saved, ...p };
    hub.edit("track_maps", saved.id, { ...p, racing_line: generateRacingLine(next) });
  };
  const setBlock = (bid: string, p: Partial<TrackBlock>) => save({ blocks: saved.blocks.map((b) => (b.id === bid ? { ...b, ...p } : b)) });
  const setLine = (k: LineKey, p: Partial<StartFinishLine>) => save({ [k]: { ...saved[k]!, ...p } });
  const mid = () => ({ x: Math.round((view.x + view.w / 2) * 10) / 10, y: Math.round((view.y + view.h / 2) * 10) / 10 });
  const place = (type: TrackBlock["type"]) => {
    // After the last block, in the direction it is driven; the middle of the view when it is the first.
    const last = saved.blocks.at(-1), a = ((last?.rotation_deg ?? 0) * Math.PI) / 180, gap = type === "slalom" ? 38 : 20, m = mid();
    const b = makeBlock(type, last ? last.x + Math.cos(a) * gap : m.x, last ? last.y + Math.sin(a) * gap : m.y, { name: `${SHORT[type]}${saved.blocks.filter((x) => x.type === type).length + 1}`, rotation_deg: last?.rotation_deg ?? 0 });
    save({ blocks: [...saved.blocks, b] });
    setOn(b.id);
  };
  const placeLine = (k: LineKey) => { const m = mid(); save({ [k]: { ...m, rotation_deg: 0, width_m: 5 } }); setOn(k); };
  const drop = () => { if (block) { save({ blocks: saved.blocks.filter((b) => b.id !== block.id) }); setOn(null); } else if (line) { save({ [on as LineKey]: null }); setOn(null); } };
  const shift = (d: number) => { if (!block) return; const l = [...saved.blocks], i = l.findIndex((b) => b.id === block.id), j = i + d; if (j < 0 || j >= l.length) return; [l[i], l[j]] = [l[j]!, l[i]!]; save({ blocks: l }); };
  const back = () => { const p = undo.current.pop(); if (p) save(p, false); };
  const nudge = (dx: number, dy: number) => { if (block) setBlock(block.id, { x: block.x + dx, y: block.y + dy }); else if (line) setLine(on as LineKey, { x: line.x + dx, y: line.y + dy }); };
  useModuleKeys({ "Mod+Z": () => back(), Delete: on ? () => drop() : null, Backspace: on ? () => drop() : null, Escape: on ? () => setOn(null) : null });

  const at = (e: { clientX: number; clientY: number }) => { const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.current!.getScreenCTM()!.inverse()); return { x: p.x, y: p.y }; };
  const start = (bid: string, how: "move" | "turn") => (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    setOn(bid);
    const el = svg.current!, isLine = bid === "start_line" || bid === "finish_line";
    const was = isLine ? saved[bid as LineKey]! : saved.blocks.find((b) => b.id === bid)!, from = at(e);
    let next: TrackMap | null = null;
    el.setPointerCapture(e.pointerId);
    const move = (m: globalThis.PointerEvent) => {
      const p = at(m);
      if (!next && Math.hypot(p.x - from.x, p.y - from.y) < 3 * px) return;
      const c = how === "move" ? { x: Math.round((was.x + p.x - from.x) * 10) / 10, y: Math.round((was.y + p.y - from.y) * 10) / 10 } : { rotation_deg: turn(m.shiftKey ? Math.round((Math.atan2(p.y - was.y, p.x - was.x) * 180) / Math.PI / 15) * 15 : (Math.atan2(p.y - was.y, p.x - was.x) * 180) / Math.PI) };
      next = isLine ? { ...saved, [bid]: { ...was, ...c } } : { ...saved, blocks: saved.blocks.map((b) => (b.id === bid ? { ...b, ...c } : b)) };
      setDrag(next);
    };
    const end = () => { el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", end); el.removeEventListener("pointercancel", end); if (next) save(isLine ? { [bid]: next[bid as LineKey] } : { blocks: next.blocks }); };
    el.addEventListener("pointermove", move); el.addEventListener("pointerup", end); el.addEventListener("pointercancel", end);
  };
  // The dragged copy goes once the saved one has caught up.
  useEffect(() => { setDrag(null); }, [saved]);
  const pan = (e: PointerEvent) => {
    if (e.button !== 0 && e.button !== 1) return;
    const el = svg.current!, x = e.clientX, y = e.clientY, v = view;
    let moved = false;
    el.setPointerCapture(e.pointerId);
    const move = (m: globalThis.PointerEvent) => { if (!moved && Math.hypot(m.clientX - x, m.clientY - y) < 4) return; moved = true; setCam({ ...v, x: v.x - (m.clientX - x) * px, y: v.y - (m.clientY - y) * px }); };
    const end = () => { el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", end); el.removeEventListener("pointercancel", end); if (!moved) setOn(null); };
    el.addEventListener("pointermove", move); el.addEventListener("pointerup", end); el.addEventListener("pointercancel", end);
  };
  const zoom = (k: number, c = { x: view.x + view.w / 2, y: view.y + view.h / 2 }) => { const w = Math.max(20, Math.min(4000, view.w * k)), f = w / view.w; setCam({ x: c.x - (c.x - view.x) * f, y: c.y - (c.y - view.y) * f, w, h: view.h * f }); };
  const zoomRef = useRef(zoom); zoomRef.current = zoom;
  const atRef = useRef(at); atRef.current = at;
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => { e.preventDefault(); zoomRef.current(Math.exp(e.deltaY * 0.0014), atRef.current(e)); };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [box]);

  const checks = useMemo(() => validateAutocross(map), [map]);
  const path = useMemo(() => generateRacingLine(map), [map]);
  const km = path.length > 1 ? pathLength(path, map.closed) / 1000 : 0;
  const bad = checks.filter((c) => c.status === "fail").length, warn = checks.filter((c) => c.status === "warn").length;
  const items = (): MenuItem[] => [
    { label: "Gate", run: () => place("gate") }, { label: "Slalom", run: () => place("slalom") }, { label: "Box, 25 ft square", run: () => place("box") }, "-",
    { label: "Start line", why: saved.start_line ? "It has one" : null, run: () => placeLine("start_line") }, { label: "Finish line", why: saved.finish_line ? "It has one" : null, run: () => placeLine("finish_line") },
  ];
  const others = (): MenuItem[] => [...hub.maps.map((m): MenuItem => ({ label: m.name || "No name", checked: m.id === saved.id, run: () => hub.go({ at: "course", id: m.id }) })), "-", { label: "New course", run: fresh }, { label: "Delete this course", run: () => { void hub.remove({ track_maps: [saved.id] }, `${saved.name || "Course"} deleted.`); hub.go({ at: "course" }, { replace: true }); } }];
  const target = on === "start_line" ? "start" : on === "finish_line" ? "finish" : on;
  const said = map.track_notes.filter((n) => n.target_id === target);
  const setNotes = (track_notes: TrackMap["track_notes"]) => save({ track_notes }, false);
  const grips = [...map.blocks.map((b) => ({ id: b.id, x: b.x, y: b.y, deg: b.rotation_deg, r: Math.max(...conesFor(b).map((c) => Math.hypot(c.x - b.x, c.y - b.y))) })), ...(["start_line", "finish_line"] as const).flatMap((k) => { const l = map[k]; return l ? [{ id: k as string, x: l.x, y: l.y, deg: l.rotation_deg, r: Math.hypot(lineEndpoints(l)[0].x - l.x, lineEndpoints(l)[0].y - l.y) }] : []; })];
  const sat = map.satellite;
  return (
    <>
      <ModuleBar title={saved.name || "No name"} titleMenu={others} sub={km ? `${(km * 1000).toFixed(0)} m, ${bad ? plural(bad, "rule broken", "rules broken") : warn ? plural(warn, "thing to check", "things to check") : "inside the rules"}` : "Needs a start, a finish and a gate"}
        commands={<><ToolButton icon={IconPlus} label="Add to the course" menu onClick={(e) => openMenu(e.currentTarget, items(), { align: "end" })} /><ToolButton icon={IconCopy} label="Copy this course" onClick={() => { const { id: _i, created_at: _c, updated_at: _u, ...rest } = saved; add(makeTrackMap(saved.course_type, { ...rest, name: `${saved.name || "Course"} copy` })); }} /></>}
        inspector={{ shown: hub.inspector, onChange: hub.setInspector }} />
      <Frame fill
        stage={<section ref={box} className="nx-stage nx-onstage nx-su-lot" aria-label="Course" tabIndex={0} onKeyDown={(e) => { const s = e.shiftKey ? 5 : 0.5, d = ({ ArrowLeft: [-s, 0], ArrowRight: [s, 0], ArrowUp: [0, -s], ArrowDown: [0, s] } as Record<string, [number, number]>)[e.key]; if (d && on) { nudge(...d); e.preventDefault(); e.stopPropagation(); } }}>
          {size.w > 0 && <CoursePic svgRef={svg} map={map} box={view} px={px} aria-label={saved.name} onPointerDown={pan} under={<>{sat?.visible ? <Satellite sat={sat} view={view} px={px} /> : <Grid view={view} px={px} />}</>}>
            {grips.map((g) => <g key={g.id}>
              <circle cx={g.x} cy={g.y} r={Math.max(g.r + 1, 12 * px)} fill="transparent" stroke={on === g.id ? "var(--nx-ink)" : "none"} strokeWidth={1.5 * px} style={{ cursor: "move" }} onPointerDown={start(g.id, "move")} />
              {on === g.id && (() => { const R = Math.max(g.r + 1, 12 * px) + 16 * px, a = (g.deg * Math.PI) / 180, x = g.x + Math.cos(a) * R, y = g.y + Math.sin(a) * R; return <g style={{ cursor: "grab" }} onPointerDown={start(g.id, "turn")}><line x1={g.x + Math.cos(a) * (R - 16 * px)} y1={g.y + Math.sin(a) * (R - 16 * px)} x2={x} y2={y} stroke="var(--nx-ink)" strokeWidth={1.5 * px} pointerEvents="none" /><circle cx={x} cy={y} r={7 * px} fill="var(--nx-insp)" stroke="var(--nx-ink)" strokeWidth={2 * px} /></g>; })()}
            </g>)}
            {map.blocks.map((b) => { const r = Math.max(...conesFor(b).map((c) => Math.abs(c.y - b.y))); return (px < 0.7 || on === b.id) && <text key={b.id} x={b.x} y={b.y - Math.max(r, 5 * px) - 6 * px} textAnchor="middle" fontSize={11 * px} fill={sat?.visible ? "#fff" : "var(--nx-ink2)"} fontWeight={on === b.id ? 700 : 400} pointerEvents="none">{b.name}</text>; })}
          </CoursePic>}
          <div className="nx-su-zoom"><ToolButton icon={IconArrowsMaximize} label="Fit" onClick={() => setCam(null)} /></div>
          <Scale px={px} />
          {sat?.visible && <p className="nx-su-credit nx-s12">Imagery by Esri</p>}
        </section>}
        side={
          <Inspector>
            {block || line ? <>
              <div className="nx-bn-ohead"><h2 className="nx-h-obj">{block ? block.name || TYPE[block.type] : on === "start_line" ? "Start line" : "Finish line"}</h2>{block && <p className="nx-q">{TYPE[block.type]}, {map.blocks.indexOf(block) + 1} of {map.blocks.length}</p>}</div>
              <Section><div className="nx-bn-form">
                {block ? <>
                  <TextLine label="Name" value={block.name} onCommit={(name) => setBlock(block.id, { name })} />
                  <NumLine label="Direction" unit="°" digits={0} max={360} step={5} value={block.rotation_deg} onCommit={(v) => v != null && setBlock(block.id, { rotation_deg: turn(v) })} />
                  {block.type === "gate" && <NumLine label="Width" unit="m" min={1} max={30} step={0.1} digits={1} value={block.width_m} onCommit={(v) => v != null && setBlock(block.id, { width_m: v })} />}
                  {block.type === "slalom" && <><NumLine label="Cones" min={2} max={20} step={1} digits={0} value={block.cone_count} onCommit={(v) => v != null && setBlock(block.id, { cone_count: Math.round(v) })} /><NumLine label="Spacing" unit="m" min={7.62} max={12.19} step={0.1} value={block.spacing_m} note="7.62 to 12.19 m in the rules" onCommit={(v) => v != null && setBlock(block.id, { spacing_m: clampSlalomSpacing(v) })} /></>}
                </> : line && <><NumLine label="Direction" unit="°" digits={0} max={360} step={5} value={line.rotation_deg} onCommit={(v) => v != null && setLine(on as LineKey, { rotation_deg: turn(v) })} /><NumLine label="Width" unit="m" min={1} max={30} step={0.1} digits={1} value={line.width_m} onCommit={(v) => v != null && setLine(on as LineKey, { width_m: v })} /></>}
              </div>
                {block && <div className="nx-su-order"><ToolButton icon={IconChevronLeft} label="Drive it earlier" why={map.blocks[0] === block ? "It is the first" : null} onClick={() => shift(-1)} /><ToolButton icon={IconChevronRight} label="Drive it later" why={map.blocks.at(-1) === block ? "It is the last" : null} onClick={() => shift(1)} /></div>}
                <Command onClick={drop}>Delete</Command></Section>
              <Section title="Driver notes" count={said.length || undefined} command={<Command onClick={() => setNotes([...saved.track_notes, { id: crypto.randomUUID(), target_id: target!, driver: "", rating: null, comment: "" }])}>Add</Command>}>
                {said.length ? said.map((n) => { const put = (p: Partial<typeof n>) => setNotes(saved.track_notes.map((x) => (x.id === n.id ? { ...x, ...p } : x))); return <div key={n.id} className="nx-su-said"><p className="nx-su-when"><DraftField small label="Driver" value={n.driver} placeholder="Driver" onCommit={(driver) => put({ driver })} /><RowButton onClick={() => setNotes(saved.track_notes.filter((x) => x.id !== n.id))}>Delete</RowButton></p><Words label="Note" value={n.comment} placeholder="How it drives" onCommit={(comment) => put({ comment })} /></div>; }) : <p className="nx-q">None yet.</p>}
              </Section>
            </> : <>
              <Section level={2}><div className="nx-bn-form">
                <TextLine label="Name" value={saved.name} onCommit={(name) => save({ name })} />
                <NumLine label="Width" unit="m" min={1} max={30} step={0.1} digits={1} value={saved.track_width_m} onCommit={(track_width_m) => save({ track_width_m })} />
                <Line label=""><Checkbox checked={saved.closed} onChange={(closed) => save({ closed })}>Closed loop</Checkbox></Line>
              </div></Section>
              <Section title="FSAE autocross rules">{checks.map((c) => <div key={c.id} className="nx-su-rule"><p>{c.status === "fail" ? <span className="nx-danger nx-b6">{RULE[c.id]}, broken</span> : c.status === "warn" ? <MarkText name="check">{RULE[c.id]}, check this</MarkText> : <span className="nx-b5">{RULE[c.id]}</span>}</p><p className="nx-q nx-s12">{c.detail}</p></div>)}</Section>
              <Section title="Satellite picture">
                <Checkbox checked={!!sat?.visible} onChange={(visible) => save({ satellite: { ...(sat ?? { lat: 42.07, lon: -84.24, zoom: 19 }), visible } }, false)}>Show the lot underneath</Checkbox>
                {sat?.visible && <div className="nx-bn-form"><NumLine label="Latitude" unit="°" min={-85} max={85} step={0.0001} digits={6} value={sat.lat} onCommit={(v) => v != null && save({ satellite: { ...sat, lat: v } }, false)} /><NumLine label="Longitude" unit="°" min={-180} max={180} step={0.0001} digits={6} value={sat.lon} note="Where the course's zero point is" onCommit={(v) => v != null && save({ satellite: { ...sat, lon: v } }, false)} /></div>}
                <p className="nx-q nx-s12">Comes from Esri over the internet, which sees that place.</p>
              </Section>
              <Section title="Notes"><Words label="Notes" value={saved.notes} onCommit={(notes) => save({ notes }, false)} /></Section>
            </>}
          </Inspector>
        }
        strip={map.blocks.length ? <div className="nx-bn-stripwrap"><div className="nx-striphead"><h3 className="nx-b6">In the order they are driven</h3><span className="nx-q">{plural(map.blocks.length, "block")}, {plural(map.blocks.reduce((n, b) => n + conesFor(b).length, 0), "cone")}</span></div>
          <div className="nx-su-chips nx-scroll">{map.blocks.map((b) => <button key={b.id} type="button" aria-pressed={on === b.id} className={cx(on === b.id && "nx-on")} onClick={() => setOn(b.id)}>{b.name || TYPE[b.type]}</button>)}</div></div> : undefined}
      />
    </>
  );
}

function Grid({ view, px }: { view: Box; px: number }) {
  const step = [5, 10, 25, 50, 100, 250, 500].find((s) => s / px > 34) ?? 1000, out = [];
  for (let x = Math.ceil(view.x / step) * step; x < view.x + view.w; x += step) out.push(`M${x} ${view.y}v${view.h}`);
  for (let y = Math.ceil(view.y / step) * step; y < view.y + view.h; y += step) out.push(`M${view.x} ${y}h${view.w}`);
  return <path d={out.join("")} stroke="var(--nx-line)" strokeWidth={px} fill="none" />;
}
function Scale({ px }: { px: number }) {
  const m = [5, 10, 20, 50, 100, 200, 500].find((s) => s / px > 60) ?? 1000;
  return <div className="nx-su-scale nx-s12" aria-hidden><i style={{ width: m / px }} />{m} m</div>;
}
/** The course's zero point sits at `lat`, `lon`, north up. */
function Satellite({ sat, view, px }: { sat: NonNullable<TrackMap["satellite"]>; view: Box; px: number }) {
  const C = 40075016.686, cos = Math.cos((sat.lat * Math.PI) / 180);
  const z = Math.max(12, Math.min(19, Math.round(Math.log2((C * cos) / 256 / px)))), n = 2 ** z, tile = (C * cos) / n;
  const tx = ((sat.lon + 180) / 360) * n, r = (sat.lat * Math.PI) / 180, ty = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n;
  const out = [];
  for (let x = Math.floor(tx + view.x / tile); x <= Math.floor(tx + (view.x + view.w) / tile); x++) for (let y = Math.floor(ty + view.y / tile); y <= Math.floor(ty + (view.y + view.h) / tile); y++) {
    if (y < 0 || y >= n || out.length > 120) continue;
    out.push(<image key={`${z}/${x}/${y}`} href={`https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${((x % n) + n) % n}`} x={(x - tx) * tile} y={(y - ty) * tile} width={tile * 1.002} height={tile * 1.002} preserveAspectRatio="none" />);
  }
  return <g>{out}</g>;
}
