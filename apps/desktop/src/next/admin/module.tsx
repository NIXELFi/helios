import { lazy } from "react";
import type { NextModule } from "../shell";
import { AdminProvider } from "./Provider";

/*
 * Admin. `open("org", place)` takes an AdminPlace (place.ts):
 *   { view: "people", person?: userId }   { view: "subteams", subteam?: id }
 *   { view: "access", role?: roleKey }    { view: "pulse" }   { view: "reports", report?: id }
 * A view the person may not see falls back to one they may.
 */
export const module: NextModule = {
  id: "org",
  Provider: AdminProvider,
  rank: 60,
  component: lazy(() => import("./View").then((m) => ({ default: m.AdminView }))),
};
