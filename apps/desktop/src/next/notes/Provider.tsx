import { Suspense, lazy } from "react";
import { useCommands, useShell, type ProviderProps } from "../shell";
import { useSearchWoken } from "../search/wake";

const Engine = lazy(() => import("./Engine"));

/** The sidebar's places, there before Amethyst was opened and after. */
function PlaceCommands({ visited }: { visited: boolean }) {
  const { open } = useShell();
  useCommands(() => [
    { id: "amethyst:home", title: "Notes home", also: "amethyst wiki start", module: "amethyst", run: () => open("amethyst", { home: true }) },
    { id: "amethyst:all", title: "All notes", also: "amethyst wiki list", module: "amethyst", run: () => open("amethyst", { list: "" }) },
    !visited && { id: "amethyst.graph", title: "Graph of notes", module: "amethyst", run: () => open("amethyst", { graph: null }) },
  ], [open, visited]);
  return null;
}

/** The folder is on this computer, so this works signed out. It is read once Amethyst or Search was opened. */
export function NotesProvider({ visited, active, children }: ProviderProps) {
  const woken = useSearchWoken();
  return (
    <>
      {children}
      <PlaceCommands visited={visited.has("amethyst")} />
      {(visited.has("amethyst") || woken) && (
        <Suspense fallback={null}>
          <Engine onScreen={active === "amethyst"} />
        </Suspense>
      )}
    </>
  );
}
