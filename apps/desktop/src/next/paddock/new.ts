import { record, today, type Issue } from "@helios/paddock";
import type { Hub } from "./hub";

export async function newProblem(hub: Hub, o: Partial<Issue> = {}) {
  const i: Issue = { ...record(), car: hub.car || hub.cars[0] || "", date: today(), session_id: "", part_id: "", system: "Engine", title: "New problem", severity: "minor", description: "", cause: "", fix: "", fixed_on: "", downtime_min: null, ...o };
  await hub.put("issues", [i], "Problem added. Say what happened at the right.");
  hub.setInspector(true);
  hub.go({ at: "problems", id: i.id });
}
