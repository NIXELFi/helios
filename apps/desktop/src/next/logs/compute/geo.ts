/* Where the car was, without the points where the receiver did not know. */
import type { LoadedSession } from "../../../lib/session";
import { colOf, indexAt } from "./column";

export interface Track {
  us: Float64Array;
  /** Meters east and north of the middle of the run. */
  x: Float64Array;
  y: Float64Array;
  lat0: number;
  lon0: number;
}

const M_PER_DEG = 111_320;

export function gpsIds(s: LoadedSession): { lat: string; lon: string } {
  const g = s.lapConfig.gpsLine;
  return g && colOf(s.store, g.latChannelId) && colOf(s.store, g.lonChannelId)
    ? { lat: g.latChannelId, lon: g.lonChannelId }
    : { lat: "gps.lat", lon: "gps.lon" };
}

/** Some loggers write degrees times ten million. */
export const decodeDegrees = (v: number): number => {
  if (!Number.isFinite(v) || Math.abs(v) <= 1000) return v;
  return (v > 2_147_483_647 ? v - 4_294_967_296 : v) / 1e7;
};

export const goodFix = (lat: number, lon: number): boolean =>
  Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (Math.abs(lat) > 0.5 || Math.abs(lon) > 0.5);

const cache = new WeakMap<LoadedSession, { revision: number; track: Track | null; noFix: { startUs: number; endUs: number } | null }>();

function whole(s: LoadedSession) {
  const hit = cache.get(s);
  if (hit && hit.revision === s.store.revision) return hit;
  const ids = gpsIds(s);
  const la = colOf(s.store, ids.lat);
  const lo = colOf(s.store, ids.lon);
  const fix = colOf(s.store, "gps.fix_quality");
  let out: { revision: number; track: Track | null; noFix: { startUs: number; endUs: number } | null } = { revision: s.store.revision, track: null, noFix: null };
  if (la && lo) {
    const n = la.t.length;
    const us: number[] = [];
    const lats: number[] = [];
    const lons: number[] = [];
    let pLat = NaN;
    let pLon = NaN;
    let firstGood = NaN;
    const sameClock = lo.group === la.group;
    const fixMoves = fix ? hasNonZero(fix.v) : false;
    for (let i = 0; i < n; i++) {
      const a = decodeDegrees(la.v[i]!);
      const j = sameClock ? i : indexAt(lo.t, la.t[i]!);
      const b = decodeDegrees(j >= 0 ? lo.v[j]! : NaN);
      if (!goodFix(a, b)) continue;
      if (fixMoves) {
        const q = indexAt(fix!.t, la.t[i]!);
        if (q >= 0 && fix!.v[q] === 0) continue;
      }
      if (!Number.isFinite(firstGood)) firstGood = la.t[i]!;
      // A 10 Hz receiver held on a 100 Hz clock repeats itself: keep the moments it moved.
      if (a === pLat && b === pLon) continue;
      pLat = a;
      pLon = b;
      us.push(la.t[i]!);
      lats.push(a);
      lons.push(b);
    }
    if (us.length >= 8) {
      const lat0 = median(lats);
      const lon0 = median(lons);
      const k = Math.cos((lat0 * Math.PI) / 180) * M_PER_DEG;
      // One point far from its neighbours is a jump of the receiver, not of the car.
      const keep: number[] = [];
      for (let i = 0; i < us.length; i++) {
        const p = keep.length ? keep[keep.length - 1]! : -1;
        if (p >= 0) {
          const d = Math.hypot((lons[i]! - lons[p]!) * k, (lats[i]! - lats[p]!) * M_PER_DEG);
          if (d > 120 * Math.max(0.05, (us[i]! - us[p]!) / 1e6) + 5) {
            const q = i + 1;
            if (q < us.length && Math.hypot((lons[q]! - lons[i]!) * k, (lats[q]! - lats[i]!) * M_PER_DEG) > d * 0.5) continue;
          }
        }
        keep.push(i);
      }
      out = {
        revision: s.store.revision,
        track: {
          us: Float64Array.from(keep, (i) => us[i]!),
          x: Float64Array.from(keep, (i) => (lons[i]! - lon0) * k),
          y: Float64Array.from(keep, (i) => (lats[i]! - lat0) * M_PER_DEG),
          lat0, lon0,
        },
        noFix: firstGood - la.t[0]! > 2e6 ? { startUs: la.t[0]!, endUs: firstGood } : null,
      };
    }
  }
  cache.set(s, out);
  return out;
}

const hasNonZero = (v: Float64Array): boolean => {
  for (let i = 0; i < v.length; i++) if (v[i]! > 0) return true;
  return false;
};
function median(a: readonly number[]): number {
  const b = [...a].sort((x, y) => x - y);
  return b[b.length >> 1]!;
}

/** The leading stretch with no position. */
export const noFixOf = (s: LoadedSession) => whole(s).noFix;

export function cleanTrack(s: LoadedSession, startUs = -Infinity, endUs = Infinity): Track | null {
  const t = whole(s).track;
  if (!t) return null;
  if (startUs === -Infinity && endUs === Infinity) return t;
  const a = Math.max(0, indexAt(t.us, startUs));
  const b = Math.min(t.us.length, indexAt(t.us, endUs) + 2);
  return b - a < 2 ? null : { ...t, us: t.us.subarray(a, b), x: t.x.subarray(a, b), y: t.y.subarray(a, b) };
}

/** Position at a moment, between two fixes. Null where the receiver had none. */
export function posAt(t: Track, us: number): { x: number; y: number } | null {
  const n = t.us.length;
  if (!n || us < t.us[0]! - 1e6 || us > t.us[n - 1]! + 1e6) return null;
  const i = Math.max(0, Math.min(n - 1, indexAt(t.us, us)));
  if (i >= n - 1) return { x: t.x[n - 1]!, y: t.y[n - 1]! };
  const d = t.us[i + 1]! - t.us[i]!;
  if (d > 5e6 && us > t.us[i]! + 1e6 && us < t.us[i + 1]! - 1e6) return null;
  const f = d > 0 ? Math.max(0, Math.min(1, (us - t.us[i]!) / d)) : 0;
  return { x: t.x[i]! + (t.x[i + 1]! - t.x[i]!) * f, y: t.y[i]! + (t.y[i + 1]! - t.y[i]!) * f };
}

export const toLatLon = (t: Track, x: number, y: number) => ({
  lat: t.lat0 + y / M_PER_DEG,
  lon: t.lon0 + x / (Math.cos((t.lat0 * Math.PI) / 180) * M_PER_DEG),
});

export interface Fit { k: number; X: (x: number) => number; Y: (y: number) => number; ix: (X: number) => number; iy: (Y: number) => number }

/** Equal aspect, north up, centered. */
export function fitTrack(t: Pick<Track, "x" | "y">, w: number, h: number, pad: { l: number; r: number; t: number; b: number }): Fit {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < t.x.length; i++) {
    const x = t.x[i]!, y = t.y[i]!;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  const W = Math.max(1, w - pad.l - pad.r);
  const H = Math.max(1, h - pad.t - pad.b);
  const k = Math.min(W / Math.max(1, x1 - x0), H / Math.max(1, y1 - y0));
  const ox = pad.l + (W - k * (x1 - x0)) / 2 - k * x0;
  const oy = pad.t + (H - k * (y1 - y0)) / 2 + k * y1;
  return { k, X: (x) => ox + k * x, Y: (y) => oy - k * y, ix: (X) => (X - ox) / k, iy: (Y) => (oy - Y) / k };
}

/** The moment of the closest point of the track, and how far that is, in meters. */
export function nearest(t: Track, x: number, y: number, startUs = -Infinity, endUs = Infinity): { us: number; d: number; i: number } | null {
  let best: { us: number; d: number; i: number } | null = null;
  for (let i = 0; i < t.us.length; i++) {
    const u = t.us[i]!;
    if (u < startUs || u > endUs) continue;
    const d = Math.hypot(t.x[i]! - x, t.y[i]! - y);
    if (!best || d < best.d) best = { us: u, d, i };
  }
  return best;
}

/** Compass heading of travel at a point, degrees. */
export function headingAt(t: Track, i: number): number {
  const a = Math.max(0, i - 3);
  const b = Math.min(t.us.length - 1, i + 3);
  const h = (Math.atan2(t.x[b]! - t.x[a]!, t.y[b]! - t.y[a]!) * 180) / Math.PI;
  return (h + 360) % 360;
}
