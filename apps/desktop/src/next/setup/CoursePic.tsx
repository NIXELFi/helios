/* A course from above: cones, the line through them, start and finish. */
import type { ReactNode, Ref, SVGProps } from "react";
import { conesFor, generateRacingLine, lineEndpoints, type TrackMap, type TrackPoint } from "@helios/setup";

export interface Box { x: number; y: number; w: number; h: number }
export function boxOf(m: TrackMap): Box {
  const p = [...m.blocks.flatMap(conesFor), ...(m.start_line ? lineEndpoints(m.start_line) : []), ...(m.finish_line ? lineEndpoints(m.finish_line) : [])];
  if (!p.length) return { x: -10, y: -10, w: 200, h: 110 };
  const xs = p.map((q) => q.x), ys = p.map((q) => q.y), pad = 14;
  const x = Math.min(...xs) - pad, y = Math.min(...ys) - pad;
  return { x, y, w: Math.max(Math.max(...xs) - x + pad, 50), h: Math.max(Math.max(...ys) - y + pad, 30) };
}
export const lineOf = (m: TrackMap): TrackPoint[] => generateRacingLine(m);
/** `px` is how many metres one pixel is, so marks keep their size while zooming. */
export function CoursePic({ map, box, px, children, under, svgRef, ...rest }: { map: TrackMap; box: Box; px: number; children?: ReactNode; under?: ReactNode; svgRef?: Ref<SVGSVGElement> } & Omit<SVGProps<SVGSVGElement>, "ref">) {
  const line = lineOf(map);
  return (
    <svg ref={svgRef} viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`} className="nx-bn-fillpic" {...rest}>
      {under}
      {line.length > 1 && <path d={`M${line.map((p) => `${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join("L")}${map.closed ? "z" : ""}`} fill="none" stroke="var(--nx-tr-speed)" strokeWidth={2.5 * px} strokeLinejoin="round" strokeLinecap="round" />}
      {([["start_line", "var(--nx-ok)"], ["finish_line", "var(--nx-ink)"]] as const).map(([k, c]) => { const l = map[k]; if (!l) return null; const [a, b] = lineEndpoints(l); return <g key={k}><line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={c} strokeWidth={3 * px} /><text x={l.x} y={l.y + l.width_m / 2 + 15 * px} textAnchor="middle" fontSize={12 * px} fill="var(--nx-ink)" fontWeight={600}>{k === "start_line" ? "Start" : "Finish"}</text></g>; })}
      {map.blocks.flatMap((b) => conesFor(b).map((p, i) => <circle key={`${b.id}${i}`} cx={p.x} cy={p.y} r={3 * px} fill="var(--nx-gold)" />))}
      {children}
    </svg>
  );
}
