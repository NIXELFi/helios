/* The setup's course, with what the drivers said pinned where it happened. */
import { useRef, useState } from "react";
import { makeSetupTrackNote, type Setup } from "@helios/setup";
import { Button, DraftField, Empty, RowButton, cx, useSize } from "../kit";
import { CoursePic, boxOf } from "./CoursePic";
import { useHub } from "./hub";
import { Words } from "../bench/Form";

export function CourseNotes({ s }: { s: Setup }) {
  const hub = useHub();
  const [box, size] = useSize<HTMLDivElement>();
  const svg = useRef<SVGSVGElement>(null);
  const [on, setOn] = useState<string | null>(null);
  const map = hub.maps.find((m) => m.id === s.track_map_id);
  const notes = hub.notes.filter((n) => n.setup_id === s.id).sort((a, b) => a.created_at.localeCompare(b.created_at));
  if (!map) return <Empty note="Pick the course it was made for at the right. Then you can pin what the drivers said to the place it happened." action={hub.maps.length ? undefined : <Button onClick={() => hub.go({ at: "course" })}>Make a course</Button>}>This setup has no course.</Empty>;
  const b = boxOf(map), px = Math.max(b.w / Math.max(1, size.w), b.h / Math.max(1, size.h));
  const add = (x: number, y: number) => { const n = makeSetupTrackNote(s.id, "", Math.round(x * 10) / 10, Math.round(y * 10) / 10); void hub.put("setup_track_notes", [n]); setOn(n.id); };
  return (
    <div className="nx-su-notes">
      <div ref={box} className="nx-stage nx-onstage nx-su-map">
        <CoursePic svgRef={svg} map={map} box={b} px={px} role="img" aria-label={map.name} style={{ cursor: "crosshair" }}
          onClick={(e) => { const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.current!.getScreenCTM()!.inverse()); add(p.x, p.y); }}>
          {notes.map((n, i) => <g key={n.id} onClick={(e) => { e.stopPropagation(); setOn(n.id); }} style={{ cursor: "pointer" }}><circle cx={n.x} cy={n.y} r={11 * px} fill={on === n.id ? "var(--nx-ink)" : "var(--nx-insp)"} stroke="var(--nx-ink)" strokeWidth={1.5 * px} /><text x={n.x} y={n.y + 4.2 * px} textAnchor="middle" fontSize={12 * px} fontWeight={600} fill={on === n.id ? "var(--nx-insp)" : "var(--nx-ink)"}>{i + 1}</text></g>)}
        </CoursePic>
      </div>
      <div className="nx-su-pins nx-scroll">
        <p className="nx-q nx-su-hint">Click the course to pin a note there. <Button small onClick={() => add(b.x + b.w / 2, b.y + b.h / 2)}>Add a note</Button></p>
        {notes.map((n, i) => <div key={n.id} className={cx("nx-su-pin", on === n.id && "nx-on")} onFocus={() => setOn(n.id)} onClick={() => setOn(n.id)}><span className="nx-b6 nx-num">{i + 1}</span><DraftField small label={`Driver, note ${i + 1}`} value={n.driver} placeholder="Driver" onCommit={(driver) => hub.edit("setup_track_notes", n.id, { driver })} /><Words label={`Note ${i + 1}`} value={n.text} placeholder="What happened here" onCommit={(text) => hub.edit("setup_track_notes", n.id, { text })} /><RowButton onClick={() => void hub.remove({ setup_track_notes: [n.id] }, "Note deleted.")}>Delete</RowButton></div>)}
      </div>
    </div>
  );
}
