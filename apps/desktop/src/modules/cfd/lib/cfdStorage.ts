// Versioned localStorage for the CFD module. v2 persists the full
// study (including per-cycle stats and sweep points) so a dev-server
// restart preserves the data the user already paid solver time for.
// Capture artifacts (P-V, profiles, wave frames) live on disk and are
// reloaded on demand via cfd_load_capture.
//
// Quota math: a single-RPM run with 40 cycles is ~12 KB JSON; a
// sweep with 23 RPMs * 18 cycles is ~140 KB. Capping at 20 studies
// keeps us under 5 MB even pessimistically.

import type { Study } from "../state/types";
import type { ReferenceBaseline, VehicleConfig } from "./performance/types";

const KEY_V2 = "helios.cfd.v2";
const KEY_V1 = "helios.cfd.v1";   // legacy: header-only
const MAX_STUDIES = 20;

export interface Persisted {
  lastConfigPath: string | null;
  studies: Study[];
  vehicleConfig?: VehicleConfig | null;
  referenceBaseline?: ReferenceBaseline | null;
  /** Tuning per car, by name (additive). */
  vehicles?: Record<string, VehicleConfig> | null;
}

/** 0 everything, 1 no per cycle history, 2 and 3 only the best trial's curves
 *  then none, 4 names only, 5 nothing could be written. */
export type SaveLevel = 0 | 1 | 2 | 3 | 4 | 5;

export { MAX_STUDIES };

const EMPTY: Persisted = {
  lastConfigPath: null,
  studies: [],
  vehicleConfig: null,
  referenceBaseline: null,
};

export function loadPersisted(): Persisted {
  try {
    const raw = window.localStorage.getItem(KEY_V2);
    if (raw) {
      const parsed = JSON.parse(raw) as Persisted;
      return {
        lastConfigPath: parsed.lastConfigPath ?? null,
        studies: Array.isArray(parsed.studies) ? parsed.studies.slice(0, MAX_STUDIES) : [],
        vehicleConfig: parsed.vehicleConfig ?? null,
        referenceBaseline: parsed.referenceBaseline ?? null,
        vehicles: parsed.vehicles ?? null,
      };
    }
    // Fall back to v1 (header-only) if it still exists. Migrate
    // forward by re-materializing empty cycles/points arrays — the
    // user re-runs to refill. Drop v1 once migrated.
    const v1 = window.localStorage.getItem(KEY_V1);
    if (v1) {
      try { window.localStorage.removeItem(KEY_V1); } catch { /* ignore */ }
      const parsed = JSON.parse(v1) as { lastConfigPath?: string | null; studies?: unknown[] };
      const headers = Array.isArray(parsed.studies) ? parsed.studies : [];
      const studies: Study[] = headers.map((h) => {
        const hh = h as { kind: string; [k: string]: unknown };
        if (hh.kind === "sweep") {
          return { ...(hh as object), points: [] } as unknown as Study;
        }
        return { ...(hh as object), cycles: [] } as unknown as Study;
      });
      return {
        lastConfigPath: parsed.lastConfigPath ?? null,
        studies: studies.slice(0, MAX_STUDIES),
      };
    }
    return EMPTY;
  } catch {
    return EMPTY;
  }
}

/** Would both lists be written as the same bytes? Compares by reference, and
 *  leaves out the cycles in flight, which are stripped before saving. */
export function samePersisted(a: readonly Study[], b: readonly Study[]): boolean {
  return a.length === b.length && a.every((x, i) => {
    const y = b[i]!;
    if (x === y) return true;
    const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
    keys.delete("inFlight");
    return [...keys].every((k) => (x as unknown as Record<string, unknown>)[k] === (y as unknown as Record<string, unknown>)[k]);
  });
}

export function savePersisted(p: Persisted): SaveLevel {
  const baseStudies = p.studies.slice(0, MAX_STUDIES).map((s) => {
    // Strip transient in-flight buffer fields so we don't restore
    // partial state on reload.
    if (s.kind === "sweep") {
      const { inFlight: _drop, ...rest } = s;
      return rest as Study;
    }
    return s;
  });

  // Try full-fidelity first. If we hit a quota (5MB localStorage cap),
  // degrade: drop per-cycle arrays from sweep points (keeps shape +
  // last_cycle stats, loses drill-down history). If THAT still fails,
  // drop single-RPM cycles too. If THAT still fails, persist headers
  // only. Each level keeps the studies list intact.
  const attempts: Array<(studies: Study[]) => Study[]> = [
    (xs) => xs,
    (xs) => xs.map((s) => {
      if (s.kind === "sweep") {
        return {
          ...s,
          points: s.points.map((pt) => ({ ...pt, cycles: [] })),
        };
      }
      if (s.kind === "optimization") {
        return {
          ...s,
          trials: s.trials.map((t) => ({
            ...t,
            sweepPoints: t.sweepPoints?.map((pt) => ({ ...pt, cycles: [] })) ?? null,
          })),
        };
      }
      return s;
    }),
    (xs) => xs.map((s) => {
      if (s.kind === "sweep") {
        return { ...s, points: s.points.map((pt) => ({ ...pt, cycles: [] })) };
      }
      if (s.kind === "optimization") {
        // Keep sweepPoints ONLY on the best trial (others → null). A large
        // imported/optimization study can't fit full curves in localStorage,
        // but the Performance screen reads its torque curve from the best
        // trial's sweepPoints — preserving just that one keeps it usable as a
        // source after reload while shrinking the blob ~100×. (Per-trial event
        // ranking loses its curves until re-run/re-import; objective ranking is
        // unaffected.)
        return {
          ...s,
          trials: s.trials.map((t) =>
            t.trialIdx === s.bestTrialIdx
              ? { ...t, sweepPoints: t.sweepPoints?.map((pt) => ({ ...pt, cycles: [] })) ?? null }
              : { ...t, sweepPoints: null },
          ),
        };
      }
      return { ...s, cycles: [] };
    }),
    (xs) => xs.map((s) => {
      if (s.kind === "sweep") {
        return { ...s, points: s.points.map((pt) => ({ ...pt, cycles: [] })) };
      }
      if (s.kind === "optimization") {
        // Last resort before dropping data wholesale: no curves at all.
        return { ...s, trials: s.trials.map((t) => ({ ...t, sweepPoints: null })) };
      }
      return { ...s, cycles: [] };
    }),
    (xs) => xs.map((s) => {
      if (s.kind === "sweep") {
        return { ...s, points: [] };
      }
      if (s.kind === "optimization") {
        return { ...s, trials: [] };
      }
      return { ...s, cycles: [] };
    }),
  ];

  for (const [level, strip] of attempts.entries()) {
    try {
      const trimmed: Persisted = {
        lastConfigPath: p.lastConfigPath ?? null,
        studies: strip(baseStudies),
        vehicleConfig: p.vehicleConfig ?? null,
        referenceBaseline: p.referenceBaseline ?? null,
        ...(p.vehicles ? { vehicles: p.vehicles } : {}),
      };
      window.localStorage.setItem(KEY_V2, JSON.stringify(trimmed));
      return level as SaveLevel;
    } catch {
      // Try next degradation level.
    }
  }
  // All attempts failed — fall back to writing just the last config
  // path. Better than nothing; means the studies list will be empty
  // on next load, but the user's open config persists.
  try {
    window.localStorage.setItem(KEY_V2, JSON.stringify({
      lastConfigPath: p.lastConfigPath ?? null, studies: [],
    }));
  } catch { /* truly unavailable storage; ignore */ }
  return 5;
}
