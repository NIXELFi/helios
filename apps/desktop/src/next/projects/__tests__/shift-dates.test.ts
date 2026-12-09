import { describe, expect, test } from "vitest";
import { shiftDates } from "../model/tasks";

describe("Move dates (Projects and Today)", () => {
  test("moves start and due by whole days, across months", () => {
    expect(shiftDates({ start_date: "2026-11-28", due_date: "2026-12-31" }, 7)).toEqual({ start_date: "2026-12-05", due_date: "2027-01-07" });
    expect(shiftDates({ start_date: null, due_date: "2026-03-01T00:00:00Z" }, -1)).toEqual({ due_date: "2026-02-28" });
  });
  test("a task with no dates has nothing to move", () => {
    expect(shiftDates({ start_date: null, due_date: null }, 1)).toBeNull();
  });
});
