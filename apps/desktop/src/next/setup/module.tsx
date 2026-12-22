/**
 * Setup: the car's setup sheet by version, what it does to ride and roll, sim
 * runs and courses. Place type (`open("setup", place)`): see place.ts.
 * Everything is on this computer, so it works signed out and with no network.
 */
import { lazy } from "react";
import type { NextModule } from "../shell/registry";
import { SetupProvider } from "./Provider";

export const module: NextModule = { id: "setup", component: lazy(() => import("./View").then((m) => ({ default: m.View }))), Provider: SetupProvider, rank: 43 };
