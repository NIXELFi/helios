import type { SessionSummary } from "@helios/paddock";
import { plural, type MenuItem } from "../kit";
import { canScan } from "@helios/paddock";
import { useHub, type Hub } from "./hub";

export const carMenu = (hub: Hub): MenuItem[] => [
  { head: "Car" },
  { label: "All cars", checked: !hub.car, run: () => hub.setCar("") },
  ...hub.cars.map((c): MenuItem => ({ label: c, checked: c === hub.car, run: () => hub.setCar(c) })),
];
export function useDayMenu(): (s: SessionSummary) => MenuItem[] {
  const hub = useHub();
  return (s) => [
    { label: "Open", run: () => hub.go({ at: "day", id: s.session.id }) },
    { label: "Read its folder again", why: !s.session.folder ? "It was added by hand" : !canScan() ? "Needs the desktop app" : null, run: () => void hub.read(s.session.folder) },
    "-",
    { label: "Delete", run: () => { hub.go({ at: "season" }, { replace: true }); void hub.remove({ sessions: [s.session.id], runs: s.rows.map((r) => r.run.id), histories: s.rows.map((r) => r.run.id) }, `${s.session.name} deleted, with ${plural(s.rows.length, "run")}. The logs in the vault are untouched.`); } },
  ];
}
