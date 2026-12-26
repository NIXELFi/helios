// Unit handling for tire test data. Every channel is stored internally in one
// canonical unit per kind:
//   angle → rad, force → N, moment → N·m, pressure → Pa, speed → m/s,
//   length → m, ratio → − (κ as a fraction), time → s, temperature → °C,
//   rotation → rpm.

export type UnitKind =
  | "angle"
  | "force"
  | "moment"
  | "pressure"
  | "speed"
  | "length"
  | "ratio"
  | "time"
  | "temperature"
  | "rotation";

interface Lin {
  scale: number;
  offset?: number;
}

const DEG = Math.PI / 180;
const LBF = 4.4482216152605;

/** Accepted unit spellings per kind (lower-case, spaces/brackets stripped). */
const TABLE: Record<UnitKind, Record<string, Lin>> = {
  angle: { rad: { scale: 1 }, radian: { scale: 1 }, radians: { scale: 1 }, deg: { scale: DEG }, degree: { scale: DEG }, degrees: { scale: DEG }, "°": { scale: DEG } },
  force: { n: { scale: 1 }, newton: { scale: 1 }, kn: { scale: 1000 }, lb: { scale: LBF }, lbf: { scale: LBF }, lbs: { scale: LBF }, kgf: { scale: 9.80665 } },
  moment: {
    nm: { scale: 1 }, "n-m": { scale: 1 }, "n.m": { scale: 1 }, "n*m": { scale: 1 }, "n·m": { scale: 1 },
    "ft-lb": { scale: LBF * 0.3048 }, "ft-lbf": { scale: LBF * 0.3048 }, "lb-ft": { scale: LBF * 0.3048 }, ftlb: { scale: LBF * 0.3048 }, lbft: { scale: LBF * 0.3048 },
    "in-lb": { scale: LBF * 0.0254 }, "lb-in": { scale: LBF * 0.0254 },
  },
  pressure: { pa: { scale: 1 }, kpa: { scale: 1000 }, bar: { scale: 1e5 }, mbar: { scale: 100 }, psi: { scale: 6894.757293168 }, mpa: { scale: 1e6 } },
  speed: { "m/s": { scale: 1 }, mps: { scale: 1 }, kph: { scale: 1 / 3.6 }, "km/h": { scale: 1 / 3.6 }, kmh: { scale: 1 / 3.6 }, mph: { scale: 0.44704 } },
  length: { m: { scale: 1 }, cm: { scale: 0.01 }, mm: { scale: 0.001 }, in: { scale: 0.0254 }, inch: { scale: 0.0254 }, ft: { scale: 0.3048 } },
  ratio: { "-": { scale: 1 }, "": { scale: 1 }, ratio: { scale: 1 }, "%": { scale: 0.01 }, pct: { scale: 0.01 }, percent: { scale: 0.01 } },
  time: { s: { scale: 1 }, sec: { scale: 1 }, ms: { scale: 0.001 }, min: { scale: 60 } },
  temperature: { c: { scale: 1 }, degc: { scale: 1 }, "°c": { scale: 1 }, f: { scale: 5 / 9, offset: -32 * (5 / 9) }, degf: { scale: 5 / 9, offset: -32 * (5 / 9) }, "°f": { scale: 5 / 9, offset: -32 * (5 / 9) }, k: { scale: 1, offset: -273.15 } },
  rotation: { rpm: { scale: 1 }, "rad/s": { scale: 60 / (2 * Math.PI) }, "1/min": { scale: 1 } },
};

export const CANONICAL_UNIT: Record<UnitKind, string> = {
  angle: "rad", force: "N", moment: "N·m", pressure: "Pa", speed: "m/s",
  length: "m", ratio: "-", time: "s", temperature: "°C", rotation: "rpm",
};

/** Units offered in pickers, per kind (display spellings). */
export const UNIT_CHOICES: Record<UnitKind, string[]> = {
  angle: ["deg", "rad"],
  force: ["N", "kN", "lbf"],
  moment: ["N-m", "ft-lb", "in-lb"],
  pressure: ["kPa", "psi", "bar", "Pa"],
  speed: ["kph", "m/s", "mph"],
  length: ["cm", "mm", "m", "in"],
  ratio: ["-", "%"],
  time: ["s", "ms"],
  temperature: ["degC", "degF", "K"],
  rotation: ["rpm", "rad/s"],
};

function norm(u: string): string {
  return u.trim().toLowerCase().replace(/[\s()[\]]/g, "").replace(/^deg\.?$/, "deg");
}

/** Converter from `unit` to the canonical unit of `kind`, or null if the
 *  spelling is not recognised. */
export function converter(kind: UnitKind, unit: string): ((v: number) => number) | null {
  const lin = TABLE[kind][norm(unit)];
  if (!lin) return null;
  const { scale, offset = 0 } = lin;
  return scale === 1 && offset === 0 ? (v) => v : (v) => v * scale + offset;
}

export function isKnownUnit(kind: UnitKind, unit: string): boolean {
  return TABLE[kind][norm(unit)] !== undefined;
}

/** Convert a canonical value back to a display unit. */
export function fromCanonical(kind: UnitKind, unit: string, v: number): number {
  const lin = TABLE[kind][norm(unit)];
  if (!lin) return v;
  return (v - (lin.offset ?? 0)) / lin.scale;
}
