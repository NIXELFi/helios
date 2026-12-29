import { useCallback, useEffect, useRef, useState } from "react";
import type { Map as MapLibreMap, StyleSpecification } from "maplibre-gl";
import type { ChannelSlice } from "@helios/store";
import type { GpsPickRequest } from "@helios/lib";
import type { WidgetRenderProps, OverlaySession } from "../types";
import { setupCanvas, canvasLogicalSize } from "../lib/canvas-helpers";
import { useResizeObserver } from "../lib/use-resize-observer";
import { detectTrackLabels, SENSITIVITY_PRESETS, type Sensitivity, type TrackLabel } from "./turns";

import { tc, tca } from "@helios/ui";
import { sessionsKey } from "../lib/sessions-key";
/** maplibre-gl (plus its stylesheet) is ~780 KB minified — bigger than the
 *  rest of the widget package put together — and only the `basemap !== "none"`
 *  modes ever touch it. Loading it statically put all of it in the app's main
 *  chunk, so every launch parsed a map engine most sessions never open. It is
 *  now imported the first time a GPS widget actually needs a basemap, and the
 *  promise is memoised so a second widget reuses the same module. */
type MapLibreModule = typeof import("maplibre-gl");
let maplibrePromise: Promise<MapLibreModule> | null = null;
function loadMaplibre(): Promise<MapLibreModule> {
  return (maplibrePromise ??= Promise.all([
    import("maplibre-gl"),
    import("maplibre-gl/dist/maplibre-gl.css"),
  ]).then(([m]) => (m as unknown as { default?: MapLibreModule }).default ?? m));
}

export type BasemapMode = "none" | "dark" | "satellite" | "custom";

export type LabelsMode = "none" | "turns" | "turns_and_straights";

/** Channel id we look up automatically as the cornering signal source.
 *  When the primary session has this channel populated, the turn detector
 *  uses |lat_g| (chassis-frame, robust against GPS noise) instead of GPS
 *  path curvature. */
const LAT_G_CHANNEL_ID = "imu.lat_g";

export interface GpsTrackConfig {
  latChannelId: string;
  lonChannelId: string;
  /** Track line color in single-session mode. Ignored when more than one
   *  session is visible (each session uses its own palette color) or when
   *  colorByChannelId is set (gradient takes over). */
  color?: string;
  /** optional: color the track by this channel's value (single-session only) */
  colorByChannelId?: string;
  /** when colorBy is set: gradient stops min..max */
  colorMin?: number;
  colorMax?: number;
  /** Basemap mode: 'none' = dark canvas with normalized projection (the v2.1
   *  default); 'dark' = CARTO Dark Matter raster tiles; 'satellite' = Esri
   *  World Imagery; 'custom' = caller-supplied tile URL template. */
  basemap?: BasemapMode;
  /** Tile URL template (e.g. https://example.com/{z}/{x}/{y}.png) used when
   *  basemap === 'custom'. Ignored otherwise. */
  customTileUrl?: string;
  /** Auto-detect turn (and optionally straight) segments from GPS curvature
   *  and label them T1, T2, … / S1, S2, … on the track. Mirrors MoTeC's
   *  track-map labeling. Computed from the primary session only — overlaid
   *  sessions of the same track will sit under the same labels anyway.
   *  Detector prefers `imu.lat_g` (chassis-frame cornering force) when it
   *  exists in the session, falling back to a GPS-curvature signal with a
   *  lookahead window. */
  labels?: LabelsMode;
  /** How aggressive the turn detector is. "low" wants a sustained, hard
   *  corner; "high" picks up subtle bends. Defaults to medium. */
  labelSensitivity?: Sensitivity;
}

interface SessionRaw {
  session: OverlaySession;
  lat: Float64Array;
  lon: Float64Array;
  n: number;
}

interface NormBbox { minLat: number; maxLat: number; minLon: number; maxLon: number }

const PAD = 16;

/** MoTeC ADL exports GPS as signed int32 micro-degrees, but the CSV writer
 *  renders them as unsigned, so a real -111.93° longitude comes out as
 *  "3175683584" (= 4294967296 - 1119283712). Detect any value whose
 *  magnitude is way past legal degrees and reinterpret it as int32 then
 *  scale by 1e-7. Values already in legal degree range pass through. */
const INT32_MAX = 2_147_483_647;
const UINT32_RANGE = 4_294_967_296;
function decodeGpsValue(v: number): number {
  if (!Number.isFinite(v) || Math.abs(v) <= 1000) return v;
  const signed = v > INT32_MAX ? v - UINT32_RANGE : v;
  return signed / 1e7;
}

/** Return a copy of the array with the MoTeC int32-as-uint32 fixup applied
 *  per element. Allocates only when at least one value triggers the
 *  threshold, so well-formed feeds (synthetic data, fresh sensors) stay
 *  zero-copy. */
function decodeGpsArray(src: Float64Array): Float64Array {
  let needs = false;
  for (let i = 0; i < src.length; i++) {
    if (Math.abs(src[i]!) > 1000) { needs = true; break; }
  }
  if (!needs) return src;
  const out = new Float64Array(src.length);
  for (let i = 0; i < src.length; i++) out[i] = decodeGpsValue(src[i]!);
  return out;
}

/** Convert a bbox to MapLibre LngLatBoundsLike, but only if the lat/lon
 *  values are in legal range. Returns undefined for invalid bboxes (caller
 *  should skip the basemap fit and surface a warning). MapLibre's Map
 *  constructor throws synchronously when bounds contain a lat outside
 *  [-90, 90], so this gate has to live before construction. */
function bboxToBounds(
  bbox: NormBbox | null,
): [[number, number], [number, number]] | undefined {
  if (!bbox) return undefined;
  if (bbox.minLat < -90 || bbox.maxLat > 90) return undefined;
  if (bbox.minLon < -180 || bbox.maxLon > 180) return undefined;
  return [[bbox.minLon, bbox.minLat], [bbox.maxLon, bbox.maxLat]];
}

function buildStyle(mode: BasemapMode, customTileUrl: string | undefined): StyleSpecification {
  if (mode === "dark") {
    return {
      version: 8,
      sources: {
        base: {
          type: "raster",
          tiles: [
            "https://a.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png",
            "https://b.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png",
            "https://c.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png",
          ],
          tileSize: 256,
          attribution: "© OpenStreetMap contributors © CARTO",
        },
      },
      layers: [{ id: "base", type: "raster", source: "base" }],
    };
  }
  if (mode === "satellite") {
    return {
      version: 8,
      sources: {
        base: {
          type: "raster",
          tiles: [
            "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
          ],
          tileSize: 256,
          attribution: "Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community",
        },
      },
      layers: [{ id: "base", type: "raster", source: "base" }],
    };
  }
  if (mode === "custom" && customTileUrl) {
    return {
      version: 8,
      sources: {
        base: { type: "raster", tiles: [customTileUrl], tileSize: 256 },
      },
      layers: [{ id: "base", type: "raster", source: "base" }],
    };
  }
  // Fallback (shouldn't normally render — mode === 'none' is handled outside).
  return {
    version: 8,
    sources: {},
    layers: [{ id: "bg", type: "background", paint: { "background-color": tc("panel") } }],
  };
}

export function GpsTrackRender(props: WidgetRenderProps<GpsTrackConfig>) {
  const { config, slice, cursorEmitter, timeRange, overlays, gpsPickerEmitter } = props;
  const containerRef = useRef<HTMLDivElement>(null);
  const mapDivRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const tRef = useRef<number>(cursorEmitter.get());
  const sessionRawsRef = useRef<SessionRaw[]>([]);
  const normBboxRef = useRef<NormBbox | null>(null);
  // Live mirror of any active "pick a coordinate" request. While set, the
  // widget swaps its click semantics: instead of scrubbing the cursor we
  // project the click pixel back to lat/lon and emit through the picker.
  const [pickRequest, setPickRequest] = useState<GpsPickRequest | null>(
    gpsPickerEmitter?.get() ?? null,
  );
  const pickRequestRef = useRef<GpsPickRequest | null>(pickRequest);
  pickRequestRef.current = pickRequest;
  /** True when the computed bbox is real (some session had GPS) but its
   *  lat/lon values fell outside legal ranges. Surfaced in the canvas
   *  overlay as a diagnostic so the user knows the basemap can't frame. */
  const bboxRejectedRef = useRef<boolean>(false);
  /** Cached track labels keyed by data — only recomputed when the primary
   *  session's data or the labels mode changes, not on every cursor frame. */
  const labelsRef = useRef<TrackLabel[]>([]);
  const labelsCacheKeyRef = useRef<string>("");
  /** Indirection so long-lived callbacks (cursor sub, resize, map move) always
   *  invoke the LATEST `draw` closure rather than a stale capture. */
  const drawRef = useRef<() => void>(() => {});
  drawRef.current = draw;  // assigned every render

  // Synthesize a single-overlay fallback for callers that haven't passed `overlays`.
  const visible: OverlaySession[] = overlays && overlays.length > 0
    ? overlays
    : [{ id: "primary", label: "primary", color: "#4FC3F7", slice, range: timeRange, isPrimary: true }];

  const basemap: BasemapMode = config.basemap ?? "none";
  const useMap = basemap !== "none";

  // Cursor subscription
  useEffect(() => {
    const off = cursorEmitter.subscribe((t) => {
      tRef.current = t;
      drawRef.current();
    });
    return off;
  }, [cursorEmitter]);

  // Redraw + (when basemap on) refit when slice/config/overlays change.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    fitBoundsToData();
    drawRef.current();
  }, [slice, config, sessionsKey(visible)]);

  // Resize: maplibre needs an explicit `resize()` and so does our canvas.
  const onResize = useCallback(() => {
    if (mapRef.current) mapRef.current.resize();
    drawRef.current();
  }, []);
  useResizeObserver(containerRef, onResize);

  // Mount/teardown/style-swap of the MapLibre instance based on basemap mode.
  useEffect(() => {
    const div = mapDivRef.current;
    if (!useMap || !div) {
      // Going back to 'none' — tear down if it exists.
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
      drawRef.current();
      return;
    }

    if (mapRef.current) {
      mapRef.current.setStyle(buildStyle(basemap, config.customTileUrl));
      mapRef.current.once("styledata", () => {
        mapRef.current?.resize();
        fitBoundsToData();
        drawRef.current();
      });
      return;
    }

    // No map yet: fetch the engine, then build. `cancelled` guards the gap —
    // a widget that unmounts (or flips basemap) while the chunk is in flight
    // must never end up with an orphan Map that nothing tears down.
    let cancelled = false;
    void loadMaplibre().then((maplibregl) => {
      if (cancelled) return;
      // A concurrent effect run may already have built one; never build twice.
      if (mapRef.current) return;
      const container = mapDivRef.current;
      if (!container) return;

      // Compute initial bounds up-front so the map opens already framed on
      // the GPS data instead of flashing at zoom 0 / world view. fitBounds
      // after-the-fact races the container's first layout, which left the
      // map showing the whole earth on first paint.
      const { bbox } = buildSessionRaws();
      const initialBounds = bboxToBounds(bbox);

      let map: MapLibreMap;
      try {
        map = new maplibregl.Map({
          container,
          style: buildStyle(basemap, config.customTileUrl),
          attributionControl: { compact: true },
          // Read-only basemap: keeps the canvas overlay's click/drag scrub
          // semantics intact across all GPS interactions. fitBounds drives
          // the framing; user does not pan or zoom the basemap directly.
          interactive: false,
          fadeDuration: 0,
          bounds: initialBounds,
          // Tile providers cap out around z18 (CARTO) / z19 (Esri). FSAE
          // tracks are ~90m across, which would push fitBounds to z21+ —
          // beyond any tile source's maxzoom, leaving an empty (dark) map.
          // Cap at z18 so we always have tiles even on the smallest tracks.
          maxZoom: 18,
          fitBoundsOptions: { padding: 24, animate: false, duration: 0, maxZoom: 18 },
        });
      } catch (e) {
        // Surface construction failures (e.g. WebGL unavailable). The previous
        // silent-swallow catch was meant for jsdom but masked real runtime
        // errors in the running app — the test env now uses a vi.mock so the
        // catch is no longer load-bearing for tests.
        console.error("[helios/gps-track] maplibre Map construction failed:", e);
        return;
      }
      mapRef.current = map;
      map.on("error", (ev) => console.error("[helios/gps-track] maplibre error:", ev));
      map.on("load", () => {
        map.resize();
        fitBoundsToData();
        drawRef.current();
      });
      // Repaint our overlay canvas whenever the map view changes.
      map.on("move", () => drawRef.current());
      map.on("zoom", () => drawRef.current());
      map.on("rotate", () => drawRef.current());
      map.on("pitch", () => drawRef.current());
      // The map only exists now, so refresh the overlay against it.
      fitBoundsToData();
      drawRef.current();
    }).catch((e) => {
      console.error("[helios/gps-track] maplibre failed to load:", e);
    });
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [useMap, basemap, config.customTileUrl]);

  // Final unmount cleanup.
  useEffect(() => () => {
    if (mapRef.current) {
      mapRef.current.remove();
      mapRef.current = null;
    }
  }, []);

  // Mirror picker state so click handling can branch.
  useEffect(() => {
    if (!gpsPickerEmitter) return;
    return gpsPickerEmitter.subscribeState((req) => setPickRequest(req));
  }, [gpsPickerEmitter]);

  // Esc cancels an active pick.
  useEffect(() => {
    if (!pickRequest || !gpsPickerEmitter) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") gpsPickerEmitter.cancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pickRequest, gpsPickerEmitter]);

  /** Invert pixel → (lat, lon). Uses MapLibre when basemap is active so the
   *  unprojection matches what the user sees on the basemap; otherwise
   *  inverts the cached normalized-bbox projection. Returns null when no
   *  GPS data is loaded yet (bbox not computed). */
  function unprojectPixel(localX: number, localY: number, w: number, h: number): { lat: number; lon: number } | null {
    if (useMap && mapRef.current) {
      try {
        const ll = mapRef.current.unproject([localX, localY]);
        return { lat: ll.lat, lon: ll.lng };
      } catch { /* fall through */ }
    }
    const bbox = normBboxRef.current;
    if (!bbox) return null;
    const xN = (localX - PAD) / Math.max(1, w - PAD * 2);
    const yN = (localY - PAD) / Math.max(1, h - PAD * 2);
    const lon = bbox.minLon + xN * (bbox.maxLon - bbox.minLon);
    const lat = bbox.maxLat - yN * (bbox.maxLat - bbox.minLat);
    return { lat, lon };
  }

  // Click/drag — branches on whether a picker is armed:
  //   armed  → next click projects back to lat/lon and emits to the picker
  //   normal → click + drag scrubs the cursor to the nearest GPS sample
  useEffect(() => {
    const c = canvasRef.current; if (!c) return;
    let dragging = false;
    const emitScrubFromEvent = (e: PointerEvent) => {
      const raws = sessionRawsRef.current; if (raws.length === 0) return;
      const rect = c.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const w = rect.width, h = rect.height;
      let best: { session: OverlaySession; idx: number } | null = null;
      let bestD = Infinity;
      for (const r of raws) {
        for (let i = 0; i < r.n; i++) {
          const pt = projectPoint(r.lat[i]!, r.lon[i]!, w, h);
          const dx = pt.x - mx, dy = pt.y - my;
          const d = dx * dx + dy * dy;
          if (d < bestD) { bestD = d; best = { session: r.session, idx: i }; }
        }
      }
      if (!best) return;
      const tUs = Number(best.session.slice.time[best.idx] ?? 0n);
      cursorEmitter.emit(tUs);
    };
    const emitPickFromEvent = (e: PointerEvent) => {
      if (!gpsPickerEmitter) return;
      const rect = c.getBoundingClientRect();
      const localX = e.clientX - rect.left;
      const localY = e.clientY - rect.top;
      const ll = unprojectPixel(localX, localY, rect.width, rect.height);
      if (!ll) return;
      gpsPickerEmitter.emitResult(ll.lat, ll.lon);
    };
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      if (pickRequestRef.current) {
        emitPickFromEvent(e);
        return;
      }
      dragging = true;
      c.setPointerCapture(e.pointerId);
      emitScrubFromEvent(e);
    };
    const onMove = (e: PointerEvent) => {
      if (dragging && !pickRequestRef.current) emitScrubFromEvent(e);
    };
    const onUp = (e: PointerEvent) => {
      dragging = false;
      if (c.hasPointerCapture(e.pointerId)) c.releasePointerCapture(e.pointerId);
    };
    c.addEventListener("pointerdown", onDown);
    c.addEventListener("pointermove", onMove);
    c.addEventListener("pointerup", onUp);
    c.addEventListener("pointercancel", onUp);
    return () => {
      c.removeEventListener("pointerdown", onDown);
      c.removeEventListener("pointermove", onMove);
      c.removeEventListener("pointerup", onUp);
      c.removeEventListener("pointercancel", onUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cursorEmitter, gpsPickerEmitter]);

  /** Compute the union lat/lon bbox over every visible session that has a
   *  real GPS track. Sessions whose values cluster around (0,0) (no GPS fix
   *  in the export) are excluded so they don't poison the bbox. */
  function buildSessionRaws(): { raws: SessionRaw[]; bbox: NormBbox | null } {
    const raws: SessionRaw[] = [];
    let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
    for (const session of visible) {
      const s: ChannelSlice = session.slice;
      const rawLat = s.data.get(config.latChannelId);
      const rawLon = s.data.get(config.lonChannelId);
      if (!rawLat || !rawLon) continue;
      // Decode MoTeC's broken int32-as-uint32 GPS encoding before anything
      // else looks at the values. Pure passthrough for already-clean data.
      const lat = decodeGpsArray(rawLat);
      const lon = decodeGpsArray(rawLon);
      const n = Math.min(lat.length, lon.length);
      if (n === 0) continue;
      let mnLa = Infinity, mxLa = -Infinity, mnLo = Infinity, mxLo = -Infinity;
      for (let i = 0; i < n; i++) {
        const la = lat[i]!, lo = lon[i]!;
        if (la < mnLa) mnLa = la; if (la > mxLa) mxLa = la;
        if (lo < mnLo) mnLo = lo; if (lo > mxLo) mxLo = lo;
      }
      const nullIsland = Math.abs(mnLa) < 1 && Math.abs(mxLa) < 1
                      && Math.abs(mnLo) < 1 && Math.abs(mxLo) < 1;
      if (nullIsland) continue;
      raws.push({ session, lat, lon, n });
      if (mnLa < minLat) minLat = mnLa;
      if (mxLa > maxLat) maxLat = mxLa;
      if (mnLo < minLon) minLon = mnLo;
      if (mxLo > maxLon) maxLon = mxLo;
    }
    if (raws.length === 0) return { raws: [], bbox: null };
    return { raws, bbox: { minLat, maxLat, minLon, maxLon } };
  }

  /** Fit the MapLibre map to the union GPS bbox (if a map is mounted).
   *  Calls resize() first so a container that finished laying out *after*
   *  Map construction (common: map appears via state toggle) gets correct
   *  viewport dimensions before fitBounds calculates the camera. */
  function fitBoundsToData() {
    const map = mapRef.current; if (!map) return;
    const { bbox } = buildSessionRaws();
    const bounds = bboxToBounds(bbox);
    if (!bounds) return;
    try {
      map.resize();
      map.fitBounds(bounds, { padding: 24, duration: 0, animate: false, maxZoom: 18 });
    } catch (_e) { /* map may not be ready yet */ }
  }

  /** Project a (lat, lon) to canvas-pixel coords. Routes through MapLibre
   *  when a basemap is active, else through the cached normalized bbox. */
  function projectPoint(lat: number, lon: number, w: number, h: number): { x: number; y: number } {
    const map = mapRef.current;
    if (useMap && map) {
      try {
        const p = map.project([lon, lat]);
        return { x: p.x, y: p.y };
      } catch { /* fall through to normalized */ }
    }
    const bbox = normBboxRef.current;
    if (!bbox) return { x: 0, y: 0 };
    const xN = (lon - bbox.minLon) / Math.max(1e-12, bbox.maxLon - bbox.minLon);
    const yN = 1 - (lat - bbox.minLat) / Math.max(1e-12, bbox.maxLat - bbox.minLat);
    return {
      x: PAD + xN * (w - PAD * 2),
      y: PAD + yN * (h - PAD * 2),
    };
  }

  function findIndexForTime(s: ChannelSlice, tUs: number, n: number): number {
    const t = BigInt(Math.round(tUs));
    let lo = 0, hi = s.time.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (s.time[mid]! <= t) lo = mid + 1; else hi = mid;
    }
    return Math.max(0, Math.min(n - 1, lo - 1));
  }

  function draw() {
    const c = canvasRef.current; if (!c) return;
    const ctx = setupCanvas(c);
    const { w, h } = canvasLogicalSize(c);
    ctx.clearRect(0, 0, w, h);

    const { raws, bbox } = buildSessionRaws();
    sessionRawsRef.current = raws;
    normBboxRef.current = bbox;
    bboxRejectedRef.current = bbox !== null && bboxToBounds(bbox) === undefined;

    // Recompute track labels only when the primary session's data, the labels
    // mode, or the sensitivity have changed — not on every cursor frame.
    // The cache key encodes everything that affects the result.
    const labelsMode: LabelsMode = config.labels ?? "none";
    const sensitivity: Sensitivity = config.labelSensitivity ?? "medium";
    const primary = raws[0];
    const cacheKey = primary
      ? `${primary.session.id}:${primary.n}:${labelsMode}:${sensitivity}`
      : `none:${labelsMode}:${sensitivity}`;
    if (cacheKey !== labelsCacheKeyRef.current) {
      labelsCacheKeyRef.current = cacheKey;
      if (labelsMode === "none" || !primary) {
        labelsRef.current = [];
      } else {
        // Look up the lateral G channel from the primary session if
        // available — way more reliable than GPS curvature on noisy data.
        const latG = primary.session.slice.data.get(LAT_G_CHANNEL_ID);
        const opts = {
          ...SENSITIVITY_PRESETS[sensitivity],
          emitStraights: labelsMode === "turns_and_straights",
        };
        labelsRef.current = detectTrackLabels(
          primary.lat,
          primary.lon,
          primary.session.slice.time,
          opts,
          latG,
        );
      }
    }

    if (raws.length === 0) {
      ctx.fillStyle = tc("dim"); ctx.font = "12px Inter, system-ui, sans-serif";
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText("no GPS data", w / 2, h / 2);
      return;
    }

    const isMulti = visible.length > 1;
    const colorByEnabled = !isMulti && config.colorByChannelId
      && config.colorMin !== undefined && config.colorMax !== undefined;

    for (const r of raws) {
      const px = (i: number) => projectPoint(r.lat[i]!, r.lon[i]!, w, h);

      if (colorByEnabled) {
        const colorBy = r.session.slice.data.get(config.colorByChannelId!);
        const span = config.colorMax! - config.colorMin!;
        ctx.lineWidth = 2.5;
        for (let i = 1; i < r.n; i++) {
          const t = Math.max(0, Math.min(1, ((colorBy?.[i] ?? 0) - config.colorMin!) / span));
          ctx.strokeStyle = lerpColor("#26A69A", "#FFB800", t);
          const a = px(i - 1), b = px(i);
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      } else {
        ctx.strokeStyle = !isMulti && config.color ? config.color : r.session.color;
        ctx.lineWidth = r.session.isPrimary ? 2.5 : 1.5;
        ctx.beginPath();
        const first = px(0);
        ctx.moveTo(first.x, first.y);
        for (let i = 1; i < r.n; i++) {
          const p = px(i);
          ctx.lineTo(p.x, p.y);
        }
        ctx.stroke();
      }

      // Cursor dot for this session.
      const idx = findIndexForTime(r.session.slice, tRef.current, r.n);
      const cur = px(idx);
      ctx.fillStyle = !isMulti && config.color ? config.color : r.session.color;
      ctx.beginPath();
      ctx.arc(cur.x, cur.y, r.session.isPrimary ? 5 : 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = tc("base"); ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    // Track labels (turns / straights) — drawn AFTER the polylines so they
    // sit on top of the trace, but BEFORE the status text so the status
    // text never gets covered.
    if (labelsRef.current.length > 0) {
      for (const label of labelsRef.current) {
        const p = projectPoint(label.lat, label.lon, w, h);
        const isTurn = label.kind === "turn";
        const fontPx = isTurn ? 12 : 10;
        ctx.font = `bold ${fontPx}px Inter, system-ui, sans-serif`;
        const textW = ctx.measureText(label.text).width;
        const padX = 4, padY = 2;
        const boxW = textW + padX * 2, boxH = fontPx + padY * 2;
        const bx = p.x - boxW / 2, by = p.y - boxH / 2;
        // Pill background — slightly darker for turns, dimmer for straights.
        ctx.fillStyle = isTurn ? tca("base", 0.85) : tca("base", 0.65);
        ctx.fillRect(bx, by, boxW, boxH);
        ctx.strokeStyle = isTurn ? "#FFC627" : tc("muted");
        ctx.lineWidth = 1;
        ctx.strokeRect(bx + 0.5, by + 0.5, boxW - 1, boxH - 1);
        ctx.fillStyle = isTurn ? "#FFC627" : tc("text");
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(label.text, p.x, p.y + 0.5);
      }
    }

    // Status label
    ctx.fillStyle = useMap ? tc("text") : tc("dim");
    ctx.font = "10px Inter, system-ui, sans-serif";
    ctx.textAlign = "left"; ctx.textBaseline = "top";
    const totalPts = raws.reduce((s, p) => s + p.n, 0);
    const labelHint = labelsRef.current.length > 0
      ? ` · ${labelsRef.current.filter((l) => l.kind === "turn").length} turns`
      : "";
    ctx.fillText(
      `GPS · ${raws.length} session${raws.length === 1 ? "" : "s"} · ${totalPts} pts${labelHint}`,
      6, 6,
    );

    // Diagnostic for the most common basemap-broken case: a session has
    // lat/lon that look swapped or are outside legal ranges, which makes
    // MapLibre refuse to frame.
    if (useMap && bbox && bboxRejectedRef.current) {
      ctx.fillStyle = "#EF5350";
      ctx.textBaseline = "top";
      ctx.fillText(
        `basemap can't frame: lat ${bbox.minLat.toFixed(2)}…${bbox.maxLat.toFixed(2)}, lon ${bbox.minLon.toFixed(2)}…${bbox.maxLon.toFixed(2)} (out of legal range — try swapping latChannelId / lonChannelId in config)`,
        6, 22,
      );
    }
  }

  return (
    <div ref={containerRef} className="relative w-full h-full bg-helios-panel overflow-hidden">
      {useMap && (
        <div ref={mapDivRef} className="absolute inset-0" />
      )}
      <canvas
        ref={canvasRef}
        className={
          "absolute inset-0 w-full h-full pointer-events-auto " +
          (pickRequest ? "cursor-crosshair" : "cursor-crosshair")
        }
        style={{ background: useMap ? "transparent" : undefined }}
      />
      <div className="absolute top-1 right-1 flex gap-1 text-[10px] uppercase tracking-wider text-helios-dim bg-helios-base/80 px-1.5 py-0.5 rounded-sm pointer-events-none select-none">
        <span>basemap</span>
        <span className="text-asu-gold">{basemap}</span>
      </div>
      {pickRequest && (
        <>
          {/* Pulsing yellow border to draw the eye to this widget when armed
              — without it, a user with several tiles open might miss which
              one is awaiting the click. */}
          <div className="absolute inset-0 pointer-events-none border-2 border-asu-gold animate-pulse" />
          <div className="absolute top-2 left-1/2 -translate-x-1/2 bg-asu-gold text-helios-on-gold text-[11px] font-semibold px-3 py-1 rounded-sm pointer-events-none shadow-lg">
            {pickRequest.prompt} · Esc to cancel
          </div>
        </>
      )}
    </div>
  );
}

function lerpColor(aHex: string, bHex: string, t: number): string {
  const a = hex2(aHex), b = hex2(bHex);
  const r = Math.round(a.r + (b.r - a.r) * t);
  const g = Math.round(a.g + (b.g - a.g) * t);
  const bl = Math.round(a.b + (b.b - a.b) * t);
  return `rgb(${r},${g},${bl})`;
}
function hex2(h: string) {
  const v = parseInt(h.slice(1), 16);
  return { r: (v >> 16) & 0xff, g: (v >> 8) & 0xff, b: v & 0xff };
}
