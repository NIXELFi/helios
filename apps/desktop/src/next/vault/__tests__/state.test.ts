import { describe, expect, it } from "vitest";
import { activeLockMap, classifyCheckIn, classifyCheckOut, type ClassifyCtx } from "../../../modules/vault/data/batch-classify";
import { shouldHoldBack } from "../../../modules/vault/data/local-match";
import type { Folder, Lock, VaultFile, Version } from "../../../modules/vault/data/types";
import type { LocalFile } from "../../../modules/vault/data/useLocalFolderScan";
import { codeOf, computeStates, groupOf, ledgerHeals, noteLine, noteText, versionPairs, type StateInput } from "../state";
import { factLine, hereText, refusal } from "../words";
import { groupRows, placeLocals, rollups, filterRows, type Row, byType } from "../rows";

const FOLDERS: Folder[] = [
  { id: "fo", vault_id: "v", parent_id: null, name: "Uprights", created_at: "x" },
  { id: "re", vault_id: "v", parent_id: "fo", name: "Rears", created_at: "x" },
];
const file = (id: string, over: Partial<VaultFile> = {}, num = 14, sha = `${id}-latest`): VaultFile => ({
  id, vault_id: "v", folder_id: "fo", name: `${id}.SLDPRT`, latest_version_id: `${id}-v${num}`, created_at: "2026-09-01T00:00:00Z", published_at: "2026-09-02T00:00:00Z",
  latest: { id: `${id}-v${num}`, file_id: id, version_num: num, sha256: sha, size_bytes: 1000, author_id: "a", comment: null, parent_version_id: null, revision: null, created_at: "2026-11-20T00:00:00Z" },
  ...over,
});
const local = (id: string, sha: string, readonly: boolean | null = true, over: Partial<LocalFile> = {}): LocalFile => ({ basename: `${id}.SLDPRT`, relativePath: `Uprights/${id}.SLDPRT`, absolutePath: `/h/Uprights/${id}.SLDPRT`, sha256: sha, sizeBytes: 1, readonly: readonly ?? undefined, ...over });
const lock = (id: string, user: string, at = "2026-11-10T00:00:00Z"): Lock => ({ id: `l-${id}`, file_id: id, user_id: user, acquired_at: at, released_at: null, force_released_by: null });

const input = (over: Partial<Omit<StateInput, "files">> & { files: VaultFile[] }): StateInput => ({
  folders: FOLDERS, localFiles: [], vaultPath: "/h", rootMissing: false, openInSw: new Set(), lockByFile: new Map(), me: "me", ledger: {},
  versionNums: new Map(), versionsAnswered: new Set(), cadRunning: false, kept: new Set(), ...over,
});
const locks = (...l: Lock[]) => new Map(l.map((x) => [x.file_id, x]));
const one = (over: Partial<Omit<StateInput, "files">> & { files: VaultFile[] }) => computeStates(input(over)).get(over.files[0]!.id)!;
const ledger = (id: string, sha: string) => ({ [`uprights/${id}.sldprt`]: { sha256: sha } });

describe("bytes here", () => {
  it("knows nothing without a folder, before a scan, or with the drive gone", () => {
    const files = [file("a")];
    expect(one({ files, vaultPath: null }).here).toBe("noFolder");
    expect(one({ files, localFiles: null }).here).toBe("reading");
    expect(one({ files, rootMissing: true }).here).toBe("unreachable");
    expect(groupOf(one({ files, localFiles: null }))).toBe("rest");
  });
  it("not here, not stored, current in any case", () => {
    expect(one({ files: [file("a")] }).here).toBe("notHere");
    expect(one({ files: [file("a", { name: "file.rst", folder_id: null })] }).here).toBe("notStored");
    expect(one({ files: [file("a")], localFiles: [local("a", "A-LATEST")] }).here).toBe("current");
  });
  it("read only and different is behind, until the server says it is no version", () => {
    const files = [file("a")];
    const base = { files, localFiles: [local("a", "old")] };
    expect(one(base).here).toBe("behind");
    expect(one(base).localNum).toBe(null);
    expect(hereText(files[0]!, one(base))).toBe("Update");
    const known = one({ ...base, versionNums: new Map([["a:old", 11]]), versionsAnswered: new Set(["a:old"]) });
    expect(known.localNum).toBe(11);
    expect(hereText(files[0]!, known)).toBe("Update to v14");
    expect(one({ ...base, versionsAnswered: new Set(["a:old"]) }).here).toBe("edited");
  });
  it("writable: an untouched older copy is behind, anything else is an edit", () => {
    const files = [file("a")];
    expect(one({ files, localFiles: [local("a", "old", false)], ledger: ledger("a", "OLD") }).here).toBe("behind");
    expect(one({ files, localFiles: [local("a", "new", false)], ledger: ledger("a", "a-latest") }).here).toBe("edited");
    expect(one({ files, localFiles: [local("a", "new", null)] }).here).toBe("edited");
  });
  it("two versions needs positive evidence", () => {
    const files = [file("a")];
    const base = { files, localFiles: [local("a", "new", false)], ledger: ledger("a", "six") };
    expect(one(base).here).toBe("edited"); // the base is not known to be older
    const nums = new Map([["a:six", 6]]);
    expect(one({ ...base, versionNums: nums }).here).toBe("twoVersions");
    expect(one({ ...base, versionNums: nums }).baseNum).toBe(6);
    // Mine, and the newer version landed before I took it: a stale ledger, not a fork.
    expect(one({ ...base, versionNums: nums, lockByFile: locks(lock("a", "me", "2026-11-25T00:00:00Z")) }).here).toBe("edited");
    expect(one({ ...base, versionNums: nums, lockByFile: locks(lock("a", "me", "2026-11-10T00:00:00Z")) }).here).toBe("twoVersions");
    expect(one({ ...base, versionNums: nums, lockByFile: locks(lock("a", "me", "2026-11-25T00:00:00Z")), kept: new Set(["a"]) }).here).toBe("twoVersions");
    expect(one({ ...base, versionNums: nums, lockByFile: null }).here).toBe("edited");
  });
});

describe("who", () => {
  it("null locks are asking, never nobody", () => {
    const s = one({ files: [file("a")], lockByFile: null, localFiles: [local("a", "a-latest")] });
    expect(s.who).toBe("asking");
    expect(groupOf(s)).toBe("rest");
    // An edit is not called unlocked while nobody has said so.
    const e = one({ files: [file("a")], lockByFile: null, localFiles: [local("a", "x", false)] });
    expect(codeOf(e)).toBe("asking");
    expect(hereText(file("a"), e)).toBe("Edited");
  });
  it("both columns survive: someone else has it and I edited it", () => {
    const s = one({ files: [file("a")], lockByFile: locks(lock("a", "other")), localFiles: [local("a", "x", false)] });
    expect(s.who).toBe("other");
    expect(s.here).toBe("edited");
    expect(codeOf(s)).toBe("loose");
    expect(groupOf(s)).toBe("differs");
  });
});

describe("saved", () => {
  const files = [file("a")];
  const mine = locks(lock("a", "me"));
  it("a sidecar means unsaved", () => {
    const s = one({ files, lockByFile: mine, localFiles: [local("a", "x", false)], openInSw: new Set(["Uprights/a.SLDPRT"]) });
    expect(s.saved).toBe("unsaved");
    expect(codeOf(s)).toBe("yoursUnsaved");
    expect(hereText(files[0]!, s)).toBe("Unsaved");
  });
  it("a running SolidWorks that nothing can ask is unknown, and unknown counts as unsaved", () => {
    const s = one({ files, lockByFile: mine, localFiles: [local("a", "x", false)], cadRunning: true });
    expect(s.saved).toBe("unknown");
    expect(codeOf(s)).toBe("yoursUnsaved");
  });
  it("Excel is not SolidWorks", () => {
    const x = file("a", { name: "a.xlsx" });
    const s = one({ files: [x], lockByFile: mine, localFiles: [local("a", "x", false, { basename: "a.xlsx", relativePath: "Uprights/a.xlsx" })], openInSw: new Set(["Uprights/a.xlsx"]), cadRunning: true });
    expect(hereText(x, s)).toBe("Open elsewhere");
    expect(factLine(x, s, () => "X")).toContain("open in another program");
  });
});

describe("drafts", () => {
  it("published_at decides, not latest_version_id", () => {
    const d = file("a", { published_at: null });
    const s = one({ files: [d], lockByFile: locks(lock("a", "me")), localFiles: [local("a", "a-latest", false)] });
    expect(s.draft).toBe(true);
    expect(codeOf(s)).toBe("draft");
    expect(groupOf(s)).toBe("yours"); // a lock of mine is mine, whoever can see the file
    expect(groupOf(one({ files: [d], localFiles: [local("a", "a-latest", false)] }))).toBe("differs");
  });
  it("an older server without the column falls back to no version", () => {
    expect(one({ files: [file("a", { published_at: undefined })] }).draft).toBe(false);
    expect(one({ files: [file("a", { published_at: undefined, latest_version_id: null, latest: null })] }).draft).toBe(true);
  });
});

describe("agrees with the batch classifier and with auto sync", () => {
  const shas = ["f-latest", "old", "x"];
  const ro = [true, false, null];
  const who = [null, "me", "other"] as const;
  const led = [undefined, "f-latest", "old", "x"];
  const cases: [string, boolean | null, (typeof who)[number], string | undefined][] = [];
  for (const s of shas) for (const r of ro) for (const w of who) for (const l of led) cases.push([s, r, w, l]);
  it.each(cases)("sha %s readonly %s held %s ledger %s", (sha, readonly, w, l) => {
    const f = file("f");
    const localFiles = [local("f", sha, readonly)];
    const lk = w ? [lock("f", w, "2026-11-25T00:00:00Z")] : [];
    const entries = l ? ledger("f", l) : {};
    const s = one({ files: [f], localFiles, lockByFile: locks(...lk), ledger: entries });
    const ctx: ClassifyCtx = { localFiles, folders: FOLDERS, versionsByFileId: new Map([["f", [{ ...f.latest!, properties: null } as Version]]]), lockByFile: activeLockMap(lk), currentUserId: "me", ledger: entries };
    const out = classifyCheckOut(f, ctx).kind;
    const inn = classifyCheckIn(f, ctx, true);
    expect(s.who).toBe(out === "mine" ? "me" : out === "other" ? "other" : "nobody");
    if (out === "local-edits") expect(["edited", "twoVersions"]).toContain(s.here);
    if (out === "eligible") expect(["current", "behind"]).toContain(s.here);
    if (inn.kind === "eligible") expect(s.here === "edited" || s.here === "twoVersions").toBe(inn.changed);
    if (inn.kind === "mine-stale") expect(s.here).toBe("behind");
    // What auto sync would download over is never shown as an edit.
    if (sha !== "f-latest" && !w && !shouldHoldBack(localFiles[0]!, l)) expect(s.here).toBe("behind");
    if (sha !== "f-latest" && !w && shouldHoldBack(localFiles[0]!, l)) expect(codeOf(s)).toBe("loose");
  });
});

describe("ledger", () => {
  it("heals an entry that names another version, and never makes one", () => {
    const files = [file("a"), file("b")];
    const localFiles = [local("a", "a-latest"), local("b", "b-latest")];
    const l = ledger("a", "stale");
    const st = computeStates(input({ files, localFiles, ledger: l }));
    expect(ledgerHeals(st, files, FOLDERS, l)).toEqual([{ rel: "Uprights/a.SLDPRT", sha: "a-latest" }]);
    const tomb = { "uprights/a.sldprt": { sha256: "stale", deletedAt: "2026-11-01" } };
    expect(ledgerHeals(st, files, FOLDERS, tomb)).toEqual([]);
  });
  it("asks about edits, older copies and what they were made from", () => {
    const pairs = versionPairs([file("a"), file("b")], FOLDERS, [local("a", "x", false), local("b", "b-latest")], ledger("a", "six"));
    expect(pairs).toMatchObject([{ fileId: "a", sha256: "x" }, { fileId: "a", sha256: "six" }]);
  });
});

describe("words", () => {
  it("machine notes are no note", () => {
    for (const t of ["bulk check-in", "Checked in from Checkouts", "folder check-in (A/B)", "added from local folder", "", null]) expect(noteLine(t)).toBe(null);
    expect(noteText("Restored from v11 \u2014 wall too thin")).toEqual({ text: "wall too thin", restored: 11 });
    expect(noteLine("Restored from v11")).toBe("v11 put back");
    expect(noteLine("wall 2.5 \u2014 after FEA")).toBe("wall 2.5, after FEA");
  });
  it("turns a machine refusal into a sentence", () => {
    expect(refusal("no active lock held by caller for file 1111")).toBe("You no longer have it checked out.");
    expect(refusal("This file is already checked out.")).toBe("This file is already checked out.");
    expect(refusal(null)).toBe("The vault did not say why.");
  });
  it("states facts", () => {
    const f = file("a");
    const at = one({ files: [f], localFiles: [local("a", "a-latest")] });
    expect(factLine(f, at, () => "X")).toBe("v14, current. 1000 B.");
    expect(factLine(f, one({ files: [f], lockByFile: locks(lock("a", "other")), localFiles: [local("a", "a-latest")] }), () => "Diego Salcedo")).toMatch(/^Diego Salcedo, \d+ days?\./);
    expect(factLine(f, one({ files: [f], localFiles: [local("a", "x", false)] }), () => "X")).toBe("Edited on this computer, not checked out.");
  });
});

describe("lists", () => {
  const nameOf = (id: string) => ({ other: "Hana", zed: "Zed" })[id] ?? id;
  const rowsOf = (files: VaultFile[], over: Partial<Omit<StateInput, "files">> = {}): Row[] => {
    const st = computeStates(input({ files, ...over }));
    return files.map((f) => ({ kind: "file", id: f.id, name: f.name, file: f, st: st.get(f.id)! }));
  };
  const group = (rows: Row[], locksKnown = true) =>
    groupRows({ rows, by: "state", sort: { id: "name", dir: "asc" }, sorted: false, nameOf, folderLabel: () => "F", dayLabel: (x) => x.slice(0, 10), kindOf: (n) => n.split(".").pop()!, locksKnown });

  it("danger first, longest held first, each file once", () => {
    const files = ["mine", "fork", "loose", "newer", "held1", "held2", "cur", "gone"].map((n) => file(n));
    const rows = rowsOf(files, {
      localFiles: [local("mine", "mine-latest", false), local("fork", "x", false), local("loose", "x", false), local("newer", "old"), local("held1", "held1-latest"), local("held2", "held2-latest"), local("cur", "cur-latest")],
      lockByFile: locks(lock("mine", "me"), lock("held1", "other", "2026-11-20T00:00:00Z"), lock("held2", "zed", "2026-10-01T00:00:00Z")),
      ledger: ledger("fork", "six"),
      versionNums: new Map([["fork:six", 6]]),
    });
    const g = group(rows);
    expect(g.map((x) => [x.id, x.items.map((r) => r.id)])).toEqual([
      ["yours", ["mine"]], ["differs", ["fork", "loose"]], ["newer", ["newer"]], ["with", ["held2", "held1"]], ["current", ["cur"]], ["notHere", ["gone"]],
    ]);
    expect(new Set(g.flatMap((x) => x.items.map((r) => r.id))).size).toBe(files.length);
  });
  it("no Current group while the vault has not said who holds what", () => {
    const rows = rowsOf([file("a")], { lockByFile: null, localFiles: [local("a", "a-latest")] });
    const g = group(rows, false);
    expect(g.map((x) => x.title)).toEqual(["Asking the vault"]);
  });
  it("13,000 files in one pass", () => {
    const files = Array.from({ length: 13000 }, (_, i) => file(`f${i}`, { folder_id: i % 2 ? "fo" : "re" }));
    const localFiles = files.slice(0, 9000).map((f, i) => local(f.id, i % 40 ? `${f.id}-latest` : "old", true, { relativePath: `Uprights/${i % 2 ? "" : "Rears/"}${f.name}` }));
    const i = input({ files, localFiles });
    const warm = computeStates(i);
    const t = performance.now();
    const st = computeStates(i);
    const rows = files.map((f): Row => ({ kind: "file", id: f.id, name: f.name, file: f, st: st.get(f.id)! }));
    const g = group(rows);
    const ms = performance.now() - t;
    expect(warm.size).toBe(13000);
    expect(g.reduce((n, x) => n + x.items.length, 0)).toBe(13000);
    expect(ms).toBeLessThan(250); // 50 on the machine it was measured on; slack for a loaded runner
  });
  it("filters by words of the name and the note", () => {
    const rows = rowsOf([file("caliper_bracket_front"), file("hub")]);
    expect(filterRows(rows, "caliper front").map((r) => r.id)).toEqual(["caliper_bracket_front"]);
    expect(filterRows(rows, "").length).toBe(2);
  });
  it("finds SolidWorks properties once they are read: any value, one property, and Search's prop:", () => {
    const rows = rowsOf([file("caliper_bracket_front"), file("hub")]);
    const props = new Map([["hub", [{ name: "PartNo", value: "27-SU-0310" }, { name: "Material", value: "6061-T6 Aluminium" }]]]);
    expect(filterRows(rows, "27-su-0310", props).map((r) => r.id)).toEqual(["hub"]);
    expect(filterRows(rows, "material=6061", props).map((r) => r.id)).toEqual(["hub"]);
    expect(filterRows(rows, "prop:aluminium", props).map((r) => r.id)).toEqual(["hub"]);
    expect(filterRows(rows, "partno=6061", props)).toEqual([]);
    // Not read yet: names and notes only.
    expect(filterRows(rows, "6061", null)).toEqual([]);
  });
  it("puts a stray file in the nearest folder the vault knows", () => {
    const m = placeLocals([local("a", "x", true, { relativePath: "Uprights/Rears/new/a.SLDPRT" }), local("b", "x", true, { relativePath: "b.SLDPRT" })], FOLDERS);
    expect([...m.keys()]).toEqual(["re", null]);
  });
  it("rolls what needs somebody up to the folders above", () => {
    const files = [file("a", { folder_id: "re" })];
    const st = computeStates(input({ files, localFiles: [local("a", "x", false, { relativePath: "Uprights/Rears/a.SLDPRT" })] }));
    expect(rollups(files, st, FOLDERS).get("fo")?.danger).toBe(1);
  });
});

describe("the order nobody chose", () => {
  it("is assemblies, parts, drawings, other CAD, then the rest by format", () => {
    const names = ["b.csv", "a.SLDDRW", "z.sldprt", "note.txt", "a.SLDPRT", "m.step", "top.SLDASM", "a.bin", "Part 10.SLDPRT", "Part 2.SLDPRT"];
    expect(names.map((name) => ({ name, id: name })).sort(byType).map((x) => x.name)).toEqual(
      ["top.SLDASM", "a.SLDPRT", "Part 2.SLDPRT", "Part 10.SLDPRT", "z.sldprt", "a.SLDDRW", "m.step", "a.bin", "b.csv", "note.txt"]);
  });
});
