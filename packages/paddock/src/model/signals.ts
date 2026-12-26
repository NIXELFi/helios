import { loadsAt, type CarModel } from "./corners";
import { linkPerMm, mpaPerMm, type BarLink } from "./fatigue";
import { HISTORY_HZ, type Track } from "./history";
import type { Signal } from "./cycles";
import { CORNERS, type Corner, type FatiguePoint, type Part } from "./types";

// Every load that can be counted, from what a run logged and the setup it had.
// Dampers are measured fast enough to show bumps. Tire loads and most part
// stresses come from g, which the logger only updates a few times a second, so
// they hold cornering and braking but no bumps.

export type SignalGroup = "Damper travel" | "Roll" | "Spring force" | "Drop link force" | "Tire load" | "Acceleration";
export type LoadUnit = "mm" | "N" | "g" | "MPa";
export interface SignalInfo {
  id: string; group: SignalGroup | "Part stress"; name: string; unit: LoadUnit;
  /** Moves smaller than this are the sensor, not the car. */
  gate: number;
  /** From the dampers, so bumps are in it. */
  fast: boolean;
}
const WHERE: Record<Corner, string> = { fl: "front left", fr: "front right", rl: "rear left", rr: "rear right" };
const each = (kind: string, group: SignalGroup, name: string, unit: LoadUnit, gate: number, fast: boolean): SignalInfo[] => CORNERS.map((c) => ({ id: `${kind}:${c}`, group, name: `${name}, ${WHERE[c]}`, unit, gate, fast }));
const ends = (kind: string, group: SignalGroup, name: string, unit: LoadUnit, gate: number): SignalInfo[] => (["front", "rear"] as const).map((a) => ({ id: `${kind}:${a}`, group, name: `${name}, ${a}`, unit, gate, fast: true }));
export const SIGNALS: readonly SignalInfo[] = [
  ...each("damper", "Damper travel", "Damper", "mm", 0.5, true),
  ...ends("roll", "Roll", "Roll", "mm", 1),
  ...each("spring", "Spring force", "Spring", "N", 20, true),
  ...ends("link", "Drop link force", "Drop link", "N", 10),
  ...each("tire", "Tire load", "Tire", "N", 20, false),
  { id: "g:side", group: "Acceleration", name: "Cornering", unit: "g", gate: 0.05, fast: false },
  { id: "g:long", group: "Acceleration", name: "Braking and power", unit: "g", gate: 0.05, fast: false },
];
/** Only the cases a history can rebuild. A wheel turning is not one: it is far faster than anything logged. */
const FROM_G = ["turn", "braking", "power"] as const;
export const isCountable = (part: Part, p: FatiguePoint): boolean => (part.bar ? !!(p.link_mpa_per_n?.length || p.roll_mpa_per_mm?.length) : !!p.cases?.some((c) => c.g > 0 && (FROM_G as readonly string[]).includes(c.load)));
export const partSignal = (part: Part, i: number): string => `part:${part.id}:${i}`;
/** The signals a car's parts add: one for each place whose stress is known. */
export const signalsOfParts = (parts: readonly Part[]): SignalInfo[] =>
  parts.flatMap((part) => (part.fatigue?.points ?? []).flatMap((p, i): SignalInfo[] => (isCountable(part, p) ? [{ id: partSignal(part, i), group: "Part stress", name: part.fatigue!.points.length > 1 ? `${part.name}, ${p.name.charAt(0).toLowerCase()}${p.name.slice(1)}` : part.name, unit: "MPa", gate: 5, fast: !!part.bar }] : [])));
export function partOf(signal: string, parts: readonly Part[]): { part: Part; point: FatiguePoint } | null {
  const m = /^part:(.+):(\d+)$/.exec(signal), part = m && parts.find((p) => p.id === m[1]), point = part && part.fatigue?.points[Number(m![2])];
  return part && point ? { part, point } : null;
}

export interface SignalContext {
  /** The day's car, or null without a setup sheet. */
  model: CarModel | null;
  links: [BarLink | null, BarLink | null];
  /** Damper difference per g on this run, front and rear, mm. */
  roll_per_g?: [number | null, number | null] | null;
  part?: { part: Part; point: FatiguePoint } | null;
  /** Blade setting where the sheet gives none. */
  blade?: number | null;
}
/** Why a run has nothing to count. off: the roll bar was disconnected. */
export type Missing = "setup" | "off" | "sensor";

export function signalOf(t: Track, id: string, c: SignalContext): Signal | Missing {
  const [kind, at] = id.split(":") as [string, string];
  const k = CORNERS.indexOf(at as Corner), axle = at === "rear" ? 1 : 0;
  const fast = (x: Float32Array): Signal => ({ x, hz: HISTORY_HZ, starts: t.starts, top_hz: HISTORY_HZ / 2 });
  const slow = (f: (i: number) => number): Signal => ({ x: Float32Array.from(t.left, (_, i) => f(i)), hz: HISTORY_HZ / 5, starts: t.starts.map((s) => s / 5), top_hz: Math.min(HISTORY_HZ / 10, t.imu_hz / 2) });
  const twist = (a: 0 | 1, by: number): Signal | Missing => { const l = t.dampers[2 * a], r = t.dampers[2 * a + 1]; return l && r ? fast(l.map((v, i) => (v - r[i]!) * by)) : "sensor"; };
  switch (kind) {
    case "damper": { const d = t.dampers[k]; return d ? fast(d) : "sensor"; }
    case "roll": return twist(axle, 1);
    case "spring": {
      const d = t.dampers[k];
      if (!c.model) return "setup";
      if (!d) return "sensor";
      const n = c.model.spring_n_per_mm[k]!, still = c.model.spring_still_n[k]!;
      return fast(d.map((v) => still + n * v));
    }
    case "link": {
      if (!c.model) return "setup";
      const link = c.links[axle];
      return !c.model.bars[axle].on ? "off" : link ? twist(axle, linkPerMm(link, c.roll_per_g?.[axle])) : "setup";
    }
    case "tire": { const m = c.model; return m ? slow((i) => loadsAt(m, t.left[i]!, t.forward[i]!, t.speed[i]! ** 2)[k]!) : "setup"; }
    case "g": return at === "side" ? slow((i) => t.left[i]!) : slow((i) => t.forward[i]!);
    case "part": {
      if (!c.part) return "setup";
      const { part, point } = c.part;
      if (part.bar) {
        const a = part.bar === "rear" ? 1 : 0;
        if (c.model && !c.model.bars[a].on) return "off";
        const by = mpaPerMm(point, { side: part.side, blade: c.blade ?? part.blade, link: c.links[a], roll_per_g: c.roll_per_g?.[a] });
        return by == null ? "setup" : twist(a, by);
      }
      const s0 = point.still_mpa ?? 0;
      const per = (load: (typeof FROM_G)[number]) => { const x = point.cases?.find((q) => q.load === load && q.g > 0); return x ? (x.mpa - s0) / x.g : 0; };
      const turn = per("turn"), brake = per("braking"), power = per("power");
      // The result is for the side that carries the car. The other side unloads
      // by as much. A part with no side takes every corner as the loaded one.
      const across = part.side === "left" ? (g: number) => -g : part.side === "right" ? (g: number) => g : Math.abs;
      return slow((i) => { const g = t.forward[i]!; return s0 + turn * across(t.left[i]!) + (g < 0 ? brake * -g : power * g); });
    }
  }
  return "sensor";
}
