import { lazy } from "react";
import type { NextModule } from "../shell";
import { MarketProvider } from "./Provider";

/*
 * Market and plugins. `open("marketplace", place)` takes a MarketPlace (place.ts):
 *   { view: "run", id }                       a plugin, running
 *   { view: "browse", list?, plugin? }        the catalogue
 *   { view: "yours" } { view: "review" } { view: "submit" }
 * The rows under Tools come from here. CFD is a module of its own, not a row.
 */
export const module: NextModule = {
  id: "marketplace",
  component: lazy(() => import("./View").then((m) => ({ default: m.MarketView }))),
  Provider: MarketProvider,
  rank: 70,
};
