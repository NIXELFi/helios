/* A made up run: a loop of known length, laps of known time. Nobody drove it. */
import { ChannelStore, RateGroup, type ChannelMeta } from "@helios/store";
import { detectLaps, type LapDetectionConfig } from "@helios/lib";
import { lapInputsFor } from "../../../lib/lap-config";
import type { LoadedSession } from "../../../lib/session";

export const meta = (id: string, units: string, extra: Partial<ChannelMeta> = {}): ChannelMeta => ({
  id, display_name: id, units, group: "Test", color: "#fff", decimals: 2, data_type: "f32", source: "test", sample_rate_hz: 50, source_header: id, source_units: units, ...extra,
});

export interface SynthOptions {
  id?: string;
  hz?: number;
  lapTimes?: number[];
  /** Speed multiplier, for a wheel speed calibrated wrong. */
  speedScale?: number;
  extra?: (t: number) => Record<string, number>;
  extraMeta?: Record<string, Partial<ChannelMeta> & { units: string }>;
  noGps?: number;
}

/** Two corners a lap, 500 m around. */
export function synth(o: SynthOptions = {}): LoadedSession {
  const hz = o.hz ?? 50;
  const laps = o.lapTimes ?? [30, 31, 29.5];
  const out = 10;
  const total = out + laps.reduce((a, b) => a + b, 0) + 5;
  const n = Math.floor(total * hz) + 1;
  const edges = [out];
  for (const l of laps) edges.push(edges[edges.length - 1]! + l);
  const time = new BigInt64Array(n);
  const cols: Record<string, Float64Array> = { "gps.speed": new Float64Array(n), "imu.lat_g": new Float64Array(n), "system.beacon": new Float64Array(n), "gps.lat": new Float64Array(n), "gps.lon": new Float64Array(n) };
  const keys = o.extra ? Object.keys(o.extra(0)) : [];
  for (const k of keys) cols[k] = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / hz;
    time[i] = BigInt(Math.round(t * 1e6));
    let k = edges.findIndex((e, j) => t >= e && t < (edges[j + 1] ?? Infinity));
    const a = k < 0 ? 0 : edges[k]!;
    const len = k < 0 ? out : (laps[k] ?? 30);
    const f = Math.max(0, Math.min(1, (t - a) / len));
    // Slow at a quarter and three quarters of the lap.
    const dip = Math.exp(-(((f - 0.25) / 0.06) ** 2)) + Math.exp(-(((f - 0.75) / 0.06) ** 2));
    cols["gps.speed"]![i] = (500 / len) * (1.25 - 0.6 * dip) * (o.speedScale ?? 1);
    cols["imu.lat_g"]![i] = 1.2 * dip;
    cols["system.beacon"]![i] = edges.some((e) => t >= e && t < e + 0.06) ? 1 : 0;
    const bad = o.noGps !== undefined && t < o.noGps;
    cols["gps.lat"]![i] = bad ? 0 : 33.4 + (60 * Math.sin(f * 2 * Math.PI)) / 111320;
    cols["gps.lon"]![i] = bad ? 0 : -111.9 + (80 * Math.cos(f * 2 * Math.PI)) / (111320 * Math.cos((33.4 * Math.PI) / 180));
    if (o.extra) { const e = o.extra(t); for (const x of keys) cols[x]![i] = e[x]!; }
    void k;
    k = 0;
  }
  const store = new ChannelStore();
  const U: Record<string, string> = { "gps.speed": "m/s", "imu.lat_g": "g", "system.beacon": "", "gps.lat": "deg", "gps.lon": "deg" };
  store.addRateGroup(
    RateGroup.fromColumns({ id: "g", nominalRateHz: hz, time, columns: new Map(Object.entries(cols)) }),
    Object.keys(cols).map((id) => meta(id, o.extraMeta?.[id]?.units ?? U[id] ?? "", o.extraMeta?.[id])),
  );
  const lapConfig: LapDetectionConfig = { mode: "beacon", beacon: { channelId: "system.beacon", threshold: 0.5 }, speedChannelId: "gps.speed" };
  return { id: o.id ?? "user:a", label: o.id ?? "Synthetic", store, color: "#fff", visible: true, lapConfig, laps: detectLaps(lapConfig, lapInputsFor(store)), channelOverrides: {}, sourcePath: `/logs/${o.id ?? "a"}.csv` };
}
