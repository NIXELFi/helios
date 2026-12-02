import { describe, expect, it } from "vitest";
import type { Folder } from "../types";
import { applyRule, extOf, leaveOutTest, normalizeExt, parseLeaveOut, folderLeftOut, leftOutWhy, NO_LEAVE_OUT } from "../leave-out";

const folder = (id: string, parent_id: string | null): Folder => ({ id, vault_id: "v1", parent_id, name: id, created_at: "x" });
const FOLDERS = [folder("data", null), folder("runs", "data"), folder("cad", null)];
const f = (name: string, folder_id: string | null = null) => ({ name, folder_id });
const NONE = { folders: [], exts: [] };

describe("normalizeExt", () => {
  it.each([["csv", "csv"], [".CSV", "csv"], ["*.bin", "bin"], ["  .Bin ", "bin"], ["SLDPRT", "sldprt"]])("%s -> %s", (a, b) => expect(normalizeExt(a)).toBe(b));
  it.each(["", ".", "*", "*.*", "a b", "a/b", "tar.gz", "x".repeat(17)])("refuses %j", (a) => expect(normalizeExt(a)).toBeNull());
});

describe("extOf", () => {
  it("takes the last suffix, in lower case", () => {
    expect(extOf("Run 3.final.CSV")).toBe("csv");
    expect(extOf("README")).toBeNull();
    expect(extOf(".gitignore")).toBeNull();
    expect(extOf("odd.")).toBeNull();
  });
});

describe("parseLeaveOut", () => {
  it("anything that is not the shape is no rule at all", () => {
    for (const x of [undefined, null, 3, "csv", [], { folders: "a", exts: 4 }]) expect(parseLeaveOut(x)).toEqual(NONE);
  });
  it("keeps the good entries, once each", () => {
    expect(parseLeaveOut({ folders: ["a", 1, "a"], exts: [".CSV", "csv", "*", "bin"] })).toEqual({ folders: ["a"], exts: ["csv", "bin"] });
  });
});

describe("applyRule", () => {
  it("adds once and removes", () => {
    const one = applyRule(NONE, "ext", "csv", true);
    expect(applyRule(one, "ext", "csv", true).exts).toEqual(["csv"]);
    expect(applyRule(one, "ext", "csv", false)).toEqual(NONE);
    expect(applyRule(one, "folder", "data", true)).toEqual({ folders: ["data"], exts: ["csv"] });
  });
});

describe("leaveOutTest", () => {
  it("is null without rules, so nothing downstream changes", () => expect(leaveOutTest(NONE, NONE, FOLDERS)).toBeNull());
  it("a folder covers what is under it and nothing beside it", () => {
    const t = leaveOutTest(NONE, { folders: ["data"], exts: [] }, FOLDERS)!;
    expect(t(f("a.sldprt", "data"))).toEqual({ by: "mine", kind: "folder", value: "data" });
    expect(t(f("a.sldprt", "runs"))?.value).toBe("data");
    expect(t(f("a.sldprt", "cad"))).toBeNull();
    expect(t(f("a.sldprt"))).toBeNull();
  });
  it("a format covers every folder, whatever the case", () => {
    const t = leaveOutTest({ folders: [], exts: ["csv"] }, NONE, FOLDERS)!;
    expect(t(f("LOG.CSV", "cad"))).toEqual({ by: "team", kind: "ext", value: "csv" });
    expect(t(f("notcsv", "cad"))).toBeNull();
  });
  it("the rule for everyone is named before the one of this computer", () => {
    expect(leaveOutTest({ folders: [], exts: ["bin"] }, { folders: ["data"], exts: ["bin"] }, FOLDERS)!(f("a.bin", "data"))?.by).toBe("team");
  });
  it("a parent loop ends", () => {
    const t = leaveOutTest(NONE, { folders: ["x"], exts: [] }, [folder("a", "b"), folder("b", "a")])!;
    expect(t(f("a.bin", "a"))).toBeNull();
  });
});

describe("folderLeftOut and leftOutWhy", () => {
  const F = [
    { id: "top", parent_id: null, name: "Testing" },
    { id: "sub", parent_id: "top", name: "Run 1" },
    { id: "cad", parent_id: null, name: "Chassis" },
  ] as never[];
  const name = (id: string) => (F as { id: string; name: string }[]).find((f) => f.id === id)?.name;
  const team = leaveOutTest({ folders: ["top"], exts: ["csv"] }, NO_LEAVE_OUT, F);
  const mine = leaveOutTest(NO_LEAVE_OUT, { folders: ["cad"], exts: [] }, F);

  it("a folder is left out by its own rule or one above it, never by a format", () => {
    expect(folderLeftOut(team, "top")?.value).toBe("top");
    expect(folderLeftOut(team, "sub")?.value).toBe("top");
    expect(folderLeftOut(team, "cad")).toBeNull();
    expect(folderLeftOut(team, null)).toBeNull();
    expect(folderLeftOut(null, "top")).toBeNull();
  });
  it("says by whom, and which folder above is the reason", () => {
    expect(leftOutWhy(folderLeftOut(team, "top")!, name, "top")).toBe("Left out of downloads for everyone.");
    expect(leftOutWhy(folderLeftOut(team, "sub")!, name, "sub")).toBe("Testing is left out of downloads for everyone.");
    expect(leftOutWhy(folderLeftOut(mine, "cad")!, name, "cad")).toMatch(/^You left it out of downloads on this (PC|Mac|computer)\.$/);
    expect(leftOutWhy(team!({ name: "a.csv", folder_id: "cad" })!, name)).toBe(".csv files are left out of downloads for everyone.");
    expect(leftOutWhy({ by: "mine", kind: "ext", value: "bin" }, name)).toMatch(/^You left \.bin files out of downloads on this/);
    expect(leftOutWhy({ by: "team", kind: "folder", value: "gone" }, name)).toBe("A folder above it is left out of downloads for everyone.");
  });
});
