import { describe, expect, it } from "vitest";
import type { TaskRow } from "@helios/pm-ui";
import { DUPLICATE_MAX, duplicatePlan, duplicateUndoWhyNot } from "../model/duplicate";

const t = (id: string, parent: string | null, o: Partial<TaskRow> = {}): TaskRow => ({ id, parent_task_id: parent, title: id, status: "done", on_critical_path: true, created_by: "u", owner_id: "u", owner: { id: "u" }, owners: [{ id: "u" }, { id: "v" }], subteam_id: "s", subteams: [{ id: "s" }], due_date: "2026-12-01", ...o }) as unknown as TaskRow;

describe("Duplicate", () => {
  it("copies the task and every subtask under it, parents first, Not started, beside the original", () => {
    const all = [t("a", "top"), t("b", "a"), t("c", "b"), t("d", "a"), t("x", null)];
    let n = 0;
    const plan = duplicatePlan(all[0]!, all, () => `n${++n}`)!;
    expect(plan.map((p) => [p.id, p.parent_task_id, p.title])).toEqual([["n1", "top", "a (copy)"], ["n2", "n1", "b"], ["n3", "n2", "c"], ["n4", "n1", "d"]]);
    expect(plan.every((p) => p.status === "not_started" && !p.on_critical_path && p.created_by === null)).toBe(true);
    expect(plan[0]!.owners.map((u) => u.id)).toEqual(["u", "v"]);
    expect(plan[0]!.due_date).toBe("2026-12-01");
  });
  it("a loop in the data is copied once, and too many is refused", () => {
    const loop = [t("a", "b"), t("b", "a")];
    expect(duplicatePlan(loop[0]!, loop)!.length).toBe(2);
    const many = [t("r", null), ...Array.from({ length: DUPLICATE_MAX }, (_, i) => t(`k${i}`, "r"))];
    expect(duplicatePlan(many[0]!, many)).toBeNull();
  });
});

describe("Duplicate's Undo", () => {
  const all = [t("a", null), t("b", "a")];
  let n = 0;
  const plan = duplicatePlan(all[0]!, all, () => `n${++n}`)!;
  const now = (o: (x: TaskRow[]) => TaskRow[] = (x) => x) => o([...all, ...plan.map((p) => ({ ...p }))]);
  it("takes the copies away while they are as made", () => {
    expect(duplicateUndoWhyNot(plan, now(), [], [])).toBeNull();
  });
  it("protects a build record attached to a copy", () => {
    expect(duplicateUndoWhyNot(plan, now(), [], [], [], [{ task_id: "n2" }])).toMatch(/build/);
  });
  it("protects secondary teams and both ends of waiting-on links", () => {
    const changed = now();
    changed[3]!.subteams = [...changed[3]!.subteams, { ...changed[3]!.subteams[0]!, id: "other" }];
    expect(duplicateUndoWhyNot(plan, changed, [], [], [])).toMatch(/changed/);
    const edge = (predecessor_id: string, successor_id: string) => ({ predecessor_id, successor_id });
    expect(duplicateUndoWhyNot(plan, now(), [], [], [edge("a", "n2")])).toMatch(/dependency/);
    expect(duplicateUndoWhyNot(plan, now(), [], [], [edge("n1", "b")])).toMatch(/dependency/);
    expect(duplicateUndoWhyNot(plan, now(), [], [], [edge("a", "b")])).toBeNull();
  });
  it("refuses when anything was added under them, changed, commented or linked", () => {
    expect(duplicateUndoWhyNot(plan, now((x) => [...x, t("g", "n2")]), [], [])).toMatch(/added under/);
    expect(duplicateUndoWhyNot(plan, now((x) => x.map((y) => (y.id === "n2" ? { ...y, due_date: "2027-01-01" } : y))), [], [])).toMatch(/changed/);
    expect(duplicateUndoWhyNot(plan, now((x) => x.map((y) => (y.id === "n2" ? { ...y, owners: [] } : y))), [], [])).toMatch(/changed/);
    expect(duplicateUndoWhyNot(plan, now(), [{ task_id: "n2" }], [])).toMatch(/comment|link/);
    expect(duplicateUndoWhyNot(plan, now(), [], [{ task_id: "n1" }])).toMatch(/comment|link/);
    expect(duplicateUndoWhyNot(plan, now((x) => x.filter((y) => y.id !== "n2")), [], [])).toMatch(/changed|gone/);
  });
});
