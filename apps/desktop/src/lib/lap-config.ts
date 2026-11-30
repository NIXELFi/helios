/* Per-session lap detection config storage and a ChannelStore→LapInputs
 * adapter. Storage is keyed by session id (the bundled samples have stable
 * filename-derived ids; user-loaded files get hashed deterministic ids).
 *
 * Default config: when a session has gps.lat / gps.lon, we auto-pick gps_line
 * mode pointing at the median GPS point so the user gets an immediate
 * single-lap segmentation. They can refine via the Lap Config dialog.
 */

import type { ChannelStore, RateGroup } from "@helios/store";
import type { LapDetectionConfig, LapInputs } from "@helios/lib";

const STORAGE_KEY = "helios.lap-config.v1";

interface StoredState {
  version: 1;
  bySession: Record<string, LapDetectionConfig>;
}

export function loadAllLapConfigs(): Record<string, LapDetectionConfig> {
  if (typeof localStorage === "undefined") return {};
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as StoredState;
    if (parsed?.version === 1 && parsed.bySession && typeof parsed.bySession === "object") {
      const out: Record<string, LapDetectionConfig> = {};
      for (const [id, cfg] of Object.entries(parsed.bySession)) {
        if (isValidLapConfig(cfg)) out[id] = cfg;
      }
      return out;
    }
  } catch { /* ignore */ }
  return {};
}

/** Cap on persisted manual crossings — far above any real session. */
export const MAX_MANUAL_CROSSINGS = 10_000;

/** Shape-check a persisted lap config. Configs are applied at session load,
 *  so a corrupt / hand-edited one is dropped (the session falls back to
 *  defaultLapConfig) rather than trusted. */
export function isValidLapConfig(v: unknown): v is LapDetectionConfig {
  if (!v || typeof v !== "object") return false;
  const c = v as Record<string, unknown>;
  const obj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object";
  const str = (x: unknown) => typeof x === "string";
  const fin = (x: unknown) => typeof x === "number" && Number.isFinite(x);
  if (c.speedChannelId !== undefined && !str(c.speedChannelId)) return false;
  if (c.notesByIndex !== undefined && !obj(c.notesByIndex)) return false;
  if (c.trustByIndex !== undefined && !obj(c.trustByIndex)) return false;
  if (!["none", "gps_line", "beacon", "expression", "manual"].includes(c.mode as string)) return false;
  // Sub-configs may legitimately be absent (the dialog saves a mode switch
  // before its fields are touched; the detector treats that as no crossings),
  // but when present they must be well-formed.
  const g = c.gpsLine;
  if (g !== undefined && !(obj(g) && str(g.latChannelId) && str(g.lonChannelId)
      && fin(g.centerLat) && fin(g.centerLon) && fin(g.radiusM)
      && (g.headingDeg === undefined || g.headingDeg === null || fin(g.headingDeg)))) return false;
  const b = c.beacon;
  if (b !== undefined && !(obj(b) && str(b.channelId) && fin(b.threshold))) return false;
  const e = c.expression;
  if (e !== undefined && !(obj(e) && str(e.expression) && (e.expression as string).length <= 4000)) return false;
  const m = c.manual;
  if (m !== undefined && !(obj(m) && Array.isArray(m.crossingsUs)
      && m.crossingsUs.length <= MAX_MANUAL_CROSSINGS && m.crossingsUs.every(fin))) return false;
  return true;
}

export function saveLapConfig(sessionId: string, cfg: LapDetectionConfig): void {
  if (typeof localStorage === "undefined") return;
  const all = loadAllLapConfigs();
  all[sessionId] = cfg;
  const state: StoredState = { version: 1, bySession: all };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

export function loadLapConfig(sessionId: string): LapDetectionConfig | null {
  return loadAllLapConfigs()[sessionId] ?? null;
}

/** Best-guess default config for a freshly-loaded session. Picks gps_line
 *  mode when GPS channels exist, beacon mode when a `system.beacon` channel
 *  exists, else `none`. The user always has the chance to override via the
 *  Lap Config dialog. */
export function defaultLapConfig(store: ChannelStore): LapDetectionConfig {
  const has = (id: string) => store.get(id) !== undefined;
  // Prefer beacon if available — it's unambiguous.
  if (has("system.beacon")) {
    return {
      mode: "beacon",
      beacon: { channelId: "system.beacon", threshold: 0.5 },
      speedChannelId: pickSpeedChannel(store),
    };
  }
  if (has("gps.lat") && has("gps.lon")) {
    const center = pickGpsLineCenter(store);
    if (center) {
      return {
        mode: "gps_line",
        gpsLine: {
          latChannelId: "gps.lat", lonChannelId: "gps.lon",
          centerLat: center.lat, centerLon: center.lon,
          radiusM: 30,
        },
        speedChannelId: pickSpeedChannel(store),
      };
    }
  }
  return { mode: "none" };
}

/** Pick a speed channel for distance: the well-known ones in order, then any
 *  channel in a speed unit. One that never moves (a dead wheel, a GPS accuracy
 *  column) is only taken when nothing else is there. */
export function pickSpeedChannel(store: ChannelStore): string | undefined {
  const isSpeed = (m: { units: string }) => {
    const u = m.units.toLowerCase();
    return u === "m/s" || u === "km/h" || u === "kph" || u === "mph";
  };
  const known = [
    "gps.speed", "drivetrain.vehicle_speed", "drivetrain.driven_wheel_speed", "drivetrain.driving_wheel_speed",
    "vehicle.speed", "wheel.speed_avg", "engine.wheel_speed_avg",
  ].filter((id) => store.get(id) !== undefined);
  const rest = store.list().filter((m) => isSpeed(m) && !known.includes(m.id) && !/accuracy|limit|target/i.test(m.id + m.display_name)).map((m) => m.id);
  const all = [...known, ...rest];
  return all.find((id) => moves(store, id)) ?? all[0];
}

/** Whether a channel ever leaves its first value. */
function moves(store: ChannelStore, id: string): boolean {
  const v = store.column(id)?.values;
  if (!v) return false;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < v.length; i++) {
    const x = v[i]!;
    if (!Number.isFinite(x)) continue;
    if (x < lo) lo = x;
    if (x > hi) hi = x;
    if (hi - lo > 1e-6) return true;
  }
  return false;
}

/** Pick the GPS-line center as the median of valid GPS points. Returns null
 *  when no usable GPS data exists. The "median" is approximated as the
 *  midpoint of the bbox — good enough as a starting suggestion that the user
 *  will refine. */
function pickGpsLineCenter(store: ChannelStore): { lat: number; lon: number } | null {
  const lat = readChannel(store, "gps.lat");
  const lon = readChannel(store, "gps.lon");
  if (!lat || !lon) return null;
  let mnLa = Infinity, mxLa = -Infinity, mnLo = Infinity, mxLo = -Infinity, found = false;
  const n = Math.min(lat.length, lon.length);
  for (let i = 0; i < n; i++) {
    const la = lat[i]!, lo = lon[i]!;
    if (!Number.isFinite(la) || !Number.isFinite(lo)) continue;
    if (Math.abs(la) < 0.5 && Math.abs(lo) < 0.5) continue; // null island
    if (la < mnLa) mnLa = la; if (la > mxLa) mxLa = la;
    if (lo < mnLo) mnLo = lo; if (lo > mxLo) mxLo = lo;
    found = true;
  }
  if (!found) return null;
  return { lat: (mnLa + mxLa) / 2, lon: (mnLo + mxLo) / 2 };
}

function readChannel(store: ChannelStore, id: string): Float64Array | undefined {
  return store.column(id)?.values;
}

/** Build a LapInputs adapter that reads from a ChannelStore. Resampling
 *  cross-rate channels to the base group's time axis happens lazily — only
 *  when `resolve()` is called. */
export function lapInputsFor(store: ChannelStore): LapInputs {
  const groups = store.groups();
  if (groups.length === 0) {
    return {
      timeUs: new BigInt64Array(0),
      resolve: () => undefined,
      unitsOf: () => undefined,
    };
  }
  const base: RateGroup = groups.reduce((a, b) => (a.time.length >= b.time.length ? a : b));
  return {
    timeUs: base.time,
    resolve: (id: string) => {
      const c = store.column(id);
      if (!c) return undefined;
      const { group: g, values: col } = c;
      if (g.id === base.id) return col;
      // Cross-rate: resample to base.time via binary search.
      const out = new Float64Array(base.time.length);
      const t = g.time;
      for (let i = 0; i < base.time.length; i++) {
        const target = base.time[i]!;
        let lo = 0, hi = t.length;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (t[mid]! <= target) lo = mid + 1; else hi = mid;
        }
        const idx = Math.max(0, lo - 1);
        out[i] = col[idx]!;
      }
      return out;
    },
    unitsOf: (id: string) => (store.column(id)?.source ?? store.get(id))?.units,
  };
}
