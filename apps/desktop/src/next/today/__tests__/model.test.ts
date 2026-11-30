import { describe, expect, it } from "vitest";
import type { Milestone, TaskDependency, TaskRow, User } from "@helios/pm-ui";
import { factText, idle, idleLine, iWaitOn, isMine, lateByTeam, nobodyHas, startWords, taskFacts, waitingOnMe } from "../model/tasks";
import { dayHeads, nextMilestone, packLanes, planBars, planTitle, shortNames, season } from "../model/plan";
import { cornerMarks, danger, filmWords, humanNote, newer, newerLine, shortName, since, sinceRange, stageWords, yours, type TodayFile } from "../model/files";

const NOW = new Date(2026, 10, 29, 14, 10);
const SUS = { id: "s1", name: "Suspension", code: "SUS", slug: "suspension", color: null };
const CHA = { id: "s2", name: "Chassis", code: "CHA", slug: "chassis", color: null };
const u = (id: string, name: string, teams = ["s1"]): User => ({ id, name, email: null, subteam_ids: teams }) as unknown as User;
const MAYA = u("me", "Maya Okafor");
const LUCA = u("luca", "Luca Ferrante", ["s2"]);
const HANA = u("hana", "Hana Ishikawa");
let n = 0;
function task(over: Partial<TaskRow> & { own?: User | null }): TaskRow {
  const { own, ...o } = over;
  const team = o.subteam ?? SUS;
  return {
    id: `t${++n}`, project_id: "p", subteam_id: team.id, subsystem_id: null, parent_task_id: null, title: "Task", description: null, type: "part", status: "not_started",
    priority: "medium", owner_id: own?.id ?? null, owner: own ?? null, owners: own ? [own] : [], start_date: null, due_date: null, estimate_days: null, mrl: null,
    on_critical_path: false, created_by: null, subteam: team, subteams: [team], subsystem: null, ...o,
  } as TaskRow;
}
const dep = (a: TaskRow, b: TaskRow): TaskDependency => ({ predecessor_id: a.id, successor_id: b.id, dep_type: "FS", lag_days: 0 });
const measure = (t: string) => t.length * 7;

describe("tasks on Today", () => {
  const drawing = task({ title: "Upright LF drawing release", own: LUCA, subteam: CHA, due_date: "2026-11-26", status: "needs_review" });
  const upright = task({ title: "Upright machining", own: MAYA, start_date: "2026-11-25", due_date: "2026-12-04", status: "blocked" });
  const bearing = task({ title: "Bearing preload", own: MAYA, due_date: "2026-11-27", status: "in_progress" });
  const far = task({ title: "Far", own: MAYA, due_date: "2027-02-01" });
  const loose = task({ title: "Loose", due_date: "2026-12-19", start_date: "2026-12-03" });
  const all = [far, upright, bearing, drawing, loose];
  const deps = [dep(drawing, upright)];

  it("mine counts a co owner", () => {
    expect(isMine(task({ own: LUCA, owners: [LUCA, MAYA] }), "me")).toBe(true);
    expect(isMine(drawing, "me")).toBe(false);
  });
  it("waiting on me is late first and near", () => {
    const { rows, more } = waitingOnMe(all, "me", NOW);
    expect(rows.map((t) => t.title)).toEqual(["Bearing preload", "Upright machining"]);
    expect(more).toBe(1);
  });
  it("a quiet week still offers the next three", () => {
    expect(waitingOnMe([far], "me", NOW).rows).toEqual([far]);
  });
  it("facts say late in words and who it waits on", () => {
    expect(factText(taskFacts(bearing, [], "me", NOW))).toBe("2 days late");
    expect(taskFacts(bearing, [], "me", NOW)[0]!.strong).toBe(true);
    expect(factText(taskFacts(upright, [drawing], "me", NOW))).toBe("Friday, waiting on Luca");
    expect(factText(taskFacts({ ...upright }, [], "me", NOW))).toBe("Friday, blocked");
    expect(factText(taskFacts(task({ own: MAYA, status: "blocked" }), [], "me", NOW))).toBe("Blocked");
    expect(factText(taskFacts(task({ own: MAYA }), [], "me", NOW))).toBe("Not started");
  });
  it("I wait on unfinished work of others, once each", () => {
    expect(iWaitOn(all, deps, "me", NOW).map((x) => x.task.title)).toEqual(["Upright LF drawing release"]);
    expect(iWaitOn([{ ...drawing, status: "done" }, upright], deps, "me", NOW)).toEqual([]);
  });
  it("nobody has: no owner, my subteam, soonest", () => {
    const r = nobodyHas([loose, task({ subteam: CHA })], new Set(["s1"]));
    expect(r.rows).toEqual([loose]);
    expect(factText(startWords(loose, NOW))).toBe("Starts Dec 3");
  });
  it("idle people are known members with nothing open", () => {
    expect(idleLine(idle([MAYA, HANA, LUCA], all, new Set(["s1"])))).toBe("Hana Ishikawa has no tasks.");
    expect(idleLine([])).toBeNull();
  });
  it("late by subteam", () => {
    expect(lateByTeam(all, NOW).map((r) => [r.code, r.late])).toEqual([["CHA", 1], ["SUS", 1]]);
  });

  it("ten days: exact dates, clipped ends, tail for what I wait on", () => {
    const bars = planBars({ tasks: all, deps, uid: "me", teams: new Set(["s1"]), now: NOW });
    const up = bars.find((b) => b.id === upright.id)!;
    expect([up.a, up.z, up.cutStart, up.cutEnd, up.kind, up.add]).toEqual([-4, 6, true, false, "hatch", "waiting on Luca"]);
    const tail = bars.find((b) => b.kind === "tail")!;
    expect([tail.label, tail.add]).toEqual(["Upright LF drawing release", "3 days late"]);
    expect(bars.find((b) => b.id === loose.id)).toMatchObject({ kind: "open", a: 4, cutEnd: true, add: "no owner" });
    expect(bars.some((b) => b.id === far.id)).toBe(false);
    expect(bars.some((b) => b.id === bearing.id)).toBe(false);
  });
  it("impossible dates are not drawn", () => {
    expect(planBars({ tasks: [task({ own: MAYA, due_date: "0202-12-01" })], deps: [], uid: "me", teams: new Set(), now: NOW })).toEqual([]);
  });
  it("a short bar keeps its name outside and nothing else may sit there", () => {
    const a = task({ title: "Caliper clearance and a longer name", own: MAYA, due_date: "2026-11-29", start_date: "2026-11-29", status: "in_progress" });
    const b = task({ title: "Second", own: MAYA, start_date: "2026-12-01", due_date: "2026-12-03", status: "in_progress" });
    const bars = planBars({ tasks: [a, b], deps: [], uid: "me", teams: new Set(), now: NOW });
    const { lanes } = packLanes(bars, { lanes: 2, dayW: 86, measure });
    expect(lanes.length).toBe(2);
    expect(lanes[0]![0]!.outside).toBe(true);
    const one = packLanes(bars, { lanes: 1, dayW: 86, measure });
    expect(one.hidden.map((h) => h.label)).toEqual(["Second"]);
  });
  it("labels never cross another bar, fuzz", () => {
    for (let k = 0; k < 60; k++) {
      const tasks = Array.from({ length: 24 }, (_, i) => {
        const a = ((i * 7 + k * 3) % 16) - 4;
        const len = (i * 5 + k) % 7;
        const d = (x: number) => { const t = new Date(2026, 10, 29 + x); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`; };
        return task({ title: "N".repeat(4 + ((i * 11 + k) % 40)), own: MAYA, start_date: d(a), due_date: d(a + len), status: "in_progress" });
      });
      const { lanes } = packLanes(planBars({ tasks, deps: [], uid: "me", teams: new Set(), now: NOW }), { lanes: 5, dayW: 86, measure });
      for (const l of lanes) {
        let end = -Infinity;
        for (const b of l) {
          const x0 = Math.max(0, b.a) * 86;
          expect(x0).toBeGreaterThanOrEqual(end);
          const x1 = Math.min(10, b.z) * 86 - 3;
          end = b.outside ? x1 + 8 + measure(b.label) : x1;
        }
      }
    }
  });
  it("day heads and title", () => {
    expect(dayHeads(NOW).map((d) => d.label).slice(0, 3)).toEqual(["Sun 29", "Mon 30", "Tue 1"]);
    const ms = [{ id: "a", project_id: "p", name: "Freeze", target_date: "2026-11-17" }, { id: "b", project_id: "p", name: "First fire", target_date: "2026-12-08" }, { id: "c", project_id: "p", name: "Michigan", target_date: "2027-05-12" }] as Milestone[];
    expect(planTitle(nextMilestone(ms, NOW), NOW)).toBe("First fire in 9 days");
    expect(planTitle(null, NOW)).toBe("Next ten days");
    const s = season(ms, NOW, 800, measure)!;
    expect(s.flags.map((f) => f.past)).toEqual([true, false, false]);
    expect(s.flags[2]!.x).toBeCloseTo(800, 0);
    expect(s.today).toBeGreaterThan(s.flags[0]!.x);
    expect(s.today).toBeLessThan(s.flags[1]!.x);
    expect(season([], NOW, 800, measure)).toBeNull();
  });
  it("every milestone has a name on the line, shorter where it must be, and none touch", () => {
    const names: [string, string][] = [["Chassis design freeze", "2026-11-17"], ["Powertrain first fire", "2026-12-08"], ["Critical design review", "2026-12-15"], ["Rolling chassis", "2027-01-02"], ["First drive", "2027-02-10"], ["Michigan IC", "2027-05-12"]];
    const ms = names.map(([name, target_date], i) => ({ id: String(i), project_id: "p", name, target_date })) as Milestone[];
    const w = (t: string) => t.length * 5.8;
    for (const width of [560, 610, 760, 1000]) {
      const s = season(ms, NOW, width, w)!;
      expect(s.flags.every((f) => f.showName)).toBe(true);
      for (const row of ["up", "down"] as const) {
        const segs = s.flags.filter((f) => f.row === row).map((f) => (f.end ? [f.x + 9 - w(f.label), f.x + 9] : [f.x, f.x + w(f.label)])).sort((a, b) => a[0]! - b[0]!);
        for (let i = 1; i < segs.length; i++) expect(segs[i]![0]).toBeGreaterThanOrEqual(segs[i - 1]![1]!);
      }
    }
    expect(shortNames("Chassis design freeze")).toEqual(["Chassis design freeze", "Design freeze", "Freeze"]);
    expect(shortNames("Michigan IC")).toEqual(["Michigan IC", "Michigan"]);
  });
});

const file = (o: Partial<TodayFile>): TodayFile => ({
  id: String(++n), name: "hub.SLDPRT", where: "Suspension", folderId: null, version: 3, size: 100, note: null, by: "Hana Ishikawa", byId: "hana", at: "2026-11-28T18:00:00",
  latestSha: "x", local: null, state: "current", holder: null, ...o,
});
const me = (since: string) => ({ id: "me", name: "Maya Okafor", since, me: true });

describe("files on Today", () => {
  it("machine notes are not notes", () => {
    for (const c of ["bulk check-in", "added from local folder", "Checked in from Checkouts", "folder check-in: Uprights", "", null]) expect(humanNote(c)).toBeNull();
    expect(humanNote("Restored from v12 (by Maya)")).toBe("v12 put back");
    expect(humanNote("wall 2.5 \u2014 3.0")).toBe("wall 2.5, 3.0");
  });
  it("short names keep what tells files apart", () => {
    expect(shortName("27-SU-A031 Front Left Corner.SLDASM")).toBe("Front Left Corner");
    expect(shortName("27-SU-0310 Upright LF.SLDDRW")).toBe("Upright LF.SLDDRW");
    expect(shortName("hub_front.SLDPRT")).toBe("hub_front");
    expect(shortName("27-SU-0310.SLDPRT")).toBe("27-SU-0310");
  });
  it("yours: unsaved, edited, held, drafts", () => {
    const list = [file({ state: "draft", holder: me("2026-11-20") }), file({ state: "mine", holder: me("2026-11-27") }), file({ state: "mineUnsaved", holder: me("2026-11-01") }), file({})];
    expect(yours(list).map((f) => f.state)).toEqual(["mineUnsaved", "mine", "draft"]);
  });
  it("a draft wears no gold", () => {
    expect(cornerMarks(file({ state: "draft", holder: me("2026-11-20") })).gold).toBe(false);
    expect(cornerMarks(file({ state: "mineEdited", holder: me("2026-11-20") }))).toEqual({ here: "pencil", gold: true, face: null });
  });
  it("unknown save state counts as unsaved, in words that do not promise", () => {
const at = { now: NOW, savedAt: new Date(2026, 10, 29, 13, 52) };
    expect(stageWords(file({ version: 22, state: "mineUnsaved", saved: "unsaved", holder: me("2026-11-27") }), at)).toBe("v22, unsaved in SolidWorks. Saved 1:52 PM.");
    expect(stageWords(file({ version: 22, state: "mineUnsaved", saved: "unknown", holder: me("2026-11-27") }), at)).toBe("v22, edited. SolidWorks may hold newer changes. Saved 1:52 PM.");
    expect(yours([file({ state: "mineUnsaved", saved: "unknown", holder: me("2026-11-28") }), file({ state: "mineUnsaved", saved: "unsaved", holder: me("2026-11-01") })]).map((f) => f.saved)).toEqual(["unsaved", "unknown"]);
  });
  it("danger puts two versions before loose; newer is newest first", () => {
    expect(danger([file({ state: "loose" }), file({ state: "fork" }), file({})]).map((f) => f.state)).toEqual(["fork", "loose"]);
    const l = newer([file({ state: "behind", name: "a.SLDPRT", at: "2026-11-01" }), file({ state: "behind", name: "b.SLDPRT", at: "2026-11-02" }), file({ state: "behind", name: "c.SLDPRT", at: "2026-11-03" })]);
    expect(newerLine(l)).toEqual({ title: "3 newer in the vault", fact: "c, b and 1 more" });
    expect(filmWords(file({ state: "behind", version: 13, local: { path: "x", sha: "y", num: 11 } }))).toBe("11 / 13");
  });
  it("since: words first, no repeats, not mine", () => {
    const r = sinceRange("2026-11-27", NOW);
    expect(r.title).toBe("Since Friday");
    expect(sinceRange(null, NOW).title).toBe("Since Friday");
    expect(sinceRange("2026-11-28", NOW).title).toBe("Since yesterday");
    expect(sinceRange("2026-10-01", NOW).title).toBe("This week");
    const p = since(
      [file({ at: "2026-11-28T20:00:00" }), file({ at: "2026-11-27T20:00:00", note: "for laser quote" }), file({ at: "2026-11-27T21:00:00", note: "For laser quote" }), file({ byId: "me", note: "mine" }), file({ at: "2026-11-20", note: "old" }), file({ state: "draft", note: "x" })],
      r, { uid: "me", authors: null, max: 7 },
    );
    expect(p.files.map((f) => f.note)).toEqual(["For laser quote", null, "for laser quote"]);
    expect([p.count, p.own]).toEqual([3, 1]);
    expect(since([file({})], r, { uid: "me", authors: new Set(["wren"]), max: 7 }).count).toBe(0);
  });
});
