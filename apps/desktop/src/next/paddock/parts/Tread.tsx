/* A slice across the tire: what is left, over what there was at the first reading. */
import type { TireMeasurement } from "@helios/paddock";

const W = 168, BASE = 62, PX = 8.2;
/** Left tires have the inner shoulder at the right, right tires at the left, as seen from behind the car. */
export const order = (corner: string): readonly ("inner_mm" | "middle_mm" | "outer_mm")[] => (corner === "fr" || corner === "rr" ? ["inner_mm", "middle_mm", "outer_mm"] : ["outer_mm", "middle_mm", "inner_mm"]);
type Depths = Pick<TireMeasurement, "inner_mm" | "middle_mm" | "outer_mm">;

export function TreadPic({ now, first, min, corner, danger }: { now: Depths | null; first: Depths | null; min: number | null; corner: string; danger?: boolean }) {
  const o = order(corner);
  const y = (mm: number) => BASE - mm * PX;
  const shape = (d: Depths | null) => {
    const v = d && o.map((k) => d[k]);
    if (!v || v.some((x) => x == null)) return null;
    const [a, b, c] = v as [number, number, number];
    return `M12 ${BASE}C8 ${BASE} 8 ${y(a) + 6} 20 ${y(a)}Q${W / 4 + 12} ${y((a + b) / 2)} ${W / 2} ${y(b)}T${W - 20} ${y(c)}C${W - 8} ${y(c) + 6} ${W - 8} ${BASE} ${W - 12} ${BASE}z`;
  };
  const was = shape(first), is = shape(now);
  return (
    <svg viewBox={`0 0 ${W} 84`} className="nx-pk-tread" aria-hidden>
      {was && <path d={was} fill="var(--nx-content)" opacity={0.55} stroke="var(--nx-glyph)" strokeWidth={1} strokeDasharray="3 3" />}
      {is && <path d={is} fill={danger ? "var(--nx-red)" : "var(--nx-ink2)"} opacity={0.9} />}
      <path d={`M10 ${BASE}H${W - 10}Q${W - 4} ${BASE + 20} ${W - 24} ${BASE + 20}H24Q4 ${BASE + 20} 10 ${BASE}z`} fill="var(--nx-well3)" stroke="var(--nx-line2)" strokeWidth={1} />
      {min != null && <line x1={6} x2={W - 6} y1={y(min)} y2={y(min)} stroke="var(--nx-red)" strokeWidth={1.2} strokeDasharray="2 3" />}
    </svg>
  );
}
