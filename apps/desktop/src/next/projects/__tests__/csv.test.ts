import { describe, expect, it } from "vitest";
import type { TaskRow } from "@helios/pm-ui";
import { csvFile, toCsv } from "../../../modules/purchasing/finance/api";
import { taskCsvRows } from "../model/csv";

const t = (o: Partial<TaskRow>): TaskRow => ({ id: "t1", title: "Brake pedal", status: "in_progress", priority: "high", owner_id: "u1", owners: [], subteam: { name: "Brakes" }, subsystem: null, type: "task", start_date: "2026-12-01", due_date: "2026-12-10T00:00:00Z", parent_task_id: null, ...o }) as unknown as TaskRow;

describe("Save as CSV", () => {
  it("is one row per task, in words, with whose and what it is part of", () => {
    const rows = taskCsvRows([t({}), t({ id: "t2", title: "=SUM(1)", owner_id: null, status: "done", parent_task_id: "t1", due_date: null })], (id) => (id === "u1" ? "Tess" : "?"), (id) => (id === "t1" ? "Brake pedal" : undefined));
    expect(rows[0]).toMatchObject({ Task: "Brake pedal", Status: "In progress", Priority: "High", Owner: "Tess", Subteam: "Brakes", Start: "2026-12-01", Due: "2026-12-10", "Part of": "" });
    expect(rows[1]).toMatchObject({ Owner: "", Status: "Done", Due: "", "Part of": "Brake pedal" });
    // A title that looks like a formula is not run by Excel.
    expect(toCsv(rows).split("\n")[2]!.startsWith("'=SUM(1)")).toBe(true);
  });
});

describe("CSV cells", () => {
  it("guards every formula start, a leading minus too, and quotes carriage returns", () => {
    const out = toCsv([{ a: "-1+cmd", b: "@x", c: "line\rbreak", d: -5, e: "\tx", f: "-12.50" }]).split("\n")[1]!;
    // A plain negative amount stays a number.
    expect(out).toBe(`'-1+cmd,'@x,"line\rbreak",-5,'\tx,-12.50`);
  });
  it("files start with a BOM so Excel reads UTF-8", () => {
    expect(csvFile("a,b")).toBe("﻿a,b");
  });
});
