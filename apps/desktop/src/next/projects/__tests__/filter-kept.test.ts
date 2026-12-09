import { beforeEach, describe, expect, test } from "vitest";
import { NO_FILTER } from "../model/tasks";
import { migrateFilter, resetProjectsUi, useUi } from "../state";

beforeEach(() => {
  localStorage.clear();
  resetProjectsUi();
});

describe("the Projects filter is kept between visits", () => {
  test("a filter set now is there after leaving and coming back, without the search words", () => {
    useUi.getState().setFilter({ status: ["blocked"], only: "late", done: false, q: "brake" });
    resetProjectsUi();
    const f = useUi.getState().filter;
    expect(f.status).toEqual(["blocked"]);
    expect(f.only).toBe("late");
    expect(f.done).toBe(false);
    expect(f.q).toBe("");
  });

  test("Clear is kept too", () => {
    useUi.getState().setFilter({ team: ["sus"] });
    useUi.getState().clearFilter();
    resetProjectsUi();
    expect(useUi.getState().filter).toEqual(NO_FILTER);
  });

  test("a damaged or old stored filter falls back to no filter", () => {
    expect(migrateFilter(null)).toEqual(NO_FILTER);
    expect(migrateFilter("x")).toEqual(NO_FILTER);
    const f = migrateFilter({ only: "someday", status: ["open", 3], from: "soon", to: "2026-12-01", dim: "yes" });
    expect(f.only).toBeNull();
    expect(f.status).toEqual(["open"]);
    expect(f.from).toBeNull();
    expect(f.to).toBe("2026-12-01");
    expect(f.dim).toBe(NO_FILTER.dim);
  });
});
