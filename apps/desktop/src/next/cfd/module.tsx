/**
 * CFD, the engine simulator. Place type (`open("cfd", place)`):
 *   { at: "designs" }                                  every design
 *   { at: "design", path, view?, run?, study? }        a config file; view is inputs curves waves studies lap
 *   { at: "compare" }
 * Local: no account and no server. One CfdProvider lives in the view, which the shell keeps mounted.
 */
import { lazy } from "react";
import type { NextModule } from "../shell/registry";
import { CfdSearch } from "./Provider";

export const module: NextModule = {
  id: "cfd",
  component: lazy(() => import("./View").then((m) => ({ default: m.View }))),
  Provider: CfdSearch,
  rank: 40,
};
