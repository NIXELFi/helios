/* What a curve is worth on track. One helper, so Curves, Lap, Compare and Studies can never disagree. */
import { EMPTY_BASELINE, carKeyForConfig, computeEvents, fuelMapFromSweep, torqueCurveFromDyno, torqueCurveFromSweep, vehicleForCar, type EventScores, type ReferenceBaseline, type TorqueCurve, type VehicleConfig } from "../../modules/cfd/lib/performance";
import { basename } from "../../modules/cfd/lib/cfdPath";
import type { State } from "../../modules/cfd/state/CfdContext";
import type { SweepPoint } from "../../modules/cfd/state/types";
import type { DynoRef } from "../../modules/cfd/lib/import/importDyno";
import { useWork } from "./work";

export interface Car { key: string; known: boolean; label: string; vehicle: VehicleConfig }
/** The car a design is driven in: by its file name, with that car's own tuning. */
export function carFor(configPath: string, state: Pick<State, "vehicleConfig" | "vehicles">): Car {
  const key = carKeyForConfig(basename(configPath));
  const known = key === "SDM25" || key === "SDM26";
  return { key, known, label: known ? key : "its own car", vehicle: vehicleForCar(key, state.vehicles?.[key] ?? state.vehicleConfig) };
}

export interface Source { points: readonly SweepPoint[]; dyno?: DynoRef | null }
export function curveOf(s: Source, v: VehicleConfig): TorqueCurve {
  return s.dyno ? torqueCurveFromDyno(s.dyno.points, v.drivetrainEff) : torqueCurveFromSweep([...s.points]);
}
export function scoreSource(s: Source, v: VehicleConfig, b: ReferenceBaseline | null | undefined): EventScores {
  return computeEvents(curveOf(s, v), v, b ?? EMPTY_BASELINE, { fuelMap: fuelMapFromSweep([...s.points]) ?? undefined });
}
export const sourceKey = (id: string, s: Source, v: VehicleConfig, b: ReferenceBaseline | null | undefined): string =>
  `${id}|${s.points.length}|${s.points.reduce((n, p) => n + p.lastCycle.brakeTorqueNm, 0).toFixed(4)}|${s.dyno ? `${s.dyno.label}${s.dyno.points.length}` : ""}|${JSON.stringify(v)}|${JSON.stringify(b ?? null)}`;

export function useScore(id: string | null, s: Source | null, v: VehicleConfig, b: ReferenceBaseline | null | undefined) {
  const ok = id !== null && s !== null && (s.dyno ? s.dyno.points.length > 1 : s.points.length > 1);
  return useWork<EventScores>(ok ? `score|${sourceKey(id!, s!, v, b)}` : null, function* () {
    yield;
    return scoreSource(s!, v, b);
  });
}
