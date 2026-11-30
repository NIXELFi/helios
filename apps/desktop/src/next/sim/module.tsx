/**
 * Sim. Place type (`open("sim", place)`):
 *   { at: "board", track? }          the leaderboard of a course
 *   { at: "runs", mine?, run? }      runs, one selected
 *   { at: "run", run }               one run opened
 *   { at: "launch", track? }
 * Reading works signed out, for what is on this disk. Driving needs an account.
 */
import { lazy } from "react";
import type { NextModule } from "../shell/registry";
import { SimProvider } from "./Provider";

export const module: NextModule = { id: "sim", component: lazy(() => import("./View").then((m) => ({ default: m.View }))), Provider: SimProvider, rank: 45 };
