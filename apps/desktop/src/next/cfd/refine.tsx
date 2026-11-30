/* Narrowing in rounds. Lives above every view, so it goes on whatever is on screen. */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useCfd } from "../../modules/cfd/state/CfdContext";
import { improvedEnough, type AutoRefineState } from "../../modules/cfd/lib/autoRefine";
import { rankTrials, refineBounds } from "../../modules/cfd/lib/analytics/optimizationStats";
import { EVENT_RANK_METRICS } from "../../modules/cfd/lib/performance";
import { refineName } from "../../modules/cfd/lib/studyName";
import type { OptimizationStudy } from "../../modules/cfd/state/types";
import { useHub } from "./hub";
import { rankedBy, type RankBy } from "./model/study";
import { carFor, scoreSource } from "./score";

interface Refine { state: AutoRefineState | null; start: (studyId: string, rounds: number, best: number) => void; stop: () => void }
const Ctx = createContext<Refine | null>(null);
export const useRefine = (): Refine => useContext(Ctx)!;

/** The next round's start, or why there is none. */
export function nextRound(ar: AutoRefineState, s: OptimizationStudy, best: number | null): boolean {
  return s.status === "done" && best !== null && ar.roundsLeft > 0 && improvedEnough(ar.lastBest, best, s.objectiveDirection);
}

export function RefineProvider({ children }: { children: ReactNode }) {
  const cfd = useCfd();
  const hub = useHub();
  const [state, setState] = useState<AutoRefineState | null>(null);
  const study = state ? cfd.state.studies[state.studyId] : undefined;

  useEffect(() => {
    if (!state || !study || study.kind !== "optimization") return;
    if (study.status === "running" || study.status === "cancelling") return;
    if (study.status !== "done") return setState(null);
    const by = (study.params.rankBy ?? "objective") as RankBy;
    const t = setTimeout(() => {
      let view = study;
      if (EVENT_RANK_METRICS.some((m) => m.key === by)) {
        const car = carFor(study.configPath, cfd.state).vehicle;
        view = rankedBy(study, by, new Map(study.trials.filter((x) => (x.sweepPoints?.length ?? 0) > 1).map((x) => [x.trialIdx, scoreSource({ points: x.sweepPoints! }, car, cfd.state.referenceBaseline)])));
      }
      const top = rankTrials(view.trials, view.objectiveDirection)[0];
      const best = (top?.trial.objectiveValue as number | undefined) ?? null;
      if (!top || !nextRound(state, view, best)) {
        setState(null);
        hub.note.show({ text: `Narrowing ended after ${state.round} of ${state.totalRounds} rounds` });
        return;
      }
      setState({ ...state, studyId: "" });
      cfd.startOptimization(study.configPath, { ...study.params, tunables: refineBounds(study.params.tunables, top.trial.parameterValues, 0.3), seed: null }, { name: refineName(study.configPath, top.trial.trialIdx).replace(/—/g, ","), config: study.config })
        .then((id) => setState({ studyId: id, roundsLeft: state.roundsLeft - 1, round: state.round + 1, totalRounds: state.totalRounds, lastBest: best }))
        .catch((e) => { setState(null); hub.note.show({ text: `The next round did not start. ${e instanceof Error ? e.message : String(e)}`, tone: "error" }); });
    }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, study?.status]);

  const start = useCallback((studyId: string, rounds: number, best: number) => setState({ studyId, roundsLeft: rounds - 1, round: 1, totalRounds: rounds, lastBest: best }), []);
  const stop = useCallback(() => setState(null), []);
  const value = useMemo(() => ({ state, start, stop }), [state, start, stop]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
