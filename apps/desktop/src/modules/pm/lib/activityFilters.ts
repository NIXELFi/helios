import type { Activity, ActivityAction } from "@helios/pm-ui";

// The pure half of the Activity filter bar: shared by Classic's bar and the new look's.
// Only the actions the app currently emits get filter chips. (The DB trigger now
// logs 'deleted', so it joins created / status_changed / completed here.)
export const FILTERABLE_ACTIONS = [
  "created",
  "status_changed",
  "completed",
  "deleted",
] as const satisfies ReadonlyArray<ActivityAction>;

export interface ActivityFilters {
  actions: ReadonlyArray<ActivityAction>;
  subteamIds: ReadonlyArray<string>;
  actorId: string | null;
  search: string;
}

export const EMPTY_ACTIVITY_FILTERS: ActivityFilters = {
  actions: [],
  subteamIds: [],
  actorId: null,
  search: "",
};

export function activityFiltersActive(f: ActivityFilters): boolean {
  return (
    f.actions.length > 0 ||
    f.subteamIds.length > 0 ||
    f.actorId !== null ||
    f.search.trim() !== ""
  );
}

// Returns true if an activity row passes the filter predicate.
// action match AND subteam-overlap AND actor match AND search-over-target_name.
export function activityMatchesFilters(
  row: {
    action: ActivityAction;
    subteam_ids: ReadonlyArray<string>;
    actor_id: string | null;
    target_name: string | null;
    target_type: string;
  },
  filters: ActivityFilters,
): boolean {
  if (filters.actions.length > 0 && !filters.actions.includes(row.action)) {
    return false;
  }
  if (filters.subteamIds.length > 0) {
    const overlap = row.subteam_ids.some((id) => filters.subteamIds.includes(id));
    if (!overlap) return false;
  }
  if (filters.actorId !== null && row.actor_id !== filters.actorId) {
    return false;
  }
  const q = filters.search.trim().toLowerCase();
  if (q !== "") {
    const haystack = (row.target_name ?? row.target_type ?? "").toLowerCase();
    if (!haystack.includes(q)) return false;
  }
  return true;
}

export const ACTION_LABEL: Record<ActivityAction, string> = {
  created: "Created",
  updated: "Updated",
  deleted: "Deleted",
  status_changed: "Status changed",
  linked: "Linked",
  unlinked: "Unlinked",
  completed: "Completed",
  reviewed: "Flagged for review",
};

export function describePayload(row: Activity): string {
  const p = row.payload as Record<string, unknown> | null;
  if (!p) return "";
  if (row.action === "status_changed") {
    return `${String(p.from ?? "")} → ${String(p.to ?? "")}`;
  }
  if (row.action === "linked" && typeof p.predecessor === "string") {
    return `after "${p.predecessor}"`;
  }
  if (row.action === "unlinked" && typeof p.predecessor === "string") {
    return `unlinked from "${p.predecessor}"`;
  }
  if (row.action === "reviewed") {
    const reason = typeof p.reason === "string" ? p.reason : null;
    const rev = typeof p.rev === "string" ? p.rev : null;
    if (rev) return `${reason ?? "review"} · rev ${rev}`;
    return reason ?? "";
  }
  if (row.action === "updated") {
    const fields = Object.keys(p);
    return fields.length > 0 ? `Changed: ${fields.join(", ")}` : "";
  }
  if (row.action === "created" && typeof p.type === "string") {
    return `${p.type}`;
  }
  if (row.action === "deleted" && typeof p.type === "string") {
    return `${p.type} removed`;
  }
  return "";
}
