import { describe, expect, test } from "vitest";
import type { TaskRow } from "@helios/pm-ui";
import { placeChips } from "../views/CalendarChips";
import { STATUS_WORD, TYPE_WORD } from "@pm/lib/labels";
import { recalledView } from "../place";
import { tones } from "../parts/tint";

const SUS = { id: "sus", name: "Suspension", code: "SUS", slug: "sus", color: null };
const T = (id: string, over: Partial<TaskRow> = {}): TaskRow => ({
  id, project_id: "p", subteam_id: "sus", subsystem_id: null, parent_task_id: null, title: id, description: null, type: "part", status: "not_started", priority: "medium",
  owner_id: null, start_date: null, due_date: null, estimate_days: null, mrl: null, on_critical_path: false, created_by: null, subteam: SUS, subteams: [SUS], subsystem: null, owner: null, owners: [], ...over,
});
const by = { key: "title", dir: "asc" } as const;

describe("which day a task shows on, as Classic does", () => {
  test("a chip on the start day and a chip on the due day, nothing between", () => {
    const { starts, dues } = placeChips([T("a", { start_date: "2026-12-01", due_date: "2026-12-09" })], by);
    expect([...starts.keys()]).toEqual(["2026-12-01"]);
    expect([...dues.keys()]).toEqual(["2026-12-09"]);
  });
  test("a task with one date shows once; with none, never", () => {
    const { starts, dues } = placeChips([T("a", { due_date: "2026-12-09" }), T("b", { start_date: "2026-12-02" }), T("c")], by);
    expect([...starts.keys()]).toEqual(["2026-12-02"]);
    expect([...dues.keys()]).toEqual(["2026-12-09"]);
  });
  test("a day keeps every chip, in the chosen order, with no cap", () => {
    const many = Array.from({ length: 12 }, (_, i) => T(`t${String(i).padStart(2, "0")}`, { due_date: "2026-12-09" }));
    const asc = placeChips(many, by).dues.get("2026-12-09")!.map((t) => t.id);
    expect(asc).toHaveLength(12);
    expect(asc[0]).toBe("t00");
    expect(placeChips(many, { key: "title", dir: "desc" }).dues.get("2026-12-09")![0]!.id).toBe("t11");
  });
  test("sort by status or priority orders a day's chips", () => {
    const day = { due_date: "2026-12-09" };
    const list = [T("a", { ...day, priority: "low" }), T("b", { ...day, priority: "critical" }), T("c", { ...day, priority: "high" })];
    expect(placeChips(list, { key: "priority", dir: "desc" }).dues.get("2026-12-09")!.map((t) => t.id)).toEqual(["b", "c", "a"]);
  });
  test("a date that cannot be right is not drawn", () => {
    const { dues } = placeChips([T("a", { due_date: "0202-08-18" })], by);
    expect(dues.size).toBe(0);
  });
});

describe("one name for one thing", () => {
  test("Classic's status names, the spelled-out type names", () => {
    expect(Object.values(STATUS_WORD)).toEqual(["Not started", "In progress", "Needs review", "Blocked", "Done"]);
    expect(TYPE_WORD.mfg_laser).toBe("Laser cutting");
    expect(TYPE_WORD.mfg_weld).toBe("Welding");
  });
});

describe("first open and colour", () => {
  test("a fresh profile opens on Table, as Classic does", () => {
    localStorage.clear();
    expect(recalledView()).toBe("table");
  });
  test("a mark is coloured from the new look's own palette, the same tone a status has on its pill", () => {
    // Not started is the quiet neutral, never a dark fill that reads as disabled.
    expect(tones(T("a"), "status", "none")).toEqual({ tone: "var(--nx-glyph)", edge: null });
    expect(tones(T("a", { status: "blocked" }), "status", "priority")).toEqual({ tone: "var(--nx-red)", edge: "var(--nx-tr-speed)" });
  });
  test("Classic's two rules for a finished task stay: no priority outline, and no priority fill under a status outline", () => {
    expect(tones(T("a", { status: "done", priority: "critical" }), "status", "priority").edge).toBeNull();
    expect(tones(T("a", { status: "done", priority: "critical" }), "priority", "status")).toEqual({ tone: "var(--nx-glyph)", edge: "var(--nx-ok)" });
  });

});
