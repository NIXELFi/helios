/* What deleting a run reaches, and what its course keeps, in words. Moved out of RunDetail unchanged. */
import { parseGeneratedId, type SimRun } from "../api";
import { GEN_KEEP_BEST, GEN_KEEP_RECENT, KEEP_BEST, KEEP_RECENT } from "./share";

/**
 * What this run's course costs to keep.
 *
 * The rule is two rules -- a generated course is bounded more tightly than a
 * fixed one -- and this panel is where a driver asks "why is my lap not up
 * there". Printing the fixed numbers on a generated run would answer the
 * question wrongly, which is worse than not answering it.
 */
export function limitsFor(track: string): { best: number; recent: number; kind: string } {
  return parseGeneratedId(track) !== null
    ? { best: GEN_KEEP_BEST, recent: GEN_KEEP_RECENT, kind: "generated course" }
    : { best: KEEP_BEST, recent: KEEP_RECENT, kind: "course" };
}

/** How far the delete reaches, in one sentence, for the confirm. */
export function deleteReach(run: Pick<SimRun, "remote" | "driverId">, driverId: string | null): string {
  const mine = !!driverId && run.driverId === driverId;
  if (run.remote) return "This removes it from the team's board. There is no copy on this machine.";
  if (mine) return "This removes it from this machine and from the team's board.";
  // Never launched from Helios: never shared, nothing else to reach.
  if (!run.driverId) return "This removes it from this machine.";
  if (!driverId) {
    return "This removes it from this machine. Its time stays on the team's board; sign in as its driver to take it down.";
  }
  return "This removes it from this machine. Its time stays on the team's board, where only its driver can take it down.";
}
