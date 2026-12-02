/* One speed, cycle by cycle: does it settle, and on what. */
import { useEffect, useMemo, useState } from "react";
import { covLastN, imepDeltaSeries } from "../../modules/cfd/lib/analytics/cycleStats";
import type { CycleStats, SingleRpmStudy, SweepStudy } from "../../modules/cfd/state/types";
import { Empty, ErrorBlock } from "../kit";
import { errorWords, isLive, progress } from "./model/runs";
import { Panes, num, type Trace } from "./parts/Panes";

const at = (c: readonly CycleStats[], get: (s: CycleStats) => number | undefined) => c.map((s) => ({ x: s.cycle, y: get(s) ?? NaN })).filter((p) => Number.isFinite(p.y));

export function CyclePanes({ cycles, tol, converged }: { cycles: readonly CycleStats[]; tol: number; converged: number | null }) {
  const [x, setX] = useState<number | null>(null);
  useEffect(() => setX(null), [cycles.length === 0]);
  const traces = useMemo((): Trace[] => {
    const d = imepDeltaSeries([...cycles]);
    const t: Trace[] = [
      { id: "imep", label: "IMEP", unit: "bar", digits: 3, hue: "tr-damper", pts: at(cycles, (c) => c.imepBar), rest: "last", extra: [{ id: "b", label: "BMEP", hue: "tr-aps", pts: at(cycles, (c) => c.bmepBar) }], under: () => <span className="nx-q">green is BMEP</span>, weight: 4 },
      { id: "delta", label: "Change a cycle", unit: "%", digits: 2, hue: "tr-rpm", pts: d.map((p) => ({ x: p.cycle, y: p.deltaPct * 100 })), rest: "last", extra: [{ id: "tol", label: "Settled below", hue: "glyph", pts: cycles.length > 1 ? [{ x: cycles[0]!.cycle, y: tol * 100 }, { x: cycles[cycles.length - 1]!.cycle, y: tol * 100 }] : [], dash: true }], under: () => <span className="nx-q">settled below {num(tol * 100, 2)}</span>, weight: 3 },
      { id: "ve", label: "VE", unit: "%", digits: 2, hue: "tr-steer", pts: at(cycles, (c) => c.veAtm * 100), rest: "last", weight: 3 },
      { id: "tq", label: "Torque", unit: "Nm", digits: 2, hue: "tr-speed", pts: at(cycles, (c) => c.brakeTorqueNm), rest: "last", weight: 3 },
      { id: "egt", label: "Exhaust gas", unit: "K", digits: 0, hue: "tr-brake", pts: at(cycles, (c) => c.egtMean), rest: "last", weight: 2 },
    ];
    const ki = at(cycles, (c) => c.knockIntegral);
    if (ki.length) t.push({ id: "ki", label: "Knock", unit: "", digits: 3, hue: "tr-oil", pts: ki, rest: "last", weight: 2 });
    const mass = at(cycles, (c) => Math.abs(c.nonconservation) * 1e6);
    t.push({ id: "mass", label: "Mass error", unit: "mg", digits: 3, hue: "tr-tps", pts: mass, rest: "last", weight: 2 });
    return t;
  }, [cycles, tol]);
  const lo = cycles[0]!.cycle;
  const hi = Math.max(lo + 1, cycles[cycles.length - 1]!.cycle);
  return <Panes label="Cycles" traces={traces} lo={lo} hi={hi} xLabel="cycle" tag={(v) => `cycle ${Math.round(v)}`} cursor={x} onCursor={setX} steps={cycles.map((c) => c.cycle)} marks={converged !== null && converged >= 0 ? [{ from: converged, to: hi, tip: `Settled at cycle ${converged}` }] : undefined} />;
}

export function SingleView({ run }: { run: SingleRpmStudy; refRun: SweepStudy | null }) {
  if (run.status === "error" && !run.cycles.length) return <ErrorBlock detail={run.error}>{errorWords(run)}</ErrorBlock>;
  if (!run.cycles.length) return <Empty>{isLive(run) ? `Waiting for the first cycle of ${progress(run).of}.` : "It stopped before the first cycle finished."}</Empty>;
  return <CyclePanes cycles={run.cycles} tol={run.params.convergenceTolImep} converged={run.summary?.convergedCycle ?? null} />;
}

export const settledText = (run: SingleRpmStudy): string | null => {
  const cov = covLastN(run.cycles, "imepBar", 5);
  return cov === null ? null : `${num(cov * 100, 2)} % over the last 5`;
};
