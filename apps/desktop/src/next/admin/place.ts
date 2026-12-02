/** Where Admin is. Plain JSON: a Back entry, restored across launches. */
export type AdminPlace =
  | { view: "people"; person?: string | null }
  | { view: "subteams"; subteam?: string | null }
  | { view: "access"; role?: string | null }
  | { view: "pulse" }
  | { view: "reports"; report?: string | null };

export type AdminView = AdminPlace["view"];
const VIEWS: ReadonlySet<string> = new Set(["people", "subteams", "access", "pulse", "reports"]);

/** A place from storage or from an older build may be anything. */
export function readPlace(p: unknown): AdminPlace {
  if (p && typeof p === "object" && "view" in p && VIEWS.has(String((p as { view: unknown }).view))) return p as AdminPlace;
  return { view: "people" };
}
