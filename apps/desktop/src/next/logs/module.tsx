/**
 * Logs. Place type (`open("logs", place)`):
 *   { run: string }    a run by id (`userSessionIdFor(path)`)
 *   { path: string }   a CSV log on this computer; read if it is not open
 *   { layout: string } a layout by id
 * Local: no account and no server. `requestOpenInLogs` (lib/open-in-logs) also still works.
 */
import { lazy } from "react";
import type { NextModule } from "../shell/registry";
import { LogsProvider } from "./Provider";

export const module: NextModule = {
  id: "logs",
  component: lazy(() => import("./View").then((m) => ({ default: m.View }))),
  Provider: LogsProvider,
  rank: 60,
};
