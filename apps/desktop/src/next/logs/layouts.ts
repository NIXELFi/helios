/* Stacks of panes. Their own key: the shipped workspaces are read, never written. */
import { BUILTIN_WIDGET_TYPES, widgetRegistry } from "@helios/widgets";
import { loadWorkspaces } from "../../lib/workspace-storage";
import type { TileSpec, Workspace, WidgetType } from "../../workspaces/types";

export type Pane =
  | { id: string; kind: "delta"; h: number }
  | { id: string; kind: "trace"; channels: string[]; h: number; range?: [number, number]; /** Laid over each other, each on its own scale: a channel's own, from a classic layout. `range` wins. */ ranges?: Record<string, [number, number]> }
  /** Corners of the car as lanes on one scale. */
  | { id: string; kind: "lanes"; channels: string[]; h: number; name: string }
  | WidgetPane
  /** Gauges side by side. */
  | { id: string; kind: "row"; items: WidgetPane[]; h: number };

export interface WidgetPane { id: string; kind: "widget"; type: WidgetType; config: TileSpec["config"]; h: number; title?: string }

/** Small enough to stand beside another. */
export const GAUGES: ReadonlySet<string> = new Set(["numeric_readout", "round_gauge", "bar_gauge", "tire_grid", "steering_wheel"]);

export interface Layout {
  id: string;
  label: string;
  panes: Pane[];
  /** From a shipped workspace of this id. */
  from?: string;
  /** Tiles that were not carried over, by their own name. */
  skipped?: string[];
  built?: boolean;
}

export const LAYOUTS_KEY = "helios.logs.layouts.v1";
export const CURRENT_KEY = "helios.logs.layout.v1";

let n = 0;
export const paneId = (): string => `p${Date.now().toString(36)}${(n++).toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;

const tr = (id: string, h: number): Pane => ({ id: `${id}`, kind: "trace", channels: [id], h });
const lanes = (key: string, name: string, stem: string, h = 168): Pane => ({ id: key, kind: "lanes", name, channels: ["fl", "fr", "rl", "rr"].map((c) => `${stem}_${c}`), h });

/** Candidates in order: the first one the run has is used, so a Link log and a MoTeC log both fill the layout. */
export const ALIASES: Record<string, readonly string[]> = {
  "drivetrain.vehicle_speed": ["drivetrain.vehicle_speed", "gps.speed", "drivetrain.driven_wheel_speed", "vehicle.speed", "sim.vel_long"],
  "chassis.steering_angle": ["chassis.steering_angle", "sim.road_wheel_deg"],
  "brake.front_pressure": ["brake.front_pressure", "brake.driver_load"],
};

/** TPS and APS are never neighbours. */
export const builtins = (): Layout[] => [
  { id: "driver", label: "Driver", built: true, panes: [{ id: "delta", kind: "delta", h: 84 }, tr("drivetrain.vehicle_speed", 124), tr("engine.aps", 84), tr("brake.front_pressure", 76), tr("engine.tps", 84), tr("chassis.steering_angle", 64), tr("engine.oil_pressure", 83)] },
  { id: "health", label: "Engine health", built: true, panes: [tr("engine.rpm", 110), tr("engine.oil_pressure", 96), tr("engine.oil_temp", 72), tr("engine.water_temp", 72), tr("engine.fuel_pressure", 72), tr("engine.lambda", 80), tr("engine.battery_voltage", 64)] },
  { id: "brakes", label: "Brakes", built: true, panes: [{ id: "delta", kind: "delta", h: 84 }, tr("drivetrain.vehicle_speed", 110), tr("brake.front_pressure", 110), tr("brake.rear_pressure", 110), tr("imu.long_g", 84), lanes("wheels", "Wheel speed", "drivetrain.wheel_speed", 140)] },
  { id: "dampers", label: "Dampers", built: true, panes: [tr("drivetrain.vehicle_speed", 84), lanes("travel", "Suspension travel", "suspension.travel", 220), tr("imu.lat_g", 84), tr("imu.vert_g", 84), tr("chassis.steering_angle", 64)] },
];

const WIDGET_H: Partial<Record<WidgetType, number>> = {
  engine_bar: 72, numeric_readout: 84, bar_gauge: 96, round_gauge: 150, steering_wheel: 220, tire_grid: 200, gps_track: 320, xy_plot: 320,
  histogram: 220, fft: 220, channel_report: 240, time_report: 240, sector_table: 240, lap_panel: 240, values_table: 220, zone_stats: 160, strip_chart: 180, lap_delta: 110,
};
export const widgetHeight = (t: WidgetType): number => WIDGET_H[t] ?? 200;

const str = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** One tile of a shipped workspace. Null: not carried over. */
export function paneFromTile(t: TileSpec): Pane[] | null {
  if (!t || typeof t !== "object" || !widgetRegistry.has(t.widgetType)) return null;
  const c = (t.config ?? {}) as unknown as Record<string, unknown>;
  if (t.widgetType === "alarm_panel") return null;
  if (t.widgetType === "tire_grid" && /"tires\./.test(JSON.stringify(c))) return null;
  if (t.widgetType === "lap_delta") return [{ id: paneId(), kind: "delta", h: 84 }];
  if (t.widgetType === "strip_chart") {
    const list = (Array.isArray(c.channels) ? c.channels : []) as Record<string, unknown>[];
    const chs = list.filter((ch) => ch && str(ch.id)).map((ch) => ({ id: ch.id as string, own: num(ch.yMin) && num(ch.yMax) && ch.yMax > ch.yMin ? ([ch.yMin, ch.yMax] as [number, number]) : undefined }));
    const shared = num(c.yMin) && num(c.yMax) && c.yMax > c.yMin ? ([c.yMin, c.yMax] as [number, number]) : undefined;
    // Laid over each other as they were, at most OVERLAY to a pane, the most a pane takes.
    const out: Pane[] = [];
    for (let i = 0; i < chs.length; i += OVERLAY) {
      const part = chs.slice(i, i + OVERLAY);
      // One channel keeps its own range, or the chart's. Several keep each their own: a range shared by
      // channels of different kinds flattened all but one, so a shared one is dropped.
      const range = part.length === 1 ? (part[0]!.own ?? (chs.length === 1 ? shared : undefined)) : undefined;
      const owns = part.length > 1 ? part.filter((x) => x.own) : [];
      out.push({ id: paneId(), kind: "trace", channels: part.map((x) => x.id), h: part.length > 1 ? 140 : 100, ...(range ? { range } : {}), ...(owns.length ? { ranges: Object.fromEntries(owns.map((x) => [x.id, x.own!])) } : {}) });
    }
    return out.length ? out : null;
  }
  return [{ id: paneId(), kind: "widget", type: t.widgetType, config: t.config, h: widgetHeight(t.widgetType), ...(str(t.title) ? { title: t.title } : {}) }];
}

/** The most channels one trace pane lays over each other. */
export const OVERLAY = 4;

/** What a tile was, in words: its own title and its kind. */
export function tileWords(t: TileSpec | null | undefined): string {
  const kind = t && widgetRegistry.has(t.widgetType) ? widgetRegistry.get(t.widgetType).label.toLowerCase() : "a kind Helios does not know";
  return t?.title && t.title.toLowerCase() !== kind ? `${t.title} (${kind})` : kind;
}
/** `2 tiles not carried over: alarm panel, tire grid.` */
export function skippedText(names: readonly string[]): string {
  return `${names.length === 1 ? "1 tile" : `${names.length} tiles`} not carried over: ${[...new Set(names)].join(", ")}.`;
}

export function layoutFromWorkspace(w: Workspace): Layout {
  const panes: Pane[] = [];
  const skipped: string[] = [];
  // In the order they were in: top to bottom, then left to right.
  const order = [...w.tiles].filter((t) => t && typeof t === "object").sort((a, b) => (a.y ?? 0) - (b.y ?? 0) || (a.x ?? 0) - (b.x ?? 0));
  for (const t of order) {
    // The stage above the plot draws the course already, whole.
    if (t.widgetType === "gps_track" || t.widgetType === "lap_panel") continue;
    const p = paneFromTile(t);
    if (p) panes.push(...p);
    else skipped.push(tileWords(t));
  }
  // One value is drawn once: a trace or an RPM bar says what a number beside it would say again.
  const said = new Set(panes.flatMap((p) => (p.kind === "trace" ? p.channels : p.kind === "widget" && p.type === "engine_bar" ? [String((p.config as { rpmChannelId?: string }).rpmChannelId)] : [])));
  for (let i = panes.length - 1; i >= 0; i--) {
    const p = panes[i]!;
    if (p.kind === "widget" && (p.type === "numeric_readout" || p.type === "round_gauge") && said.has(String((p.config as { channelId?: string }).channelId))) panes.splice(i, 1);
  }
  // TPS and APS are never neighbours: the later one moves down past the next pane, as an added one would.
  for (let j = 1; j < panes.length; j++) {
    const a = panes[j - 1]!;
    const b = panes[j]!;
    const one = (p: Pane, id: string) => p.kind === "trace" && p.channels.length === 1 && p.channels[0] === id;
    if (!((one(a, "engine.tps") && one(b, "engine.aps")) || (one(a, "engine.aps") && one(b, "engine.tps")))) continue;
    const rest = panes.filter((_, k) => k !== j);
    if (rest.length < 2) break;
    panes.splice(0, panes.length, ...insertPane(rest, b, a.id));
    break;
  }
  const packed: Pane[] = [];
  for (const p of panes) {
    const last = packed[packed.length - 1];
    if (p.kind === "widget" && GAUGES.has(p.type)) {
      if (last?.kind === "row" && last.items.length < 6) { last.items.push(p); last.h = Math.max(last.h, p.h); continue; }
      packed.push({ id: paneId(), kind: "row", items: [p], h: p.h });
    } else packed.push(p);
  }
  panes.splice(0, panes.length, ...packed.map((p) => (p.kind === "row" && p.items.length === 1 ? p.items[0]! : p)));
  return { id: `from:${w.id}`, label: `From ${w.label}`, panes, from: w.id, ...(skipped.length ? { skipped } : {}) };
}

const validRanges = (r: unknown): boolean =>
  !!r && typeof r === "object" && !Array.isArray(r) && Object.values(r).every((x) => Array.isArray(x) && x.length === 2 && num(x[0]) && num(x[1]) && x[1] > x[0]);

function validPane(v: unknown): v is Pane {
  if (!v || typeof v !== "object") return false;
  const p = v as Record<string, unknown>;
  if (!str(p.id) || !num(p.h)) return false;
  if (p.kind === "delta") return true;
  if (p.kind === "trace" && p.ranges !== undefined && !validRanges(p.ranges)) return false;
  if (p.kind === "trace" || p.kind === "lanes") return Array.isArray(p.channels) && p.channels.length > 0 && p.channels.length <= 12 && p.channels.every(str);
  if (p.kind === "row") return Array.isArray(p.items) && p.items.length > 0 && p.items.length <= 8 && p.items.every((x) => validPane(x) && x.kind === "widget");
  return p.kind === "widget" && str(p.type) && (BUILTIN_WIDGET_TYPES as readonly string[]).includes(p.type) && p.type !== "alarm_panel" && !!p.config && typeof p.config === "object";
}

export function validLayouts(v: unknown): Layout[] | null {
  const raw = v as { version?: unknown; layouts?: unknown } | null;
  if (!raw || raw.version !== 1 || !Array.isArray(raw.layouts)) return null;
  const out: Layout[] = [];
  for (const l of raw.layouts as Record<string, unknown>[]) {
    if (!l || !str(l.id) || typeof l.label !== "string" || !Array.isArray(l.panes) || out.some((x) => x.id === l.id)) continue;
    // One pane that cannot be read does not lose the rest.
    const seen = new Set<string>();
    const panes = (l.panes as unknown[]).filter(validPane).filter((p) => !seen.has(p.id) && seen.add(p.id)).slice(0, 60);
    out.push({
      id: l.id, label: l.label.slice(0, 120) || "Layout", panes,
      ...(str(l.from) ? { from: l.from } : {}), ...(l.built === true ? { built: true } : {}),
      ...(Array.isArray(l.skipped) ? { skipped: l.skipped.filter(str) } : {}),
    });
  }
  return out.length ? out : null;
}

export function loadLayouts(): Layout[] {
  try {
    const got = validLayouts(JSON.parse(localStorage.getItem(LAYOUTS_KEY) ?? "null"));
    if (got) return got;
  } catch { /* unreadable: start again */ }
  let imported: Layout[] = [];
  try {
    imported = loadWorkspaces().map(layoutFromWorkspace).filter((l) => l.panes.length > 0);
  } catch { /* the shipped ones stay where they are */ }
  return [...builtins(), ...imported];
}

/** False when the browser's storage is full. */
export function saveLayouts(layouts: readonly Layout[]): boolean {
  try {
    localStorage.setItem(LAYOUTS_KEY, JSON.stringify({ version: 1, layouts }));
    return true;
  } catch {
    return false;
  }
}

export function freeLabel(want: string, layouts: readonly Layout[]): string {
  const taken = new Set(layouts.map((l) => l.label));
  if (!taken.has(want)) return want;
  for (let i = 2; ; i++) if (!taken.has(`${want} ${i}`)) return `${want} ${i}`;
}

/** The shipped layout ids that the simulator asks for. */
export const layoutForWorkspace = (id: string, layouts: readonly Layout[]): Layout | undefined =>
  id === "lap-analysis" ? (layouts.find((l) => l.id === "driver") ?? layouts[0]) : (layouts.find((l) => l.from === id) ?? layouts.find((l) => l.id === id));

/** Adding a pane: never right beside its confusable twin when there is another place. */
export function insertPane(panes: readonly Pane[], pane: Pane, after: string | null): Pane[] {
  const at = after ? panes.findIndex((p) => p.id === after) : -1;
  let i = at >= 0 ? at + 1 : panes.length;
  const twin = (p: Pane | undefined) => p?.kind === "trace" && pane.kind === "trace"
    && ((p.channels[0] === "engine.tps" && pane.channels[0] === "engine.aps") || (p.channels[0] === "engine.aps" && pane.channels[0] === "engine.tps"));
  for (let k = 0; k <= panes.length && (twin(panes[i - 1]) || twin(panes[i])); k++) i = i < panes.length ? i + 1 : Math.max(0, panes.length - 1 - k);
  return [...panes.slice(0, i), pane, ...panes.slice(i)];
}
