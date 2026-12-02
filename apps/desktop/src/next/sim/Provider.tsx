import { useCommands, useShell, type ProviderProps } from "../shell";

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

export function SimProvider({ children }: ProviderProps) {
  return (
    <>
      {children}
      <PlaceCommands />
    </>
  );
}
