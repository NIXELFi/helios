import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { __resetSwYears, maySay, movesUp, noType, readSwYears, swYear, swYearsHere, tooNew } from "../useSwYears";
import { dropStaleMarkers } from "../useLocalFolderScan";
import { fileTypeProblem } from "../name-rules";
import { findUnmatchedLocal } from "../find-unmatched";
import type { LocalFile } from "../useLocalFolderScan";
import type { VaultFile } from "../types";

const sha = (c: string) => c.repeat(64);
const copy = (basename: string, c: string) => ({ basename, absolutePath: `/v/${basename}`, sha256: sha(c) });

beforeEach(() => {
  invoke.mockReset();
  localStorage.clear();
  __resetSwYears();
});

describe("which SolidWorks a file was saved in", () => {
  it("is read once per content, only for what can say, and kept over a relaunch", async () => {
    invoke.mockImplementation(async (_: string, a: { paths: string[] }) => a.paths.map((p) => (p.includes("new") ? 2026 : p.includes("old") ? 2025 : null)));
    const files = [copy("new.SLDPRT", "a"), copy("old.sldasm", "b"), copy("data.csv", "c"), copy("BRACKET", "d"), copy("bad.SLDDRW", "e")];
    await readSwYears(files);
    expect(invoke.mock.calls[0]![1].paths).toEqual(["/v/new.SLDPRT", "/v/old.sldasm", "/v/BRACKET", "/v/bad.SLDDRW"]);
    expect([swYear(sha("a")), swYear(sha("b")), swYear(sha("e")), swYear(null)]).toEqual([2026, 2025, null, null]);
    await readSwYears(files);
    expect(invoke).toHaveBeenCalledTimes(1);
    __resetSwYears();
    expect(swYear(sha("a"))).toBe(2026);
  });
  it("what was found while it read is read after it", async () => {
    let go!: (x: number[]) => void;
    invoke.mockImplementationOnce(() => new Promise((ok) => { go = ok; })).mockResolvedValue([2025]);
    const first = readSwYears([copy("a.SLDPRT", "a")]);
    await readSwYears([copy("a.SLDPRT", "a"), copy("b.SLDPRT", "b")]);
    go([2026]);
    await first;
    await vi.waitFor(() => expect(swYear(sha("b"))).toBe(2025));
  });
  it("an app without the command knows nothing, and says nothing", async () => {
    invoke.mockRejectedValue(new Error("no such command"));
    await readSwYears([copy("a.SLDPRT", "a")]);
    expect(swYear(sha("a"))).toBeNull();
    expect(await swYearsHere()).toEqual([]);
    expect(tooNew(2026, null)).toBeNull();
    expect(movesUp(2026, null, 3)).toBeNull();
  });
  it("is said when it matters, and only then", () => {
    expect(tooNew(2026, 2025)).toContain("This computer has 2025");
    expect(tooNew(2025, 2025)).toBeNull();
    expect(tooNew(2025, 2026)).toBeNull();
    expect(movesUp(2026, 2025, 19)).toContain("v19 was 2025");
    expect(movesUp(2025, 2026, 19)).toBeNull();
    expect(noType("BRACKET", 2026)).toContain("no type");
    expect(noType("BRACKET.SLDPRT", 2026)).toBeNull();
    expect(noType("Makefile", null)).toBeNull();
    expect(maySay("report.pdf")).toBe(false);
  });
});

describe("markers a crash left behind", () => {
  it("go when no SolidWorks has them, Office's stay", async () => {
    invoke.mockResolvedValue(true);
    const open = new Set(["A/p.SLDPRT", "notes.docx"]);
    await dropStaleMarkers("C:/v", open);
    expect([...open]).toEqual(["notes.docx"]);
  });
  it("count while it runs, or when that is not known", async () => {
    for (const answer of [async () => false, async () => null, async () => { throw new Error("no"); }]) {
      invoke.mockImplementation(answer);
      const open = new Set(["p.SLDPRT"]);
      await dropStaleMarkers("C:/v", open);
      expect(open.size).toBe(1);
    }
  });
  it("nothing is asked when there are none", async () => {
    await dropStaleMarkers("C:/v", new Set(["a.xlsx"]));
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("names", () => {
  it("a new file needs its type", () => {
    for (const n of ["BRACKET", "BRACKET.", ".SLDPRT", "a. b", " "]) expect(fileTypeProblem(n)).toContain("file type");
    for (const n of ["a.SLDPRT", "Part 1.2.sldasm", ".cfg.txt"]) expect(fileTypeProblem(n)).toBeNull();
  });
  it("a dot file is only ours when the vault has it", () => {
    const local = (relativePath: string) => ({ relativePath, basename: relativePath.split("/").pop()!, absolutePath: `/v/${relativePath}`, sha256: sha("a"), sizeBytes: 1 }) as LocalFile;
    expect(findUnmatchedLocal([{ id: "f", name: ".project_cache", folder_id: null } as VaultFile], [local(".project_cache"), local(".DS_Store"), local("new.txt")], []).map((l) => l.relativePath)).toEqual(["new.txt"]);
  });
});
