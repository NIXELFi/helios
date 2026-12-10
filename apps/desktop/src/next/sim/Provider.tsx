import { useMemo } from "react";
import { simListRuns, type SimRun } from "../../modules/sim/api";
import { useCommands, useSearchSource, useShell, type ProviderProps, type SearchSource } from "../shell";
import { simHits } from "./search";

/** The runs on this disk, read at most once a minute for Search. */
let disk: { at: number; runs: Promise<SimRun[]> } | null = null;
const diskRuns = (): Promise<SimRun[]> => {
  if (!disk || Date.now() - disk.at > 60_000) disk = { at: Date.now(), runs: simListRuns().catch(() => []) };
  return disk.runs;
};
/** Tests start fresh. */
export const forgetDiskRuns = (): void => { disk = null; };

/** Before Sim was opened, its runs on this computer are found too. Once it is open, its own source (with the team's times) takes over. */
function ColdSource() {
  const { open } = useShell();
  const source = useMemo((): SearchSource => ({
    id: "sim", label: "Sim", scope: "On this computer",
    search: async (q, signal) => {
      const runs = await diskRuns();
      return signal.aborted ? [] : simHits(q, runs, open);
    },
  }), [open]);
  useSearchSource(source);
  return null;
}

/** Light: loads with the frame. The sidebar's places, there before Sim was opened and after. */
function PlaceCommands() {
  const { open } = useShell();
  useCommands(() => [
    { id: "sim-launch", title: "Drive the simulator", also: "launch rig", module: "sim", run: () => open("sim", { at: "launch" }) },
    { id: "sim-board", title: "Sim leaderboard", also: "times record", module: "sim", run: () => open("sim", { at: "board" }) },
    { id: "sim-runs", title: "Sim runs", module: "sim", run: () => open("sim", { at: "runs" }) },
    { id: "sim-mine", title: "Your sim runs", also: "mine", module: "sim", run: () => open("sim", { at: "runs", mine: true }) },
  ], [open]);
  return null;
}

export function SimProvider({ children, visited }: ProviderProps) {
  return (
    <>
      {children}
      {!visited.has("sim") && <ColdSource />}
      <PlaceCommands />
    </>
  );
}
