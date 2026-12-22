/**
 * Paddock: test days, tires, part life and problems, from the logs in a testing
 * folder. Place type (`open("paddock", place)`): see place.ts.
 * Everything is on this computer, so it works signed out and with no network.
 */
import { lazy } from "react";
import type { NextModule } from "../shell/registry";
import { PaddockProvider } from "./Provider";

export const module: NextModule = { id: "paddock", component: lazy(() => import("./View").then((m) => ({ default: m.View }))), Provider: PaddockProvider, rank: 42 };
