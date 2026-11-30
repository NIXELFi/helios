import { describe, expect, it } from "vitest";
import { ancestorsOf, descendantFolderIds, fileCountByFolder, filesUnder } from "../folder-scope";
import { duplicateProblem, nameProblem } from "../name-rules";
import { groupDeleted, topFolders } from "../../lib/deletedGroups";
import { searchFiles } from "../../lib/searchFiles";
import type { Folder, VaultFile } from "../types";

const fo = (id: string, parent: string | null, over: Partial<Folder> = {}): Folder => ({ id, vault_id: "v", parent_id: parent, name: id, created_at: "x", ...over });
const fi = (id: string, folder: string | null, over: Partial<VaultFile> = {}): VaultFile => ({ id, vault_id: "v", folder_id: folder, name: `${id}.SLDPRT`, latest_version_id: null, created_at: "x", ...over });

describe("folder scope", () => {
  const folders = [fo("a", null), fo("b", "a"), fo("c", "b")];
  const files = [fi("1", "a"), fi("2", "c"), fi("3", null)];
  it("covers subfolders, and null is everything", () => {
    expect([...descendantFolderIds(["a"], folders)].sort()).toEqual(["a", "b", "c"]);
    expect(filesUnder("b", files, folders).map((f) => f.id)).toEqual(["2"]);
    expect(filesUnder(null, files, folders)).toBe(files);
    expect(fileCountByFolder(files, folders).get("a")).toBe(2);
  });
  it("a folder under itself does not hang", () => {
    const loop = [fo("x", "y"), fo("y", "x")];
    expect(descendantFolderIds(["x"], loop).size).toBe(2);
    expect(fileCountByFolder([fi("1", "x")], loop).get("x")).toBe(1);
    expect(ancestorsOf("x", new Map(loop.map((f) => [f.id, f]))).length).toBe(2);
  });
});

describe("names", () => {
  it("refuses what would be a path", () => {
    for (const n of ["a/b", "a\\b", ".", "..", "a\u0001"]) expect(nameProblem(n)).not.toBe(null);
    expect(nameProblem("27-SU Uprights")).toBe(null);
  });
  it("is case blind about duplicates, per folder", () => {
    expect(duplicateProblem("folder", "UPRIGHTS", null, [fo("Uprights", null)], [])).toContain("already exists");
    expect(duplicateProblem("folder", "Uprights", "a", [fo("Uprights", null)], [])).toBe(null);
  });
});

describe("deleted, as acts", () => {
  it("a folder delete is one act, restored by its topmost folder", () => {
    const acts = groupDeleted(
      [fi("1", "a", { deleted_at: "2026-11-02T10:00:00Z", deleted_by: "u", delete_batch: "B" }), fi("2", "b", { deleted_at: "2026-11-02T10:00:00Z", deleted_by: "u", delete_batch: "B" })],
      [fo("a", null, { deleted_at: "2026-11-02T10:00:00Z", deleted_by: "u", delete_batch: "B" }), fo("b", "a", { deleted_at: "2026-11-02T10:00:00Z", deleted_by: "u", delete_batch: "B" })],
    );
    expect(acts).toHaveLength(1);
    expect(acts[0]!.files).toHaveLength(2);
    expect(topFolders(acts[0]!).map((f) => f.id)).toEqual(["a"]);
  });
  it("loose files group by person and minute, newest act first", () => {
    const at = (s: string) => `2026-11-02T10:00:${s}Z`;
    const acts = groupDeleted([
      fi("1", null, { deleted_at: at("00"), deleted_by: "u" }), fi("2", null, { deleted_at: at("40"), deleted_by: "u" }),
      fi("3", null, { deleted_at: at("41"), deleted_by: "w" }), fi("4", null, { deleted_at: "2026-11-03T10:00:00Z", deleted_by: "u" }),
    ], []);
    expect(acts.map((a) => a.files.map((f) => f.id))).toEqual([["4"], ["3"], ["1", "2"]]);
  });
});

describe("search", () => {
  const files = [fi("caliper_bracket_front", null), fi("hub", null)];
  it("finds by name first, then by other words when asked to", () => {
    expect(searchFiles("caliper", files, null).map((h) => h.file.id)).toEqual(["caliper_bracket_front"]);
    expect(searchFiles("laser quote", files, null)).toEqual([]);
    expect(searchFiles("laser quote", files, null, (f) => (f.id === "hub" ? "for laser quote" : "")).map((h) => h.file.id)).toEqual(["hub"]);
  });
  it("prop tokens narrow, with or without words", () => {
    const props = new Map([["hub", [{ name: "Material", value: "7075-T6" }]]]);
    expect(searchFiles("prop:Material=7075", files, props).map((h) => h.file.id)).toEqual(["hub"]);
    expect(searchFiles("Caliper prop:Material=7075", files, props)).toEqual([]);
  });
});
