/* One hue per channel, from the palette that was checked in both themes. */
import type { ChannelMeta } from "@helios/store";

export const HUES = ["speed", "aps", "tps", "brake", "steer", "oil", "damper", "rpm", "lat", "long", "water"] as const;
export type Hue = (typeof HUES)[number];

const FIXED: readonly (readonly [RegExp, Hue])[] = [
  [/^engine\.aps/, "aps"], [/^engine\.tps/, "tps"], [/^engine\.rpm/, "rpm"],
  [/oil_pressure/, "oil"], [/oil_temp/, "tps"], [/water_temp/, "water"], [/fuel_pressure/, "long"], [/lambda/, "damper"], [/battery|current/, "steer"], [/engine\.map/, "lat"],
  [/rear_pressure/, "water"], [/^brake\./, "brake"], [/steer/, "steer"], [/lat_g/, "lat"], [/long_g/, "long"], [/vert_g/, "damper"],
  [/(vehicle|driven_wheel|driving_wheel|^gps)[._]?speed|gps\.speed|vel_long/, "speed"], [/gear/, "steer"],
  [/_fl$/, "speed"], [/_fr$/, "rpm"], [/_rl$/, "aps"], [/_rr$/, "damper"],
  [/suspension|damper|shock/, "damper"],
];

const hash = (s: string): number => {
  let h = 7;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
};

export function hueOf(id: string): Hue {
  for (const [re, h] of FIXED) if (re.test(id)) return h;
  return HUES[hash(id) % HUES.length]!;
}

/** Lateral is the color of a gain: it never stands beside the delta pane, or beside its own color. */
export function assignHues(ids: readonly string[], besideDelta: ReadonlySet<string> = new Set()): Map<string, Hue> {
  const out = new Map<string, Hue>();
  let prev: Hue | null = null;
  for (const id of ids) {
    if (out.has(id)) { prev = out.get(id)!; continue; }
    let h = hueOf(id);
    const fixed = FIXED.some(([re]) => re.test(id));
    if ((h === prev && !fixed) || (h === "lat" && besideDelta.has(id))) {
      const at = HUES.indexOf(h);
      for (let k = 1; k < HUES.length; k++) {
        const c = HUES[(at + k * 3) % HUES.length]!;
        if (c !== prev && !(c === "lat" && besideDelta.has(id))) { h = c; break; }
      }
    }
    out.set(id, h);
    prev = h;
  }
  return out;
}

export const cssHue = (h: Hue): string => (h === "long" || h === "water" ? `var(--nx-logs-${h})` : `var(--nx-tr-${h})`);
export const tokenHue = (h: Hue): string => (h === "long" || h === "water" ? `logs-${h}` : `tr-${h}`);

/** Corner lanes are told apart by their name; the hue only follows. */
export const cornerOf = (id: string): string | null => /_(fl|fr|rl|rr)$/i.exec(id)?.[1]?.toUpperCase() ?? null;
export type HasUnits = Pick<ChannelMeta, "units">;
