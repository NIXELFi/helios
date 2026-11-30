import { beforeEach, describe, expect, it } from "vitest";
import { propChanges } from "../Viewer";
import { restoreOf } from "../DeletedPane";
import { undoneMove, riskOf } from "../Lines";
import { bulkNoteKey, doneWord } from "../PlanInspector";
import { nextNum, planCheckOut } from "../plan";
import { adopt, moves, refill } from "../useHeldGroups";
import { asked, askedStore, settleAsked } from "../services/verbs";
import { rootCase } from "../services/vaultRoot";
import { vaultStore } from "../services/store";
import { nameTail } from "../../kit";
import { factLine, withText } from "../words";
import type { FileState } from "../state";
import type { Folder, Lock, VaultFile } from "../../../modules/vault/data/types";
import type { DeletedAct } from "../../../modules/vault/lib/deletedGroups";
import type { Row, RowGroup } from "../rows";

const file = (id: string, over: Partial<VaultFile> = {}): VaultFile => ({ id, vault_id: "v", folder_id: null, name: `${id}.SLDPRT`, latest_version_id: "x", created_at: "t", published_at: "t", latest: { id: "x", file_id: id, version_num: 6, sha256: "six", size_bytes: 10, author_id: "d", comment: null, parent_version_id: null, revision: null, created_at: "2026-01-01" }, ...over });
const st = (over: Partial<FileState> = {}): FileState => ({ here: "current", who: "nobody", lock: null, draft: false, saved: "saved", local: null, localNum: 6, baseNum: null, ...over });
const lock = (file: string, user: string, id = "l"): Lock => ({ id, file_id: file, user_id: user, acquired_at: "t", released_at: null, force_released_by: null });

describe("compare", () => {
  it("a side whose properties nobody read has not lost them", () => {
    const six = [{ name: "Material", value: "Ti-6Al-4V" }, { name: "Mass", value: "0.675 kg" }];
    expect(propChanges(six, null)).toBeNull();
    expect(propChanges(null, six)).toBeNull();
    expect(propChanges(six, [])).toBeNull();
    expect(propChanges(six, [{ name: "Material", value: "7075-T6" }, { name: "Mass", value: "0.675 kg" }, { name: "Finish", value: "anodized" }])).toEqual([
      { name: "Material", text: "Ti-6Al-4V to 7075-T6" }, { name: "Finish", text: "anodized, added" },
    ]);
  });
});

describe("a lock that was asked for", () => {
  beforeEach(() => {
    askedStore.set(new Map());
    vaultStore.set(null);
  });
  const now = (locks: Lock[], locksAsOf: number) => settleAsked({ me: "me", locksAsOf, lockByFile: new Map(locks.map((l) => [l.file_id, l])) });
  it("stays as long as no list that was read afterwards answered, however long that is", () => {
    asked.begin("f");
    now([], 99);
    expect(askedStore.get().has("f")).toBe(true); // nothing answered yet
    asked.answered("f");
    const mark = askedStore.get().get("f")!.mark!;
    now([], mark); // read before the answer
    expect(askedStore.get().has("f")).toBe(true);
    now([], mark + 1);
    expect(askedStore.get().has("f")).toBe(false);
  });
  it("leaves when the list shows it, and not for an older lock of mine", () => {
    vaultStore.set({ lockByFile: new Map([["f", lock("f", "me", "old")]]) } as never);
    asked.begin("f");
    asked.answered("f");
    const mark = askedStore.get().get("f")!.mark!;
    now([lock("f", "me", "old")], mark);
    expect(askedStore.get().has("f")).toBe(true);
    now([lock("f", "me", "new")], mark);
    expect(askedStore.get().has("f")).toBe(false);
  });
  it("is not offered again meanwhile", () => {
    const p = planCheckOut([{ file: file("f"), st: st() }], () => "", new Set(["f"]));
    expect(p.will).toEqual([]);
    expect(p.stays[0]!.why).toContain("still asking");
  });
});

describe("the folder of a vault", () => {
  const e = (deletedAt?: string) => ({ "a.sldprt": { deletedAt } });
  it("is made when nothing was ever put there, and never when a drive is gone", () => {
    expect(rootCase({ missing: false, chosen: false, seen: true, ledger: e() })).toBe("fine");
    expect(rootCase({ missing: true, chosen: false, seen: false, ledger: null })).toBe("wait");
    expect(rootCase({ missing: true, chosen: false, seen: false, ledger: {} })).toBe("make");
    expect(rootCase({ missing: true, chosen: false, seen: false, ledger: e("2026-01-01") })).toBe("make");
    expect(rootCase({ missing: true, chosen: false, seen: false, ledger: e() })).toBe("gone");
    expect(rootCase({ missing: true, chosen: false, seen: true, ledger: {} })).toBe("gone");
    expect(rootCase({ missing: true, chosen: true, seen: true, ledger: e() })).toBe("make");
  });
});

describe("drafts", () => {
  it("the same bytes keep their number, an edit makes the next one", () => {
    const d = file("d", { published_at: null, latest: { ...file("d").latest!, version_num: 1 } });
    expect(nextNum(d, st({ draft: true }))).toBe(1);
    expect(nextNum(d, st({ draft: true, here: "edited" }))).toBe(2);
    expect(nextNum(file("f"), st())).toBe(7);
  });
  it("one that was published is not called given back", () => {
    const same = new Set(["d", "h"]);
    expect(doneWord("d", "checked in as v1", same, new Set(["d"]))).toBe("checked in as v1");
    expect(doneWord("h", "given back", same, new Set(["d"]))).toBe("given back");
    expect(doneWord("h", "checked in as v7", same, new Set(["d"]))).toBe("given back");
    expect(doneWord("x", "given back", same, new Set())).toBe("checked in");
  });
  it("prints no version and no gold", () => {
    const d = st({ draft: true, who: "me", lock: lock("d", "me") });
    expect(factLine(file("d", { published_at: null }), d, () => "")).toBe("Private to you until you check it in.");
    expect(withText(d, () => "")).toBe("");
  });
});

describe("the undo of a move", () => {
  const names = new Map([["a", "a.SLDPRT"], ["b", "b.SLDPRT"]]);
  it("never claims what did not happen", () => {
    expect(undoneMove(new Map([["a", "a.SLDPRT"]]), ["a"], [])).toEqual({ text: "a.SLDPRT is back where it was." });
    expect(undoneMove(new Map([["a", "a.SLDPRT"]]), [], [{ id: "a", why: "it was moved since" }])).toEqual({ text: "a.SLDPRT was not moved back: it was moved since.", tone: "error" });
    expect(undoneMove(names, ["a"], [{ id: "b", why: "The server had a problem." }])).toEqual({ text: "Moved 1 of 2 back. b.SLDPRT stayed: The server had a problem.", tone: "error" });
  });
});

describe("what a delete takes with it", () => {
  it("my own check outs, edits, drafts and what may be unsaved, beside other people's", () => {
    const states = new Map<string, FileState>([
      ["e", st({ who: "me", here: "edited", lock: lock("e", "me") })], ["o", st({ who: "me", saved: "unknown", lock: lock("o", "me") })],
      ["d", st({ draft: true, who: "me", local: {} as never, lock: lock("d", "me") })], ["f", st({ here: "twoVersions" })], ["x", st({ who: "other", lock: lock("x", "lena") })],
    ]);
    const r = riskOf({ states, nameOf: () => "Lena Fischer" } as never, ["e", "o", "d", "f", "x"].map((i) => file(i)));
    expect(r.mine.map((f) => f.id)).toEqual(["e", "o", "d"]);
    expect(r.edited.map((f) => f.id)).toEqual(["e", "f"]);
    expect(r.open.map((f) => f.id)).toEqual(["o"]);
    expect(r.drafts.map((f) => f.id)).toEqual(["d"]);
    expect(r.held).toEqual([{ file: expect.objectContaining({ id: "x" }), who: "Lena Fischer" }]);
  });
});

describe("the hold", () => {
  const row = (id: string) => ({ kind: "file", id, name: id }) as unknown as Row;
  const shape = (gs: Record<string, string[]>) => ({ key: "k", groups: Object.entries(gs).map(([id, ids]) => ({ id, title: id, ids })) });
  const live = (gs: Record<string, string[]>) => Object.entries(gs).map(([id, ids]) => ({ id, title: id, items: ids.map(row) })) as RowGroup[];
  it("is for other people's work: what you did yourself is drawn where it belongs", () => {
    const held = shape({ folders: ["r"], differs: ["a", "b", "c"], current: ["x"] });
    const now = { folders: ["j", "r"], differs: ["c"], with: ["x"], current: ["a", "b"] };
    const out = adopt(held, shape(now), new Set(["a", "b", "j"]));
    expect(out.groups.map((g) => [g.id, g.ids])).toEqual([["folders", ["j", "r"]], ["differs", ["c"]], ["current", ["a", "b", "x"]]]);
    expect(moves(out, shape(now))).toBe(1); // only x, which somebody else took
    expect(refill(out, live(now)).map((g) => g.items.map((i) => i.id))).toEqual([["j", "r"], ["c"], ["a", "b", "x"]]);
    expect(adopt(held, shape(now), new Set())).toBe(held);
  });
});

describe("deleted, several rows", () => {
  it("stands for everything in them, once", () => {
    const f = (id: string) => ({ id, name: id, folder_id: null }) as unknown as VaultFile;
    const acts = [
      { id: "1", by: "me", at: "t", files: [f("a")], folders: [], batch: null },
      { id: "2", by: "lena", at: "t", files: [f("b"), f("c")], folders: [], batch: null },
    ] as unknown as DeletedAct[];
    const r = restoreOf(new Set(["1", "2", "2/b"]), acts);
    expect(r.files.map((x) => x.id)).toEqual(["a", "b", "c"]);
    expect(r.n).toBe(3);
    expect(r.by).toEqual(["me", "lena"]);
    expect(restoreOf(new Set(["2/c"]), acts).files.map((x) => x.id)).toEqual(["c"]);
  });
  it("folders too", () => {
    const acts = [{ id: "1", by: null, at: "t", files: [], folders: [{ id: "p", parent_id: null, name: "p" } as Folder], batch: "b" }] as unknown as DeletedAct[];
    expect(restoreOf(new Set(["1"]), acts).folders.map((x) => x.id)).toEqual(["p"]);
  });
});

describe("names and notes", () => {
  it("a long name is cut in front of a whole word", () => {
    expect(nameTail("27-SU-A031 Front Left Corner")).toBe("Corner");
    expect(nameTail("26-07-MS-ARB-Bearing Cup 1")).toBe("Cup 1");
    expect(nameTail("SDM27_2026-11-21_AX_R4")).toBe("AX_R4");
    expect(nameTail("27-SU-0311 Upright RF")).toBe("Upright RF");
    expect(nameTail("EVMotorControllerMount")).toBe("Mount");
    expect(nameTail("hub_front")).toBe("");
    expect(nameTail("abcdefghijklmnopqrstuvw")).toBe("tuvw");
  });
  it("a note of several files belongs to those files", () => {
    expect(bulkNoteKey(["a", "b"])).toBe(bulkNoteKey(["b", "a"]));
    expect(bulkNoteKey(["a", "b"])).not.toBe(bulkNoteKey(["a", "c"]));
    expect(bulkNoteKey(Array.from({ length: 13_000 }, (_, i) => `id-${i}`)).length).toBeLessThan(40);
  });
});
