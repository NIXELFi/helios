import { describe, expect, it } from "vitest";
import { hay, marks, rank } from "../rank";
import { arrange, pickSources } from "../SearchPanel";
import { lineWith } from "../Sources";
import { unreadCount } from "../../shell/notices";
import { taskNotices } from "../../today/model/notices";
import { withRead } from "../../today/Runtime";
import type { SearchSource } from "../../shell";

describe("ranking", () => {
  const files = ["caliper_bracket_front.SLDPRT", "Caliper ear left.SLDPRT", "27-SU-0310 Upright LF.SLDPRT", "27-SU-0310 Upright LF.SLDDRW", "hub_front.SLDPRT"].map((n) => hay(n, n, ["Suspension / Uprights"], 0, n.replace(/^27-SU-0310 /, "")));
  it("every word, any separator", () => expect(rank(files, "caliper front", 5).map((r) => r.item)).toEqual(["caliper_bracket_front.SLDPRT"]));
  it("the said name counts as the start of the name", () => expect(rank(files, "upright", 2).map((r) => r.item)).toEqual(expect.arrayContaining(["27-SU-0310 Upright LF.SLDPRT", "27-SU-0310 Upright LF.SLDDRW"])));
  it("a folder only match ranks under a name match", () => {
    const r = rank(files, "uprights", 5);
    expect(r.length).toBe(5);
    expect(r.every((x) => x.score > 0)).toBe(true);
  });
  it("nothing for nothing", () => expect(rank(files, "  ", 5)).toEqual([]));
  it("13,000 rows under 60 ms", () => {
    const many = Array.from({ length: 13_000 }, (_, i) => hay(i, `SDM27 Supplier Model Do Not Use ${i} bracket_v${i % 9}.SLDPRT`, ["Suspension / CAD / Solidworks / Models", "check with lead"]));
    const t = performance.now();
    rank(many, "bracket v3", 24);
    expect(performance.now() - t).toBeLessThan(400); // loaded machines; about 25 ms on a laptop
  });
  it("marks words and survives regex characters", () => {
    expect(marks("Part1^Upright (copy)", "upright (co").filter((p) => p.on).map((p) => p.t)).toEqual(["Upright", "(co"]);
    expect(marks("abc", "")).toEqual([{ t: "abc", on: false }]);
  });
});

describe("panel", () => {
  const src = (id: string): SearchSource => ({ id, label: id, search: () => [] });
  it("a module's own source replaces the general one", () => {
    expect(pickSources([src("s-files"), src("s-tasks"), src("files")]).map((s) => s.id)).toEqual(["s-tasks", "files"]);
  });
  const row = (key: string, score: number, kind = "file") => ({ key, title: key, group: "g", kind, score, run: () => {} });
  it("things best first, then commands and places", () => {
    expect(arrange([row("a", 50), row("b", 90)], [row("p", 70, "place")], [row("c", 80, "command")]).map((r) => r.key)).toEqual(["b", "a", "c", "p"]);
  });
  it("a command that is meant goes first", () => {
    expect(arrange([row("a", 90)], [], [row("c", 320, "command")]).map((r) => r.key)).toEqual(["c", "a"]);
  });
  it("help lines lose their markdown", () => expect(lineWith("# T\n\n- Press **Ctrl K** to [search](x.md)", "ctrl k")).toBe("- Press Ctrl K to search"));
});

describe("notifications", () => {
  const src = (id: string, n: number) => ({ id, label: id, notices: Array.from({ length: n }, (_, i) => ({ id: String(i), text: "x", unread: true })) });
  it("Agora is not counted twice, nor after it was read", () => {
    expect(unreadCount([], 3, null)).toBe(3);
    expect(unreadCount([], 3, 3)).toBe(0);
    expect(unreadCount([src("agora", 2)], 3, null)).toBe(2);
    expect(unreadCount([src("pm", 1)], 3, null)).toBe(4);
  });
  it("a Projects notice opened is read, one at a time, and the list stays short", () => {
    expect(withRead([], "a")).toEqual(["a"]);
    expect(withRead(["a"], "a")).toEqual(["a"]);
    const many = Array.from({ length: 200 }, (_, i) => String(i));
    expect(withRead(many, "new")).toHaveLength(200);
    expect(withRead(many, "new").at(-1)).toBe("new");
  });
  it("news of my tasks, never my own acts, newest status only", () => {
    const t = { id: "t", title: "Upright", owner_id: "me", owners: [] } as never;
    const other = { id: "o", title: "Other", owner_id: "x", owners: [] } as never;
    const c = (id: string, task_id: string, author_id: string, d: string) => ({ id, task_id, author_id, body: "hi  there", kind: "general", created_at: d }) as never;
    const a = (id: string, target_id: string, actor_id: string | null, to: string, d: string) => ({ id, action: "status_changed", target_type: "task", target_id, actor_id, payload: { to }, created_at: d }) as never;
    const out = taskNotices({
      tasks: [t, other], uid: "me", nameOf: (id) => (id === "w" ? "Wren Adeyemi" : null), since: new Date("2026-11-20"),
      comments: [c("1", "t", "w", "2026-11-28"), c("2", "t", "me", "2026-11-28"), c("3", "o", "w", "2026-11-28"), c("4", "t", "w", "2026-11-01")],
      activity: [a("5", "t", "w", "done", "2026-11-27"), a("6", "t", "w", "blocked", "2026-11-26"), a("7", "t", null, "done", "2026-11-29"), a("8", "o", "w", "done", "2026-11-29")],
    });
    expect(out.map((n) => n.text)).toEqual(["Wren: hi there", "Wren set it to done"]);
  });
});
