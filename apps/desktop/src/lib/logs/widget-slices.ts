import { SPEED_CHANNEL_CANDIDATES, widgetRegistry, type OverlaySession, type Widget } from "@helios/widgets";
import type { ChannelSlice, TimeRange } from "@helios/store";
import type { LoadedSession } from "../session";
import type { TileSpec } from "../../workspaces/types";

/** The run's lap setup speed channel when it has it, else the first well known one. */
export function speedChannelFor(session: LoadedSession): string | undefined {
  const configured = session.lapConfig.speedChannelId;
  if (configured !== undefined && session.store.get(configured) !== undefined) return configured;
  return SPEED_CHANNEL_CANDIDATES.find((c) => session.store.get(c.id) !== undefined)?.id;
}

interface Sliced { slice: ChannelSlice; range: TimeRange }
const cache = new WeakMap<object, Map<string, { revision: number; sliced: Sliced }>>();

/** Columns one widget reads from one run. Cached until the run's data changes. */
export function sliceFor(session: LoadedSession, channels: readonly string[], needsSpeed: boolean, lastSample = true): Sliced {
  const range = session.store.extentUs();
  const known = [...new Set(channels)].filter((id) => session.store.column(id) !== null);
  if (needsSpeed) {
    const configured = session.lapConfig.speedChannelId;
    for (const id of [configured, ...SPEED_CHANNEL_CANDIDATES.map((c) => c.id)]) {
      if (id !== undefined && session.store.column(id) !== null && !known.includes(id)) known.push(id);
    }
  }
  const key = `${lastSample ? "" : "\u0001"}${known.join("\u0000")}`;
  let byKey = cache.get(session.store);
  if (!byKey) cache.set(session.store, (byKey = new Map()));
  const hit = byKey.get(key);
  if (hit && hit.revision === session.store.revision) return hit.sliced;
  const sliced = { slice: session.store.slice(known, { startUs: Math.floor(range.startUs), endUs: Math.ceil(range.endUs) + (lastSample ? 1 : 0) }), range };
  if (byKey.size > 24) byKey.clear();
  byKey.set(key, { revision: session.store.revision, sliced });
  return sliced;
}

export interface WidgetData {
  widget: Widget<unknown>;
  slice: ChannelSlice;
  range: TimeRange;
  overlays: OverlaySession[];
}

/**
 * What a widget tile draws: the run on screen, then every visible run that has any of its channels.
 * `lastSample: false` leaves out the sample at the very end of a run, as v6.7.2 did (classic).
 */
export function buildWidgetProps(spec: Pick<TileSpec, "widgetType" | "config">, primary: LoadedSession, visible: readonly LoadedSession[], lastSample = true): WidgetData | null {
  if (!widgetRegistry.has(spec.widgetType)) return null;
  const widget = widgetRegistry.get(spec.widgetType);
  const channels = widget.requiredChannels(spec.config);
  const needsSpeed = widget.requiresSpeed?.(spec.config) ?? false;
  const own = sliceFor(primary, channels, needsSpeed, lastSample);
  const overlays = visible
    .map((s) => ({ session: s, ...sliceFor(s, channels, needsSpeed, lastSample) }))
    .filter((e) => channels.length === 0 || channels.some((id) => e.slice.data.has(id)))
    .sort((a, b) => (a.session.id === primary.id ? -1 : b.session.id === primary.id ? 1 : 0))
    .map((e) => {
      const speedChannelId = speedChannelFor(e.session);
      return {
        id: e.session.id,
        label: e.session.label,
        color: e.session.color,
        slice: e.slice,
        range: e.range,
        isPrimary: e.session.id === primary.id,
        laps: e.session.laps,
        speedChannelId,
        speedChannelUnit: speedChannelId !== undefined ? e.session.store.get(speedChannelId)?.units : undefined,
      };
    });
  return { widget, slice: own.slice, range: own.range, overlays };
}
