import { describe, expect, it } from "vitest";
import { HUGE, planCheckIn, planCheckOut, planGet, quickCheckOut } from "../plan";
import { readPlace, ROOT } from "../place";
import { nameLines } from "../../kit";
import { insideVault } from "../services/verbs";
import type { FileState } from "../state";
import type { VaultFile } from "../../../modules/vault/data/types";

const f = (id: string): VaultFile => ({ id, vault_id: "v", folder_id: null, name: `${id}.SLDPRT`, latest_version_id: "x", created_at: "x", latest: { id: "x", file_id: id, version_num: 6, sha256: "s", size_bytes: 10, author_id: null, comment: null, parent_version_id: null, revision: null, created_at: "2026-01-01" } });
const s = (o: Partial<FileState>): FileState => ({ here: "current", who: "nobody", lock: null, draft: false, saved: "saved", local: null, localNum: null, baseNum: null, ...o });
const lock = (u: string) => ({ id: "l", file_id: "f", user_id: u, acquired_at: "2026-01-01", released_at: null, force_released_by: null });
const rows = (m: Record<string, Partial<FileState>>) => Object.entries(m).map(([id, o]) => ({ file: f(id), st: s(o) }));
const ids = (l: { file: VaultFile }[]) => l.map((x) => x.file.id);
const nameOf = () => "Diego Salcedo";

describe("check in plan", () => {
  const p = planCheckIn(rows({
    edited: { who: "me", here: "edited" }, draft: { who: "me", draft: true }, same: { who: "me" },
    unsaved: { who: "me", here: "edited", saved: "unsaved" }, unknown: { who: "me", here: "edited", saved: "unknown" }, loose: { here: "edited" },
    fork: { here: "twoVersions", who: "me" }, behind: { here: "behind" }, theirs: { who: "other", lock: lock("d") }, gone: { who: "me", here: "notHere" }, plain: {}, sameUnknown: { who: "me", saved: "unknown" }, asking: { who: "asking", here: "edited" },
  }), nameOf);
  it("sends only what is yours, edited and known to be saved", () => expect(ids(p.will)).toEqual(["edited", "draft"]));
  it("gives back only what is equal and known to be saved", () => expect(ids(p.back)).toEqual(["same"]));
  it("asks one by one about the rest", () => expect(p.needs.map((n) => [n.file.id, n.tick])).toEqual([["unsaved", "saved"], ["unknown", "saved"], ["loose", "lock"], ["sameUnknown", "back"]]));
  it("leaves everything else, each with its reason", () => {
    expect(Object.fromEntries(p.stays.map((x) => [x.file.id, x.why]))).toEqual({
      fork: "two versions", behind: "newer in the vault", theirs: "Diego has it", gone: "no copy on this computer", plain: "nothing to check in", asking: "the vault has not said who has it",
    });
  });
});

describe("check out and get plans", () => {
  it("never plans over an edit, or a file somebody has, or while nobody has answered", () => {
    const p = planCheckOut(rows({ ok: {}, behind: { here: "behind" }, away: { here: "notHere" }, loose: { here: "edited" }, mine: { who: "me" }, theirs: { who: "other", lock: lock("d") }, asking: { who: "asking" }, reading: { here: "reading" } }), nameOf);
    expect(ids(p.will)).toEqual(["ok", "behind", "away"]);
    expect(ids(p.others)).toEqual(["theirs"]);
    expect(ids(p.stays)).toEqual(["loose", "mine", "asking", "reading"]);
  });
  it("checks out at once only when every file simply goes and there are not many", () => {
    const ok = rows({ a: {}, b: { here: "behind" }, c: { here: "notHere" } });
    expect(quickCheckOut(ok, 3, nameOf)).toEqual(["a", "b", "c"]);
    expect(quickCheckOut(ok, 4, nameOf)).toBeNull();
    expect(quickCheckOut(rows({ a: {}, b: { here: "edited" } }), 2, nameOf)).toBeNull();
    expect(quickCheckOut(rows({ a: {}, b: { who: "other", lock: lock("d") } }), 2, nameOf)).toBeNull();
    expect(quickCheckOut(rows({ a: {}, b: { here: "behind", saved: "unknown" } }), 2, nameOf)).toBeNull();
    expect(quickCheckOut(rows({ a: {}, b: {} }), 2, nameOf, new Set(["b"]))).toBeNull();
    const many = rows(Object.fromEntries(Array.from({ length: HUGE + 1 }, (_, i) => [`f${i}`, {}])));
    expect(quickCheckOut(many, many.length, nameOf)).toBeNull();
    expect(quickCheckOut(many.slice(0, HUGE), HUGE, nameOf)).toHaveLength(HUGE);
  });
  it("gets what is older or not here, and keeps edits", () => {
    const p = planGet(rows({ behind: { here: "behind", localNum: 4 }, away: { here: "notHere" }, loose: { here: "edited" } }));
    expect(ids(p.will)).toEqual(["behind", "away"]);
    expect(p.will[0]!.why).toBe("v4 to v6, 10 B");
    expect(p.stays[0]!.why).toBe("edited here, kept");
  });
});

describe("places", () => {
  it("reads only what it knows", () => {
    for (const bad of [null, 3, {}, { kind: "nope" }, { kind: "file" }, { kind: "folder" }]) expect(readPlace(bad)).toBe(ROOT);
    expect(readPlace({ kind: "file", fileId: "x" })).toEqual({ kind: "file", fileId: "x" });
  });
});

describe("two lines under a picture", () => {
  it("drops the extension of a part and keeps every other", () => {
    expect(nameLines("caliper_bracket_front.SLDPRT", 15).lines).toEqual(["caliper_", "bracket_front"]);
    // The picture says it is an assembly: the extension goes before a letter of the name does.
    expect(nameLines("27-SU-A031 Front Left Corner.SLDASM", 16)).toEqual({ lines: ["27-SU-A031 Front", "Left Corner"], bare: true, cut: false });
    expect(nameLines("toe_link_clevis_outer.SLDDRW", 12)).toMatchObject({ cut: false, bare: true });
    expect(nameLines("hub.SLDPRT", 15)).toEqual({ lines: ["hub"], bare: false, cut: false });
    // A third line before anything is cut, and never through a word when one is.
    expect(nameLines("99-07-XX-ARB-Bearing Cup 1.SLDPRT", 11)).toMatchObject({ cut: false });
    const long = nameLines("SDM99 QV Motor Simulator Mount Extrude Left Hand Side Rear.STEP", 15);
    expect(long.lines).toHaveLength(3);
    expect(long.cut).toBe(true);
    expect(long.lines[2]).toMatch(/Rear\.STEP$/);
    expect(nameLines("x".repeat(60) + ".STEP", 15).lines[2]!.endsWith(".STEP")).toBe(true);
    for (const n of ["preload calc table for the front hubs rev 3.xlsx", "wall_thickness_2.5_to_3.0_aft.SLDPRT", "Alexandria Vandermeer Constantinopoulos upright.SLDASM"])
      for (let room = 9; room < 30; room++) for (const l of nameLines(n, room).lines) expect(l.length).toBeLessThanOrEqual(Math.max(room, 14));
  });
});

describe("a copy must not land in the vault folder", () => {
  it("either slash, any case", () => {
    expect(insideVault("C:\\Users\\m\\Helios\\SDM27\\x.SLDPRT", "c:/users/m/helios/sdm27")).toBe(true);
    expect(insideVault("/h/SDM27b/x", "/h/SDM27")).toBe(false);
    expect(insideVault("/x", null)).toBe(false);
  });
});
