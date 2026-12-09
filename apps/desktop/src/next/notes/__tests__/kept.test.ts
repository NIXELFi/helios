import { beforeEach, describe, expect, it } from "vitest";
import { readOpen, readSearch, searchOf, writeOpen, writeSearch } from "../kept";

beforeEach(() => localStorage.clear());

describe("Notes keeps its open folders and last search, per notes folder", () => {
  it("open folders come back for the same folder only", () => {
    writeOpen("/kb", new Set(["Brakes", "Brakes/Calipers"]));
    expect([...readOpen("/kb")]).toEqual(["Brakes", "Brakes/Calipers"]);
    expect(readOpen("/other").size).toBe(0);
    expect(readOpen(null).size).toBe(0);
  });
  it("the last search comes back, a damaged one is no search", () => {
    writeSearch("/kb", { text: "caliper", facets: { car: "SDM26", subteam: "", type: "" }, phrase: true });
    expect(readSearch("/kb")).toEqual({ text: "caliper", facets: { car: "SDM26", subteam: "", type: "" }, phrase: true });
    expect(readSearch("/other").text).toBe("");
    expect(searchOf({ text: 3, facets: "x" })).toEqual({ text: "", facets: { car: "", subteam: "", type: "" }, phrase: false });
  });
});
