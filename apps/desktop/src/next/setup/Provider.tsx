/* Light: loads with the frame. Finds setups and courses before Setup was opened. */
import { useMemo } from "react";
import { matchScore, useCommands, useSearchSource, useShell, type ProviderProps, type SearchHit, type SearchSource } from "../shell";

function Source() {
  const { open } = useShell();
  const source = useMemo((): SearchSource => ({
    id: "setup", label: "Setup", scope: "On this computer",
    search: async (q, signal) => {
      const db = await import("@helios/setup/db").then((m) => m.db).catch(() => null);
      const [setups, cars, maps] = db ? await Promise.all([db.setups.toArray(), db.vehicles.toArray(), db.track_maps.toArray()]).catch(() => [[], [], []]) : [[], [], []];
      if (signal.aborted) return [];
      const out: SearchHit[] = [];
      for (const s of setups) {
        const score = matchScore(q, `${s.label} v${s.version}`);
        if (score > 0) out.push({ id: `setup:${s.id}`, kind: "setup", title: s.label || `Version ${s.version}`, fact: `${cars.find((c) => c.id === s.vehicle_id)?.name ?? ""} v${s.version}`.trim(), score, open: () => open("setup", { at: "setup", id: s.id }) });
      }
      for (const m of maps) {
        const score = matchScore(q, m.name);
        if (score > 0) out.push({ id: `course:${m.id}`, kind: "course", title: m.name, fact: "Course", score, open: () => open("setup", { at: "course", id: m.id }) });
      }
      return out.sort((a, b) => b.score - a.score).slice(0, 12);
    },
  }), [open]);
  useSearchSource(source);
  useCommands(() => [
    { id: "setup:sheet", title: "Setup sheet", also: "compare versions", module: "setup", run: () => open("setup", { at: "sheet" }) },
    { id: "setup:ride", title: "Ride and roll", also: "roll gradient stiffness frequency", module: "setup", run: () => open("setup", { at: "ride" }) },
    { id: "setup:study", title: "Spring and bar study", also: "optimise sweep", module: "setup", run: () => open("setup", { at: "study" }) },
    { id: "setup:course", title: "Courses", also: "track map cones autocross", module: "setup", run: () => open("setup", { at: "course" }) },
  ], [open]);
  return null;
}
export function SetupProvider({ children }: ProviderProps) {
  return <>{children}<Source /></>;
}
