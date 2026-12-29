import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  attentionLists,
  buildProductivity,
  isoWeekKey,
  MAX_WEEK_COLUMNS,
  sliceWindow,
  subteamSummaries,
  stateCounts,
  weeklyCompletions,
  windowDeltas,
  workload,
  type TaskHistoryRow,
} from "@pm/lib/productivityMetrics";

// --- fixtures ---------------------------------------------------------------

let seq = 0;
function row(over: Partial<TaskHistoryRow> & Pick<TaskHistoryRow, "action" | "task_id" | "event_time">): TaskHistoryRow {
  seq += 1;
  return {
    activity_id: `a${seq}`,
    task_title: `Task ${over.task_id}`,
    subteam_id: "st-1",
    subteam_name: "Aero",
    status_from: null,
    status_to: null,
    actor_id: null,
    actor_name: null,
    task_created_at: null,
    due_date: null,
    task_status_now: null,
    estimate_days: null,
    actual_days: null,
    status_since: null,
    task_updated_at: null,
    owner_ids: null,
    may_see_actors: null,
    ...over,
  };
}

describe("isoWeekKey", () => {
  it("labels a mid-year date with its ISO week", () => {
    expect(isoWeekKey(new Date(2026, 8, 14))).toBe("2026-W38");
  });

  it("puts 2027-01-01 (a Friday) in 2026-W53, not 2027-W01", () => {
    // ISO-8601: a week belongs to the year containing its Thursday.
    expect(isoWeekKey(new Date(2027, 0, 1))).toBe("2026-W53");
  });

  it("puts 2025-12-29 (a Monday) in 2026-W01", () => {
    expect(isoWeekKey(new Date(2025, 11, 29))).toBe("2026-W01");
  });

  it("pads single-digit weeks to two characters so keys sort", () => {
    expect(isoWeekKey(new Date(2026, 0, 8))).toBe("2026-W02");
  });
});

describe("buildProductivity — completion rule", () => {
  it("counts a reopened-and-redone task ONCE, at its LAST completion", () => {
    const rows = [
      row({ action: "created", task_id: "t1", event_time: "2026-01-05T10:00:00Z", task_created_at: "2026-01-05T10:00:00Z", task_status_now: "done" }),
      row({ action: "completed", task_id: "t1", event_time: "2026-01-08T10:00:00Z", task_created_at: "2026-01-05T10:00:00Z", task_status_now: "done" }),
      row({ action: "status_changed", task_id: "t1", event_time: "2026-01-12T10:00:00Z", status_from: "done", status_to: "active", task_created_at: "2026-01-05T10:00:00Z", task_status_now: "done" }),
      row({ action: "completed", task_id: "t1", event_time: "2026-01-20T10:00:00Z", task_created_at: "2026-01-05T10:00:00Z", task_status_now: "done" }),
    ];
    const m = buildProductivity(rows, { now: new Date("2026-02-01T00:00:00Z") });
    expect(m.totalCompleted).toBe(1);
    // It lands in the week of the LAST completion only.
    const weeksWithCompletions = m.throughput.filter((w) => w.completed > 0);
    expect(weeksWithCompletions).toHaveLength(1);
    expect(weeksWithCompletions[0]!.week).toBe(isoWeekKey(new Date("2026-01-20T10:00:00Z")));
  });

  it("ignores a completion for a task that was later deleted", () => {
    const rows = [
      row({ action: "completed", task_id: "t1", event_time: "2026-01-08T10:00:00Z", task_created_at: "2026-01-05T10:00:00Z" }),
      row({ action: "deleted", task_id: "t1", event_time: "2026-01-09T10:00:00Z" }),
    ];
    const m = buildProductivity(rows, { now: new Date("2026-02-01T00:00:00Z") });
    expect(m.totalCompleted).toBe(0);
  });
});

describe("buildProductivity — throughput", () => {
  const rows = [
    row({ action: "created", task_id: "t1", event_time: "2026-01-05T10:00:00Z", task_created_at: "2026-01-05T10:00:00Z" }),
    row({ action: "created", task_id: "t2", event_time: "2026-01-06T10:00:00Z", task_created_at: "2026-01-06T10:00:00Z", subteam_name: "Chassis", subteam_id: "st-2" }),
    row({ action: "completed", task_id: "t1", event_time: "2026-01-14T10:00:00Z", task_created_at: "2026-01-05T10:00:00Z" }),
    row({ action: "created", task_id: "t3", event_time: "2026-01-15T10:00:00Z", task_created_at: "2026-01-15T10:00:00Z" }),
    row({ action: "completed", task_id: "t2", event_time: "2026-01-16T10:00:00Z", task_created_at: "2026-01-06T10:00:00Z", subteam_name: "Chassis", subteam_id: "st-2" }),
  ];

  it("buckets completions per ISO week and splits them by subteam", () => {
    const m = buildProductivity(rows, { now: new Date("2026-02-01T00:00:00Z") });
    const week3 = m.throughput.find((w) => w.week === isoWeekKey(new Date("2026-01-14T10:00:00Z")))!;
    expect(week3.completed).toBe(2);
    expect(week3.bySubteam["st-1"]).toBe(1);
    expect(week3.bySubteam["st-2"]).toBe(1);
    expect(m.subteams).toEqual([
      { id: "st-1", name: "Aero" },
      { id: "st-2", name: "Chassis" },
    ]);
  });

  it("stacks by PRIMARY OWNER for Person mode, with unowned under an empty key", () => {
    const owned = [
      row({ action: "completed", task_id: "p1", event_time: "2026-01-14T10:00:00Z", owner_ids: ["kim", "ana"] }),
      row({ action: "completed", task_id: "p2", event_time: "2026-01-14T11:00:00Z", owner_ids: ["ana"] }),
      row({ action: "completed", task_id: "p3", event_time: "2026-01-14T12:00:00Z", owner_ids: null, actor_id: "kim", actor_name: "Kim" }),
    ];
    const m = buildProductivity(owned, { now: new Date("2026-02-01T00:00:00Z") });
    const week = m.throughput.find((w) => w.completed === 3)!;
    // Owners, not actors: p3 was clicked Done by Kim but belongs to nobody.
    expect(week.byPerson).toEqual({ kim: 1, ana: 1, "": 1 });
  });

  it("emits a contiguous week series with no gaps", () => {
    const m = buildProductivity(rows, { now: new Date("2026-02-01T00:00:00Z") });
    const keys = m.throughput.map((w) => w.week);
    expect(keys).toEqual([...keys].sort());
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("buildProductivity — on-time rate", () => {
  it("excludes tasks with no due date and reports the exclusion count", () => {
    const rows = [
      row({ action: "completed", task_id: "t1", event_time: "2026-01-08T10:00:00Z", due_date: "2026-01-10" }),
      row({ action: "completed", task_id: "t2", event_time: "2026-01-12T10:00:00Z", due_date: "2026-01-10" }),
      row({ action: "completed", task_id: "t3", event_time: "2026-01-12T10:00:00Z", due_date: null }),
    ];
    const m = buildProductivity(rows, { now: new Date("2026-02-01T00:00:00Z") });
    expect(m.onTime.considered).toBe(2);
    expect(m.onTime.onTime).toBe(1);
    expect(m.onTime.rate).toBe(0.5);
    expect(m.onTime.excludedNoDueDate).toBe(1);
  });

  it("counts a completion ON the due date as on time", () => {
    // Built from a LOCAL date so the assertion holds in any machine timezone:
    // on-time compares the completion's local calendar day to the due date.
    const rows = [
      row({
        action: "completed",
        task_id: "t1",
        event_time: new Date(2026, 0, 10, 23, 0, 0).toISOString(),
        due_date: "2026-01-10",
      }),
    ];
    const m = buildProductivity(rows, { now: new Date("2026-02-01T00:00:00Z") });
    expect(m.onTime.onTime).toBe(1);
    expect(m.onTime.rate).toBe(1);
  });

  it("splits on-time per subteam, keeping the no-due-date count beside it", () => {
    const rows = [
      row({ action: "completed", task_id: "a", event_time: "2026-01-10T10:00:00Z", due_date: "2026-01-12" }),
      row({ action: "completed", task_id: "b", event_time: "2026-01-10T10:00:00Z", due_date: "2026-01-01" }),
      row({ action: "completed", task_id: "c", event_time: "2026-01-10T10:00:00Z", due_date: null }),
      row({ action: "completed", task_id: "d", event_time: "2026-01-10T10:00:00Z", due_date: "2026-01-12", subteam_id: "st-2", subteam_name: "Chassis" }),
    ];
    const m = buildProductivity(rows, { now: new Date("2026-02-01T00:00:00Z") });
    expect(m.onTimeBySubteam).toEqual([
      { subteamId: "st-1", subteamName: "Aero", considered: 2, onTime: 1, rate: 0.5, excludedNoDueDate: 1 },
      { subteamId: "st-2", subteamName: "Chassis", considered: 1, onTime: 1, rate: 1, excludedNoDueDate: 0 },
    ]);
  });

  it("has a null rate when nothing qualifies", () => {
    const m = buildProductivity([], { now: new Date("2026-02-01T00:00:00Z") });
    expect(m.onTime.rate).toBeNull();
  });
});

describe("buildProductivity — synthetic rows from the RPC", () => {
  // The RPC emits a synthetic `open` row per currently-open task (a LIVE
  // snapshot, deliberately not window-filtered) so that open work with no
  // recent activity is still visible. It is a state, not an event: it must
  // never be counted as a creation or a completion.
  it("counts a task whose ONLY row is a synthetic open row as open, not as work done", () => {
    const rows = [
      row({
        action: "open",
        task_id: "t1",
        event_time: "2025-11-01T00:00:00Z",
        task_created_at: "2025-11-01T00:00:00Z",
        task_status_now: "designing",
      }),
    ];
    const m = buildProductivity(rows, { now: new Date("2026-02-01T00:00:00Z") });
    expect(m.totalOpen).toBe(1);
    // ...and it is NOT work anyone did in the window.
    expect(m.totalCreated).toBe(0);
    expect(m.totalCompleted).toBe(0);
    expect(m.throughput).toEqual([]);
  });

  it("does not double-count a task that has both an open row and a created event", () => {
    const rows = [
      row({ action: "created", task_id: "t1", event_time: "2026-01-20T00:00:00Z", task_created_at: "2026-01-20T00:00:00Z", task_status_now: "designing" }),
      row({ action: "open", task_id: "t1", event_time: "2026-01-20T00:00:00Z", task_created_at: "2026-01-20T00:00:00Z", task_status_now: "designing" }),
    ];
    const m = buildProductivity(rows, { now: new Date("2026-02-01T00:00:00Z") });
    expect(m.totalOpen).toBe(1);
    expect(m.totalCreated).toBe(1);
    expect(m.throughput.reduce((a, w) => a + w.created, 0)).toBe(1);
  });

  it("drops an open row for a task that was also deleted in the window", () => {
    const rows = [
      row({ action: "open", task_id: "t1", event_time: "2026-01-01T00:00:00Z", task_created_at: "2026-01-01T00:00:00Z", task_status_now: "designing" }),
      row({ action: "deleted", task_id: "t1", event_time: "2026-01-09T00:00:00Z" }),
    ];
    const m = buildProductivity(rows, { now: new Date("2026-02-01T00:00:00Z") });
    expect(m.totalOpen).toBe(0);
  });

  // The RPC also synthesises a `completed` row (status_from null, status_to
  // 'done', timestamped updated_at) for done tasks the activity log never
  // recorded a completion for — 46 of prod's were seeded already-done.
  it("counts a synthetic completion exactly like a logged one", () => {
    const rows = [
      row({
        action: "completed",
        task_id: "t1",
        event_time: "2026-01-20T00:00:00Z",
        status_from: null,
        status_to: "done",
        task_created_at: "2026-01-10T00:00:00Z",
        task_status_now: "done",
        due_date: "2026-01-25",
      }),
    ];
    const m = buildProductivity(rows, { now: new Date("2026-02-01T00:00:00Z") });
    expect(m.totalCompleted).toBe(1);
    expect(m.onTime.rate).toBe(1);
    expect(m.totalOpen).toBe(0);
  });

  it("keeps the LAST completion when a synthetic and a logged one both arrive", () => {
    const rows = [
      row({ action: "completed", task_id: "t1", event_time: "2026-01-12T00:00:00Z", task_created_at: "2026-01-10T00:00:00Z", task_status_now: "done" }),
      // A synthetic row stamped later (updated_at moved after the completion).
      row({ action: "completed", task_id: "t1", event_time: "2026-01-20T00:00:00Z", status_to: "done", task_created_at: "2026-01-10T00:00:00Z", task_status_now: "done" }),
    ];
    const m = buildProductivity(rows, { now: new Date("2026-02-01T00:00:00Z") });
    expect(m.totalCompleted).toBe(1);
    // The later (synthetic) one wins the on-time check: due the 25th, done the 20th.
    expect(m.throughput.find((w) => w.completed === 1)!.weekStart).toBe("2026-01-19");
  });
});

describe("buildProductivity — empty window", () => {
  it("returns a well-formed empty result", () => {
    const m = buildProductivity([], { now: new Date("2026-02-01T00:00:00Z") });
    expect(m.totalCompleted).toBe(0);
    expect(m.totalCreated).toBe(0);
    expect(m.throughput).toEqual([]);
    expect(m.onTimeBySubteam).toEqual([]);
    expect(m.onTime.rate).toBeNull();
  });
});

// --- windows, deltas and live state (Productivity overhaul) ------------------

describe("buildProductivity — window padding", () => {
  it("pads the week series to the whole window when from/to are given", () => {
    const rows = [row({ action: "completed", task_id: "a", event_time: "2026-09-09T10:00:00Z" })];
    const m = buildProductivity(rows, {
      now: new Date(2026, 8, 14),
      from: new Date(2026, 7, 24),
      to: new Date(2026, 8, 14),
    });
    expect(m.throughput.map((w) => w.weekStart)).toEqual([
      "2026-08-24",
      "2026-08-31",
      "2026-09-07",
      "2026-09-14",
    ]);
    expect(m.throughput.map((w) => w.completed)).toEqual([0, 0, 1, 0]);
  });

  it("caps the week series at MAX_WEEK_COLUMNS, ending at the window's last week", () => {
    // A custom range typed as year 0202 used to walk ~95k weeks per keystroke.
    const m = buildProductivity([], {
      now: new Date(2026, 8, 14),
      from: new Date(202, 0, 1),
      to: new Date(2026, 8, 14),
    });
    expect(m.throughput).toHaveLength(MAX_WEEK_COLUMNS);
    expect(m.throughput.at(-1)!.weekStart).toBe("2026-09-14");
  });
});

describe("sliceWindow", () => {
  const rows = [
    row({ action: "completed", task_id: "a", event_time: "2026-09-01T10:00:00Z" }),
    row({ action: "completed", task_id: "b", event_time: "2026-09-08T10:00:00Z" }),
    row({ action: "open", task_id: "c", event_time: "2026-03-01T10:00:00Z", task_status_now: "in_progress" }),
  ];
  it("keeps events inside the window and every open row regardless", () => {
    const out = sliceWindow(rows, new Date("2026-09-07T00:00:00Z"), new Date("2026-09-14T00:00:00Z"));
    expect(out.map((r) => r.task_id)).toEqual(["b", "c"]);
  });
  it("is inclusive at both ends", () => {
    const out = sliceWindow(rows, new Date("2026-09-01T10:00:00Z"), new Date("2026-09-08T10:00:00Z"));
    expect(out.map((r) => r.task_id)).toEqual(["a", "b", "c"]);
  });
});

describe("weeklyCompletions", () => {
  it("zero-fills N weeks ending in the week of endingAt, oldest first", () => {
    const rows = [
      row({ action: "completed", task_id: "a", event_time: "2026-09-01T10:00:00Z" }),
      // Re-done: counts once, at the LAST completion.
      row({ action: "completed", task_id: "a", event_time: "2026-09-09T10:00:00Z" }),
      row({ action: "completed", task_id: "b", event_time: "2026-09-09T11:00:00Z" }),
    ];
    const s = weeklyCompletions(rows, { weeks: 4, endingAt: new Date(2026, 8, 14) });
    expect(s.map((w) => w.weekStart)).toEqual(["2026-08-24", "2026-08-31", "2026-09-07", "2026-09-14"]);
    expect(s.map((w) => w.completed)).toEqual([0, 0, 2, 0]);
  });
});

describe("windowDeltas", () => {
  const cur = buildProductivity(
    [
      row({ action: "completed", task_id: "a", event_time: "2026-09-09T10:00:00Z", due_date: "2026-09-10" }),
      row({ action: "completed", task_id: "b", event_time: "2026-09-09T10:00:00Z", due_date: "2026-09-01" }),
    ],
    { now: new Date("2026-09-14T00:00:00Z") },
  );
  const prev = buildProductivity(
    [row({ action: "completed", task_id: "z", event_time: "2026-09-02T10:00:00Z", due_date: "2026-09-03" })],
    { now: new Date("2026-09-14T00:00:00Z") },
  );
  it("compares completed counts and on-time points against the previous window", () => {
    const d = windowDeltas(cur, prev);
    expect(d.completed).toEqual({ value: 2, previous: 1, delta: 1 });
    expect(d.onTimePct).toEqual({ value: 50, previous: 100, delta: -50 });
  });
  it("reports null deltas with no previous window", () => {
    const d = windowDeltas(cur, null);
    expect(d.completed.delta).toBeNull();
    expect(d.onTimePct.delta).toBeNull();
    expect(d.onTimePct.value).toBe(50);
  });
});

describe("stateCounts", () => {
  // Wednesday 2026-09-16; the ISO week runs Monday the 14th to Sunday the 20th.
  const now = new Date(2026, 8, 16, 9, 0, 0);
  const rows = [
    row({ action: "open", task_id: "a", event_time: "x", task_status_now: "in_progress", due_date: "2026-09-16" }),
    row({ action: "open", task_id: "b", event_time: "x", task_status_now: "blocked", due_date: "2026-09-20" }),
    row({ action: "open", task_id: "c", event_time: "x", task_status_now: "needs_review", due_date: "2026-09-21" }),
    row({ action: "open", task_id: "d", event_time: "x", task_status_now: "not_started", due_date: "2026-09-01" }),
    row({ action: "open", task_id: "e", event_time: "x", task_status_now: "not_started", due_date: null }),
    row({ action: "open", task_id: "f", event_time: "x", task_status_now: "done", due_date: "2026-09-16" }),
    row({ action: "completed", task_id: "g", event_time: "2026-09-15T10:00:00Z", task_status_now: "done" }),
  ];
  it("counts due-this-week, overdue, stuck and no-due-date over the open snapshot only", () => {
    const c = stateCounts(rows, now);
    expect(c.open).toBe(5);
    expect(c.dueThisWeek).toBe(2); // a (today) + b (Sunday); c is next week
    expect(c.overdue).toBe(1);
    expect(c.noDueDate).toBe(1);
    expect(c.blocked).toBe(1);
    expect(c.needsReview).toBe(1);
    expect(c.stuck).toBe(2);
    expect(c.dueByDay).toEqual([0, 0, 1, 0, 0, 0, 1]);
  });
});

describe("attentionLists", () => {
  // Wednesday 2026-09-16 09:00 local.
  const now = new Date(2026, 8, 16, 9, 0, 0);
  const daysAgo = (n: number) => new Date(2026, 8, 16 - n, 12, 0, 0).toISOString();
  const open = (over: Partial<TaskHistoryRow> & Pick<TaskHistoryRow, "task_id">) =>
    row({ action: "open", event_time: "x", task_status_now: "in_progress", ...over });

  const rows = [
    // Overdue: slipped 1 day ago and 10 days ago. (Not started, so they stay
    // out of the stale list — an in-progress overdue task would rightly be in both.)
    open({ task_id: "o1", task_title: "Slipped yesterday", task_status_now: "not_started", due_date: "2026-09-15", status_since: daysAgo(3), task_updated_at: daysAgo(3) }),
    open({ task_id: "o2", task_title: "Slipped last week", task_status_now: "not_started", due_date: "2026-09-06", status_since: daysAgo(30), task_updated_at: daysAgo(30) }),
    // Due this week: today and Saturday.
    open({ task_id: "d1", task_title: "Due Saturday", due_date: "2026-09-19", status_since: daysAgo(1), task_updated_at: daysAgo(1) }),
    open({ task_id: "d2", task_title: "Due today", due_date: "2026-09-16", status_since: daysAgo(1), task_updated_at: daysAgo(1) }),
    // Review: 9 days (listed) and 2 days (not yet).
    open({ task_id: "r1", task_title: "Old review", task_status_now: "needs_review", status_since: daysAgo(9), task_updated_at: daysAgo(9) }),
    open({ task_id: "r2", task_title: "Fresh review", task_status_now: "needs_review", status_since: daysAgo(2), task_updated_at: daysAgo(2) }),
    // Blocked: always listed, longest first.
    open({ task_id: "b1", task_title: "Blocked short", task_status_now: "blocked", status_since: daysAgo(1), task_updated_at: daysAgo(1) }),
    open({ task_id: "b2", task_title: "Blocked long", task_status_now: "blocked", status_since: daysAgo(20), task_updated_at: daysAgo(20), owner_ids: ["u1", "u2"] }),
    // Stale: in progress for 30 days but touched 3 days ago -> NOT stale.
    open({ task_id: "s1", task_title: "Touched recently", status_since: daysAgo(30), task_updated_at: daysAgo(3) }),
    // Stale: in progress and untouched for 21 days.
    open({ task_id: "s2", task_title: "Forgotten", status_since: daysAgo(21), task_updated_at: daysAgo(21) }),
    // Done and not_started never appear in status lists.
    open({ task_id: "x1", task_title: "Done", task_status_now: "done", due_date: "2026-09-01" }),
    open({ task_id: "x2", task_title: "Not started", task_status_now: "not_started", status_since: daysAgo(60), task_updated_at: daysAgo(60) }),
  ];

  it("fills the five lists from the open snapshot with the right ages", () => {
    const a = attentionLists(rows, now);
    expect(a.agesKnown).toBe(true);
    expect(a.overdue.map((i) => [i.taskId, i.days])).toEqual([["o1", 1], ["o2", 10]]);
    expect(a.dueThisWeek.map((i) => [i.taskId, i.days])).toEqual([["d2", 0], ["d1", 3]]);
    expect(a.needsReview.map((i) => [i.taskId, i.days])).toEqual([["r1", 9]]);
    expect(a.blocked.map((i) => [i.taskId, i.days])).toEqual([["b2", 20], ["b1", 1]]);
    expect(a.blocked[0]!.ownerIds).toEqual(["u1", "u2"]);
    expect(a.stale.map((i) => [i.taskId, i.days])).toEqual([["s2", 21]]);
  });

  it("honours custom thresholds", () => {
    const a = attentionLists(rows, now, { reviewDays: 1, staleDays: 2 });
    expect(a.needsReview.map((i) => i.taskId)).toEqual(["r1", "r2"]);
    expect(a.stale.map((i) => i.taskId).sort()).toEqual(["s1", "s2"]);
  });

  it("degrades on a pre-v3 server: no ages, age-gated lists show every task in status", () => {
    const old = rows.map((r) => ({ ...r, status_since: null, task_updated_at: null }));
    const a = attentionLists(old, now);
    expect(a.agesKnown).toBe(false);
    expect(a.needsReview.map((i) => i.taskId).sort()).toEqual(["r1", "r2"]);
    expect(a.blocked.every((i) => i.days === null)).toBe(true);
    // Overdue-by still works: it only needs the due date.
    expect(a.overdue.map((i) => i.days)).toEqual([1, 10]);
  });
});

describe("subteamSummaries", () => {
  const now = new Date(2026, 8, 16, 9, 0, 0);
  const open = (over: Partial<TaskHistoryRow> & Pick<TaskHistoryRow, "task_id">) =>
    row({ action: "open", event_time: "x", task_status_now: "in_progress", ...over });
  const rows = [
    // Aero: 3 open (1 blocked, 1 review, 1 in progress overdue), 2 done in window.
    open({ task_id: "a1", task_status_now: "blocked" }),
    open({ task_id: "a2", task_status_now: "needs_review" }),
    open({ task_id: "a3", due_date: "2026-09-01" }),
    row({ action: "completed", task_id: "a4", event_time: "2026-09-10T10:00:00Z", due_date: "2026-09-12" }),
    row({ action: "completed", task_id: "a5", event_time: "2026-09-11T10:00:00Z", due_date: "2026-09-01" }),
    // Chassis: 2 open not started, nothing done.
    open({ task_id: "c1", task_status_now: "not_started", subteam_id: "st-2", subteam_name: "Chassis" }),
    open({ task_id: "c2", task_status_now: "not_started", subteam_id: "st-2", subteam_name: "Chassis" }),
    // No subteam: one done, no open.
    row({ action: "completed", task_id: "n1", event_time: "2026-09-10T10:00:00Z", subteam_id: null, subteam_name: null }),
  ];
  const metrics = buildProductivity(rows, { now });

  it("summarises the open mix, windowed done count and on-time per subteam", () => {
    const s = subteamSummaries(rows, metrics, now);
    expect(s.map((t) => t.subteamName)).toEqual(["Aero", "Chassis", "Unassigned"]);
    const aero = s[0]!;
    expect(aero).toMatchObject({
      open: 3,
      inProgress: 1,
      needsReview: 1,
      blocked: 1,
      stuck: 2,
      overdue: 1,
      done: 2,
      onTimeRate: 0.5,
      onTimeConsidered: 2,
    });
    expect(s[1]).toMatchObject({ open: 2, notStarted: 2, stuck: 0, done: 0, onTimeRate: null });
    expect(s[2]).toMatchObject({ subteamId: "", open: 0, done: 1 });
  });

  it("sorts by stuck, then overdue, then open", () => {
    const tie = [
      open({ task_id: "x1", task_status_now: "not_started", subteam_id: "st-2", subteam_name: "Chassis", due_date: "2026-01-01" }),
      open({ task_id: "y1", task_status_now: "not_started", subteam_id: "st-3", subteam_name: "Aero" }),
      open({ task_id: "y2", task_status_now: "not_started", subteam_id: "st-3", subteam_name: "Aero" }),
    ];
    const s = subteamSummaries(tie, buildProductivity(tie, { now }), now);
    // Chassis has the overdue task and wins despite having fewer open.
    expect(s.map((t) => t.subteamName)).toEqual(["Chassis", "Aero"]);
  });
});

describe("workload", () => {
  const now = new Date(2026, 8, 16, 9, 0, 0);
  const open = (over: Partial<TaskHistoryRow> & Pick<TaskHistoryRow, "task_id">) =>
    row({ action: "open", event_time: "x", task_status_now: "in_progress", ...over });
  const rows = [
    open({ task_id: "k1", owner_ids: ["kim"], due_date: "2026-09-18" }), // due soon
    open({ task_id: "k2", owner_ids: ["kim"], due_date: "2026-09-01", task_status_now: "blocked" }), // overdue + stuck
    open({ task_id: "k3", owner_ids: ["kim", "ana"], due_date: null }), // shared: counts for both
    open({ task_id: "a1", owner_ids: ["ana"], due_date: "2026-10-30", task_status_now: "not_started" }),
    open({ task_id: "u1", owner_ids: null, due_date: "2026-09-17" }), // unowned, due soon
    open({ task_id: "u2", owner_ids: [], task_status_now: "not_started" }), // unowned
    open({ task_id: "x1", owner_ids: ["kim"], task_status_now: "done" }), // closed: ignored
  ];
  const windowRows = [
    row({ action: "completed", task_id: "d1", event_time: "2026-09-10T10:00:00Z", owner_ids: ["ana", "kim"] }),
    row({ action: "completed", task_id: "d2", event_time: "2026-09-10T10:00:00Z", owner_ids: null }),
  ];

  it("balances open work per owner with Unowned as a first-class row", () => {
    const w = workload(rows, windowRows, now);
    expect(w.ownersKnown).toBe(true);
    const kim = w.rows.find((r) => r.ownerId === "kim")!;
    expect(kim).toMatchObject({ open: 3, dueSoon: 1, overdue: 1, blocked: 1, stuck: 1, done: 0 });
    const ana = w.rows.find((r) => r.ownerId === "ana")!;
    expect(ana).toMatchObject({ open: 2, dueSoon: 0, overdue: 0, done: 1 }); // primary owner of d1
    const unowned = w.rows.find((r) => r.ownerId === "")!;
    expect(unowned).toMatchObject({ open: 2, dueSoon: 1, done: 1 });
  });

  it("sorts by open + due soon, never by completions", () => {
    const w = workload(rows, windowRows, now);
    expect(w.rows.map((r) => r.ownerId)).toEqual(["kim", "", "ana"]);
  });

  it("reports ownersKnown=false on a pre-v3 server", () => {
    const old = rows.map((r) => ({ ...r, owner_ids: null }));
    const w = workload(old, [], now);
    expect(w.ownersKnown).toBe(false);
    // Everything piles into Unowned because nothing says otherwise.
    expect(w.rows.map((r) => r.ownerId)).toEqual([""]);
  });
});

// Clocks change on 14 March and 7 November 2027 there: those days have 23 and 25 hours.
describe("the lists across a clock change", () => {
  const zone = process.env.TZ;
  beforeAll(() => { process.env.TZ = "America/New_York"; });
  afterAll(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });

  it("a task due two days ago is two days late", () => {
    const a = attentionLists([row({ action: "open", event_time: "x", task_id: "o", task_status_now: "not_started", due_date: "2027-03-13" })], new Date(2027, 2, 15, 9, 0));
    expect(a.overdue.map((i) => i.days)).toEqual([2]);
  });
});
