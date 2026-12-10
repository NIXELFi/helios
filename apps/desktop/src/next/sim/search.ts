import { runBest, type SimRun } from "../../modules/sim/api";
import { dateText, plural } from "../kit";
import { matchScore, type SearchHit, type ShellPlace } from "../shell";
import { courseLabel, courses } from "./model/boards";
import { time } from "./words";

type Open = (to: ShellPlace, place?: unknown) => void;

/** Courses and runs that match: the Sim's search, before it was opened (Provider) and after (View). */
export function simHits(q: string, runs: readonly SimRun[], open: Open): SearchHit[] {
  const out: SearchHit[] = [];
  for (const t of courses(runs)) {
    const score = matchScore(q, t.name);
    if (score > 0) out.push({ id: `sim:c:${t.track}`, kind: "course", title: t.name, fact: `Leaderboard, ${plural(t.runs, "run")}`, score, open: () => open("sim", { at: "board", track: t.track }) });
  }
  for (const r of runs) {
    const score = matchScore(q, `${r.driver} ${courseLabel(r.track)}`) * 0.8;
    if (score > 0) out.push({ id: `sim:${r.runId}`, kind: "run", title: `${r.driver}, ${time(runBest(r)) || "no time"}`, fact: `${courseLabel(r.track)}, ${dateText(r.startedAt)}`, score, open: () => open("sim", { at: "run", run: r.runId }) });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 12);
}
