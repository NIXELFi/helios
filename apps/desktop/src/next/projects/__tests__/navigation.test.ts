import { beforeEach, describe, expect, test } from "vitest";
import { VIEW_IDS, VIEW_WORD, hasPane, isTaskView, migratePlace, normalizeView, recalledView, rememberView } from "../place";
import { migratePrefs, DEFAULT_TABLE_COLUMNS } from "../state";

beforeEach(() => localStorage.clear());

describe("view names", () => {
  test("Classic's names in Classic's order without Pages, with the Timeline after Gantt", () => {
    expect(VIEW_IDS.map((v) => VIEW_WORD[v])).toEqual(["Dashboard", "Table", "Board", "Calendar", "Gantt", "Timeline", "Graph", "Activity", "Productivity"]);
  });
  test("the first look's names map to today's, so Today, Search and Slack links keep working", () => {
    expect(normalizeView("timeline")).toBe("timeline");
    expect(normalizeView("list")).toBe("table");
    expect(normalizeView("progress")).toBe("productivity");
    expect(normalizeView("team")).toBe("dashboard");
    expect(normalizeView("board")).toBe("board");
    expect(normalizeView("calendar")).toBe("calendar");
  });
  test("a name nobody knows is nothing, not a crash", () => {
    expect(normalizeView("pages")).toBeNull();
    expect(normalizeView(undefined)).toBeNull();
    expect(normalizeView(42)).toBeNull();
  });
  test("task views get the filter bar, and the pane opens in the views that pick a task", () => {
    expect(VIEW_IDS.filter(isTaskView)).toEqual(["table", "board", "calendar", "timeline"]);
    expect(hasPane("graph")).toBe(true);
    expect(hasPane("activity")).toBe(false);
    expect(hasPane("gantt")).toBe(true);
  });
});

describe("places", () => {
  test("old places migrate and keep what they said", () => {
    expect(migratePlace({ view: "timeline", scope: "subteam", subteamId: "s1", task: "t1" })).toEqual({ view: "timeline", scope: "subteam", subteamId: "s1", task: "t1" });
    expect(migratePlace({ view: "list" })).toEqual({ view: "table" });
    expect(migratePlace({ scope: "car", view: "table", who: "u1" })).toEqual({ scope: "car", view: "table", who: "u1" });
    expect(migratePlace({ who: 3 })).toEqual({});
    expect(migratePlace({ scope: "car" })).toEqual({ scope: "car" });
    expect(migratePlace({ create: { title: "x" } })).toEqual({ create: { title: "x" } });
  });
  test("damaged places become an empty place", () => {
    expect(migratePlace(null)).toEqual({});
    expect(migratePlace("timeline")).toEqual({});
    expect(migratePlace({ view: 7, scope: "nowhere", subteamId: 3, task: 5 })).toEqual({});
  });
  test("the last view is Classic's key: Table the first time, then what was left", () => {
    expect(recalledView()).toBe("table");
    rememberView("gantt");
    expect(localStorage.getItem("helios:lastView:__project__")).toBe("gantt");
    expect(recalledView()).toBe("gantt");
    // Classic may have left it on a view the new look does not have.
    localStorage.setItem("helios:lastView:__project__", "pages");
    expect(recalledView()).toBe("table");
    localStorage.setItem("helios:lastView:__project__", "nonsense");
    expect(recalledView()).toBe("table");
  });
});

describe("saved preferences", () => {
  test("what the first look saved is mended into today's shape", () => {
    const old = { group: { timeline: "milestone", list: "person", board: "owner", calendar: "milestone" }, sort: "start", dir: "desc", dayPx: 22, chain: true, details: false, others: false, shut: { done: true, "m:abc": true }, kids: { t1: true }, columns: ["status", "owner"], calendarMode: "week" };
    const p = migratePrefs(old);
    expect(p.sort).toBe("start");
    expect(p.dir).toBe("desc");
    expect(p.details).toBe(false);
    expect(p.calendarMode).toBe("week");
    expect(p.dayPx).toBe(22);
    // done was a folded group in the old plan; a table has no such group.
    expect(p.shut).toEqual({ "m:abc": true });
    expect(p.kids).toEqual({ t1: true });
    // The old List's column ids are not the Table's: the Table starts with all of Classic's.
    expect(p.tableColumns).toEqual([...DEFAULT_TABLE_COLUMNS]);
    // An unknown group falls back; the board keeps status columns.
    expect(p.group.board).toBe("status");
    // The old List grouped by person here: that choice follows it to the Table. A saved "milestone" was only the default, so it becomes flat.
    expect(p.group.table).toBe("person");
    expect(p.group.timeline).toBe("milestone");
    expect(p.chain).toBe(true);
    expect(migratePrefs({ group: { list: "milestone" } }).group.table).toBe("none");
  });
  test("nothing, junk and half-written values do not throw", () => {
    for (const raw of [undefined, null, 7, "x", [], { group: 4, shut: "no", columns: 3, sort: "nope", calendarMode: "decade", rowPx: 9999 }]) {
      const p = migratePrefs(raw);
      expect(p.sort).toBe("due");
      expect(p.calendarMode).toBe("month");
      expect(p.rowPx).toBe(30);
      expect(p.tableColumns.length).toBe(DEFAULT_TABLE_COLUMNS.length);
    }
  });
  test("a good value survives a round trip", () => {
    const p = migratePrefs({ tableColumns: ["status", "due"], calendarMode: "year", range: "4w", people: true, ganttPx: 20 });
    expect(p.tableColumns).toEqual(["status", "due"]);
    expect(p.calendarMode).toBe("year");
    expect(p.range).toBe("4w");
    expect(p.people).toBe(true);
    expect(p.ganttPx).toBe(20);
    expect(migratePrefs(p)).toEqual(p);
  });
});
