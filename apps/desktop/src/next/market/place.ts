/** Where Market is. Plain JSON: a Back entry, restored across launches. */
export type MarketPlace =
  /** The catalogue. `list`: all, what is here, what has a newer version, or one subteam's. */
  | { view: "browse"; list?: "all" | "here" | "newer" | string; plugin?: string | null }
  | { view: "yours"; at?: string | null }
  | { view: "review"; at?: string | null }
  | { view: "submit" }
  /** A plugin running. From the sidebar, Search or a button, with no store visit. */
  | { view: "run"; id: string };

export type MarketViewId = MarketPlace["view"];
const VIEWS: ReadonlySet<string> = new Set(["browse", "yours", "review", "submit", "run"]);

/** A place from storage or from an older build may be anything. */
export function readPlace(p: unknown): MarketPlace {
  if (p && typeof p === "object" && "view" in p && VIEWS.has(String((p as { view: unknown }).view))) {
    const q = p as MarketPlace;
    if (q.view === "run" && typeof q.id !== "string") return { view: "browse" };
    return q;
  }
  return { view: "browse" };
}
