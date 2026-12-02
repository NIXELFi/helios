/* The boards, grouped the way the module already ranks them: course, controls, car, physics. No ranking rule lives here. */
import { DEVICE_CLASSES, TRACKS, VEHICLE_MODELS, deviceClass, isRankable, parseGeneratedId, physicsEraOf, runBest, trackName, unrankedReason, vehicleModelOf, type DeviceClass, type SimRun, type VehicleModel } from "../../../modules/sim/api";
import { buildBoards, buildConsistencyBoards, courseName, type ConsistencyBoard, type TrackBoard } from "../../../modules/sim/lib/leaderboard";

export interface BoardPick { device: DeviceClass | null; model: VehicleModel | null; era: number | null }
export interface Board {
  track: string;
  device: DeviceClass | null;
  model: VehicleModel;
  era: number;
  currentEra: number;
  devices: DeviceClass[];
  models: VehicleModel[];
  eras: number[];
  runs: SimRun[];
  board: TrackBoard | null;
  average: ConsistencyBoard | null;
  unranked: string;
}

const most = <T,>(list: readonly T[]): T | null => {
  const n = new Map<T, number>();
  for (const x of list) n.set(x, (n.get(x) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
};

/** One board. What is not chosen is the busiest device, the car driven most on it, and that car's newest physics. */
export function boardFor(all: readonly SimRun[], track: string, pick: BoardPick): Board {
  const here = all.filter((r) => r.track === track);
  const devices = DEVICE_CLASSES.map((d) => d.id).filter((id) => here.some((r) => deviceClass(r) === id));
  const device = pick.device && devices.includes(pick.device) ? pick.device : most(here.map(deviceClass));
  const onDevice = device ? here.filter((r) => deviceClass(r) === device) : here;
  const models = VEHICLE_MODELS.map((m) => m.id).filter((id) => onDevice.some((r) => vehicleModelOf(r) === id));
  const model: VehicleModel = pick.model && models.includes(pick.model) ? pick.model : (most(onDevice.filter(isRankable).map(vehicleModelOf)) ?? most(onDevice.map(vehicleModelOf)) ?? 2);
  // A physics update starts a fresh board on every course, driven here or not.
  const sameCar = all.filter((r) => vehicleModelOf(r) === model && (!device || deviceClass(r) === device));
  const currentEra = Math.max(1, ...sameCar.map(physicsEraOf));
  const onCar = onDevice.filter((r) => vehicleModelOf(r) === model);
  const eras = [...new Set([currentEra, ...onCar.map(physicsEraOf)])].sort((a, b) => b - a);
  const era = pick.era !== null && eras.includes(pick.era) ? pick.era : currentEra;
  const runs = onCar.filter((r) => physicsEraOf(r) === era);
  const why = new Map<string, number>();
  for (const r of runs) { const u = unrankedReason(r); if (u) why.set(u, (why.get(u) ?? 0) + 1); }
  return { track, device, model, era, currentEra, devices, models, eras, runs, board: buildBoards([...runs])[0] ?? null, average: buildConsistencyBoards([...runs])[0] ?? null, unranked: [...why].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} ${k}`).join(", ") };
}

/** Courses in the sidebar: the competition ones driven or not, then generated ones that were driven, busiest first. */
export function courses(all: readonly SimRun[]): { track: string; name: string; generated: boolean; runs: number }[] {
  const n = new Map<string, number>();
  for (const r of all) n.set(r.track, (n.get(r.track) ?? 0) + 1);
  const fixed = TRACKS.filter((t) => t.id !== "mis" || n.has("mis")).map((t) => ({ track: t.id as string, name: courseLabel(t.id), generated: false, runs: n.get(t.id) ?? 0 }));
  const rest = [...n].filter(([t]) => !fixed.some((f) => f.track === t)).map(([track, runs]) => ({ track, name: courseLabel(track), generated: parseGeneratedId(track) !== null, runs })).sort((a, b) => b.runs - a.runs || a.name.localeCompare(b.name));
  return [...fixed, ...rest];
}
/** `Autocross 2026`, `Generated K7Q2`, `Acceleration`. */
export function courseLabel(track: string): string {
  const g = parseGeneratedId(track);
  if (g) return `${g.event === "endurance" ? "Endurance" : "Generated"} ${g.seed}`;
  if (track === "mis") return "Michigan, free roam";
  return trackName(track);
}
export { courseName };
export const modelName = (m: VehicleModel): string => (m === 3 ? "4-wheel" : "Bicycle");
export const deviceName = (d: DeviceClass | null): string => DEVICE_CLASSES.find((x) => x.id === d)?.name ?? "Any controls";

export interface Step { runId: string; driver: string; driverId: string; time: number; at: number }
/** Every time the record of a board fell, and one driver's own best over time. */
export function recordSteps(runs: readonly SimRun[], driverId: string | null): { record: Step[]; own: Step[] } {
  const list = runs.filter((r) => isRankable(r) && r.startedAt && !Number.isNaN(Date.parse(r.startedAt))).sort((a, b) => Date.parse(a.startedAt!) - Date.parse(b.startedAt!));
  const record: Step[] = [];
  const own: Step[] = [];
  for (const r of list) {
    const s: Step = { runId: r.runId, driver: r.driver, driverId: r.driverId!, time: runBest(r)!, at: Date.parse(r.startedAt!) };
    if (!record.length || s.time < record[record.length - 1]!.time) record.push(s);
    if (driverId && r.driverId === driverId && (!own.length || s.time < own[own.length - 1]!.time)) own.push(s);
  }
  return { record, own };
}
