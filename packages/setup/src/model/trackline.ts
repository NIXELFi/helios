import type { TrackBlock, TrackMap, TrackPoint, StartFinishLine } from "./types";
import { BOX_SIZE_M, SLALOM_SPACING_MIN_M, SLALOM_SPACING_MAX_M } from "./types";

// Geometry for block-based track maps: where each block's cones sit, and the
// generated racing line that threads start → blocks (in order) → finish.

const rad = (deg: number) => (deg * Math.PI) / 180;

export function clampSlalomSpacing(m: number): number {
  return Math.min(SLALOM_SPACING_MAX_M, Math.max(SLALOM_SPACING_MIN_M, m));
}

/** Unit direction of travel and its left-hand perpendicular (y-down plane). */
function axes(rotation_deg: number): { dir: TrackPoint; perp: TrackPoint } {
  const a = rad(rotation_deg);
  return {
    dir: { x: Math.cos(a), y: Math.sin(a) },
    perp: { x: -Math.sin(a), y: Math.cos(a) },
  };
}

/** Cone positions for a block — what actually gets dropped on the lot. */
export function conesFor(block: TrackBlock): TrackPoint[] {
  const { dir, perp } = axes(block.rotation_deg);
  const c = { x: block.x, y: block.y };
  if (block.type === "gate") {
    const h = block.width_m / 2;
    return [
      { x: c.x + perp.x * h, y: c.y + perp.y * h },
      { x: c.x - perp.x * h, y: c.y - perp.y * h },
    ];
  }
  if (block.type === "slalom") {
    const spacing = clampSlalomSpacing(block.spacing_m);
    const n = Math.max(2, block.cone_count);
    const span = (n - 1) * spacing;
    return Array.from({ length: n }, (_, i) => {
      const t = i * spacing - span / 2;
      return { x: c.x + dir.x * t, y: c.y + dir.y * t };
    });
  }
  // box: 4 corner cones of a BOX_SIZE_M square, rotated with the block
  const h = BOX_SIZE_M / 2;
  return [
    { x: -h, y: -h }, { x: h, y: -h }, { x: h, y: h }, { x: -h, y: h },
  ].map((p) => ({
    x: c.x + dir.x * p.x + perp.x * p.y,
    y: c.y + dir.y * p.x + perp.y * p.y,
  }));
}

export function lineEndpoints(line: StartFinishLine): [TrackPoint, TrackPoint] {
  const { perp } = axes(line.rotation_deg);
  const h = line.width_m / 2;
  return [
    { x: line.x + perp.x * h, y: line.y + perp.y * h },
    { x: line.x - perp.x * h, y: line.y - perp.y * h },
  ];
}

/** The points the car aims for through one block. */
export function waypointsFor(block: TrackBlock): TrackPoint[] {
  if (block.type !== "slalom") return [{ x: block.x, y: block.y }];
  // Slalom: weave alternating sides of each cone. Offset is half a car width
  // plus margin — enough to read as a weave without exaggerating the line.
  const { dir, perp } = axes(block.rotation_deg);
  const spacing = clampSlalomSpacing(block.spacing_m);
  const n = Math.max(2, block.cone_count);
  const span = (n - 1) * spacing;
  const offset = 1.8;
  const pts: TrackPoint[] = [];
  // Entry aligned with the first cone's approach so the weave starts clean.
  pts.push({
    x: block.x - dir.x * (span / 2 + spacing * 0.6),
    y: block.y - dir.y * (span / 2 + spacing * 0.6),
  });
  for (let i = 0; i < n; i++) {
    const t = i * spacing - span / 2;
    const side = i % 2 === 0 ? 1 : -1;
    pts.push({
      x: block.x + dir.x * t + perp.x * side * offset,
      y: block.y + dir.y * t + perp.y * side * offset,
    });
  }
  pts.push({
    x: block.x + dir.x * (span / 2 + spacing * 0.6),
    y: block.y + dir.y * (span / 2 + spacing * 0.6),
  });
  return pts;
}

/** Centripetal-ish Catmull-Rom through the waypoints, densified so the rule
 *  checks (curvature, straight detection) have real geometry to chew on. */
function catmullRom(points: TrackPoint[], closed: boolean, subdiv = 8): TrackPoint[] {
  const n = points.length;
  if (n < 2) return points.slice();
  const get = (i: number): TrackPoint => {
    if (closed) return points[((i % n) + n) % n]!;
    return points[Math.min(n - 1, Math.max(0, i))]!;
  };
  const out: TrackPoint[] = [];
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const p0 = get(i - 1), p1 = get(i), p2 = get(i + 1), p3 = get(i + 2);
    for (let s = 0; s < subdiv; s++) {
      const t = s / subdiv;
      const t2 = t * t, t3 = t2 * t;
      out.push({
        x: 0.5 * ((2 * p1.x) + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
        y: 0.5 * ((2 * p1.y) + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
      });
    }
  }
  if (!closed) out.push(get(n - 1));
  return out;
}

/** Generate the racing line: start line → each block's waypoints in array
 *  order → finish line. Returns [] until the course is "complete" (start +
 *  finish + at least one block). */
export function generateRacingLine(map: TrackMap): TrackPoint[] {
  if (!map.start_line || !map.finish_line || map.blocks.length === 0) return [];
  const pts: TrackPoint[] = [
    { x: map.start_line.x, y: map.start_line.y },
    ...map.blocks.flatMap(waypointsFor),
    { x: map.finish_line.x, y: map.finish_line.y },
  ];
  return catmullRom(pts, map.closed);
}
