import { beforeEach, describe, expect, test } from "vitest";
import { NO_FILTER } from "../model/tasks";
import { keepFilterFor, migrateFilter, resetProjectsUi, useUi } from "../state";

beforeEach(() => {
  localStorage.clear();
  resetProjectsUi();
});

describe("the Projects filter is kept between visits, per account", () => {
  test("a link to completed work overrides Open tasks only for this visit", () => {
    keepFilterFor("u1");
    useUi.getState().pickFilter({ done: false });
    useUi.getState().setFilter({ status: ["done"] });
    expect(useUi.getState().filter.done).toBe(true);
    resetProjectsUi();
    keepFilterFor("u1");
    expect(useUi.getState().filter.done).toBe(false);
  });
  test("a filter picked in the bar is there after leaving and coming back, without the search words", () => {
    keepFilterFor("u1");
    useUi.getState().pickFilter({ status: ["blocked"], only: "late", done: false, q: "brake" });
    resetProjectsUi();
    keepFilterFor("u1");
    const f = useUi.getState().filter;
    expect(f.status).toEqual(["blocked"]);
    expect(f.only).toBe("late");
    expect(f.done).toBe(false);
    expect(f.q).toBe("");
  });

  test("another account does not get it", () => {
    keepFilterFor("u1");
    useUi.getState().pickFilter({ status: ["blocked"] });
    resetProjectsUi();
    keepFilterFor("u2");
    expect(useUi.getState().filter).toEqual(NO_FILTER);
  });

  test("a filter set for you (a link to one person's work, a scope switch) is not kept", () => {
    keepFilterFor("u1");
    useUi.getState().pickFilter({ team: ["sus"] });
    useUi.getState().clearFilter();
    useUi.getState().setFilter({ who: "someone", done: false });
    resetProjectsUi();
    keepFilterFor("u1");
    expect(useUi.getState().filter.team).toEqual(["sus"]);
    expect(useUi.getState().filter.who).toBeNull();
  });

  test("Clear in the bar is kept", () => {
    keepFilterFor("u1");
    useUi.getState().pickFilter({ team: ["sus"] });
    useUi.getState().pickClear();
    resetProjectsUi();
    keepFilterFor("u1");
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
