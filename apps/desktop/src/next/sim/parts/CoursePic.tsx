/* A course as a small line. Only from a traced outline or a driven lap; a course with neither has no picture. */
import { useMemo } from "react";
import { AUTOCROSS_2026_VISUAL, ENDURANCE_2026_VISUAL } from "../../../modules/cfd/lib/performance";
import { IconRoute } from "@tabler/icons-react";
import { Icon } from "../../kit";

export type XY = readonly [number, number];
/** The simulator's own competition courses are these traces. */
export function tracedLine(track: string): { line: readonly XY[]; closed: boolean } | null {
  if (track === "autocross") return { line: AUTOCROSS_2026_VISUAL.centerline, closed: AUTOCROSS_2026_VISUAL.closed };
  if (track === "endurance") return { line: ENDURANCE_2026_VISUAL.centerline, closed: ENDURANCE_2026_VISUAL.closed };
  if (track === "accel") return { line: [[0, 0], [75, 0]], closed: false };
  if (track === "skidpad") {
    // The rulebook's figure of eight: two circles of 15.25 m, centers 18.25 m apart.
    const R = 9.125;
    const c = (x0: number, dir: number, a0: number): XY[] => Array.from({ length: 41 }, (_, i) => { const a = a0 + dir * (i / 40) * 2 * Math.PI; return [x0 + R * Math.cos(a), R * Math.sin(a)] as const; });
    return { line: [...c(R, -1, Math.PI), ...c(-R, 1, 0)], closed: false };
  }
  return null;
}

export function CoursePic({ track, line, w = 36, h = 18, stroke = 1.6 }: { track: string; line?: readonly XY[] | null; w?: number; h?: number; stroke?: number }) {
  const d = useMemo(() => {
    const l = line ?? tracedLine(track)?.line;
    if (!l || l.length < 2) return null;
    const step = Math.max(1, Math.floor(l.length / 90));
    const p = l.filter((_, i) => i % step === 0 || i === l.length - 1);
    const xs = p.map((q) => q[0]);
    const ys = p.map((q) => q[1]);
    const X = Math.max(...xs) - Math.min(...xs);
    const Y = Math.max(...ys) - Math.min(...ys);
    const turn = Y > X * 1.15;
    const k = Math.min((w - 4) / ((turn ? Y : X) || 1), (h - 4) / ((turn ? X : Y) || 1));
    const ox = (w - (turn ? Y : X) * k) / 2;
    const oy = (h - (turn ? X : Y) * k) / 2;
    const x0 = Math.min(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    return p.map((q, i) => { const a = turn ? ox + (q[1] - y0) * k : ox + (q[0] - x0) * k; const b = turn ? oy + (q[0] - x0) * k : oy + (y1 - q[1]) * k; return `${i ? "L" : "M"}${a.toFixed(1)} ${b.toFixed(1)}`; }).join("");
  }, [track, line, w, h]);
  if (!d) return <span className="nx-sm-nopic" style={{ width: w }}><Icon as={IconRoute} size={14} /></span>;
  return <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden className="nx-sm-cpic"><path d={d} fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinejoin="round" strokeLinecap="round" /></svg>;
}
