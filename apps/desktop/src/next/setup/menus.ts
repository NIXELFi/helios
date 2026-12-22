import { makeRideRollConfig, makeVehicle, type Setup } from "@helios/setup";
import type { MenuItem } from "../kit";
import { useHub, type Hub } from "./hub";

export const setupMenu = (hub: Hub, s: Setup): MenuItem[] => [
  { label: "Open", run: () => hub.go({ at: "setup", id: s.id }) },
  { label: "New version from this one", run: () => void hub.addSetup(s).then((n) => { if (n && hub.place.at === "setup") hub.go({ at: "setup", id: n.id }); }) },
  { label: "Compare all with this one", checked: hub.pinned === s.id, run: () => hub.setPinned(hub.pinned === s.id ? "" : s.id) }, "-",
  { label: "Delete", run: () => hub.deleteSetup(s) },
];
export function useCarMenu() {
  const hub = useHub();
  return (): MenuItem[] => [
    ...hub.vehicles.map((v): MenuItem => ({ label: v.name || "No name", checked: v.id === hub.car?.id, run: () => { hub.setCar(v.id); hub.go({ at: "sheet" }); } })),
    ...(hub.vehicles.length ? ["-" as const] : []),
    { label: "Add a car", run: () => {
      const v = makeVehicle({ name: `Car ${hub.vehicles.length + 1}` });
      void hub.put("vehicles", [v]).then(() => hub.put("rideroll_configs", [makeRideRollConfig({ vehicle_id: v.id, name: v.name })])).then(() => { hub.setCar(v.id); hub.go({ at: "ride" }); hub.note.show({ text: "Car added. Name it at the right." }); });
    } },
    "-", { label: "Save setups to a file", run: () => void hub.saveFile() }, { label: "Open a setup file", run: () => document.getElementById("nx-su-file")?.click() },
  ];
}
