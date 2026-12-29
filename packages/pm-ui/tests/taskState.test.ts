import { afterAll, beforeAll, describe, it, expect } from "vitest";
import { taskOutlineState, daysUntilDue } from "../src/taskState";

// ─── regression: setHours() mutation ────────────────────────────────────────
// Both taskOutlineState and daysUntilDue previously called today.setHours(),
// which mutated the caller's Date in-place. After the fix they build a fresh
// midnight Date without touching `today`.

describe("taskOutlineState — does not mutate the `today` argument", () => {
  it("leaves the hour/minute/second of today unchanged", () => {
    const today = new Date(2026, 5, 22, 14, 30, 0, 0); // 2026-06-22 14:30:00
    const original = today.getTime();

    taskOutlineState(
      { status: "in_progress", due_date: "2026-06-25", estimate_days: null },
      today,
    );

    // today must not have been mutated to midnight.
    expect(today.getTime()).toBe(original);
    expect(today.getHours()).toBe(14);
  });

  it("past_due when due_date is before today", () => {
    const today = new Date(2026, 5, 22); // 2026-06-22
    expect(
      taskOutlineState(
        { status: "in_progress", due_date: "2026-06-20", estimate_days: null },
        today,
      ),
    ).toBe("past_due");
  });

  it("done regardless of due_date", () => {
    expect(
      taskOutlineState({ status: "done", due_date: "2020-01-01", estimate_days: null }),
    ).toBe("done");
  });
});

describe("daysUntilDue — does not mutate the `today` argument", () => {
  it("leaves the hour/minute/second of today unchanged", () => {
    const today = new Date(2026, 5, 22, 9, 0, 0, 0); // 2026-06-22 09:00:00
    const original = today.getTime();

    daysUntilDue("2026-06-25", today);

    expect(today.getTime()).toBe(original);
    expect(today.getHours()).toBe(9);
  });

  it("returns null for null input", () => {
    expect(daysUntilDue(null)).toBeNull();
  });

  it("returns correct days for a future date", () => {
    const today = new Date(2026, 5, 22); // 2026-06-22
    expect(daysUntilDue("2026-06-25", today)).toBe(3);
  });

  it("returns 0 for today", () => {
    const today = new Date(2026, 5, 22);
    expect(daysUntilDue("2026-06-22", today)).toBe(0);
  });

  it("returns negative for past date", () => {
    const today = new Date(2026, 5, 22);
    expect(daysUntilDue("2026-06-20", today)).toBe(-2);
  });
});

// Clocks change on 14 March and 7 November 2027 there: those days have 23 and 25 hours.
describe("days until due across a clock change", () => {
  const zone = process.env.TZ;
  beforeAll(() => { process.env.TZ = "America/New_York"; });
  afterAll(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });

  it("counts calendar days", () => {
    expect(new Date(2027, 2, 15).getTime() - new Date(2027, 2, 14).getTime()).toBe(23 * 3_600_000);
    const march = new Date(2027, 2, 13, 14, 0);
    expect(daysUntilDue("2027-03-15", march)).toBe(2);
    expect(daysUntilDue("2027-03-15", new Date(2027, 2, 14, 14, 0))).toBe(1);
    const november = new Date(2027, 10, 8, 14, 0);
    expect(daysUntilDue("2027-11-07", november)).toBe(-1);
    expect(daysUntilDue("2027-11-08", november)).toBe(0);
  });

  it("calls a task approaching on the right day", () => {
    const task = { status: "in_progress" as const, due_date: "2027-03-18", estimate_days: null };
    expect(taskOutlineState(task, new Date(2027, 2, 10, 9, 0))).toBe("default");
    expect(taskOutlineState(task, new Date(2027, 2, 11, 9, 0))).toBe("approaching");
  });
});
