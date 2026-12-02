import { describe, expect, it } from "vitest";
import { distance, searchHelp, words } from "../search";

const top = (q: string, n = 3) => searchHelp(q).slice(0, n).map((h) => `${h.kind}:${h.id}`);

describe("help search", () => {
  it("answers questions in plain words", () => {
    expect(top("How do I check out a part")).toContain("topic:vault-checkout");
    expect(top("Why is this file grey")).toContain("topic:vault-grey");
    expect(top("How do I request a purchase")).toContain("topic:agora-request");
    expect(top("What does Left out mean")).toEqual(expect.arrayContaining([expect.stringMatching(/left-out|leftout/)]));
    expect(top("who can do what")).toContain("topic:roles");
  });

  it("forgives a typo and a half typed word", () => {
    expect(top("chekc out")).toContain("topic:vault-checkout");
    expect(top("reimburs")).toEqual(expect.arrayContaining([expect.stringMatching(/paid-back|reimb/)]));
    expect(top("budgte")).toEqual(expect.arrayContaining([expect.stringMatching(/budget/)]));
  });

  it("finds keys and marks", () => {
    expect(searchHelp("what's this").some((h) => h.kind === "key")).toBe(true);
    expect(searchHelp("newer version mark").some((h) => h.kind === "mark")).toBe(true);
  });

  it("puts pages before menu items that score alike", () => {
    const hits = searchHelp("check in");
    expect(hits[0]!.kind === "topic" || hits[0]!.kind === "word").toBe(true);
  });

  it("finds nothing for nonsense, and nothing for nothing", () => {
    expect(searchHelp("zzqx wvvk")).toEqual([]);
    expect(searchHelp("   ")).toEqual([]);
  });

  it("is quick enough to run on every key", () => {
    searchHelp("warm");
    const t = performance.now();
    for (const q of ["c", "ch", "che", "chec", "check", "check o", "check ou", "check out"]) searchHelp(q);
    expect(performance.now() - t).toBeLessThan(400);
  });
});

describe("search parts", () => {
  it("splits words", () => {
    expect(words("What's  Check-out?")).toEqual(["what", "s", "check", "out"]);
  });
  it("counts edits and stops early", () => {
    expect(distance("check", "chekc")).toBe(1);
    expect(distance("check", "chock")).toBe(1);
    expect(distance("vault", "vlt", 1)).toBe(2);
    expect(distance("abc", "abcdefgh", 2)).toBe(3);
  });
});

describe("what's new", () => {
  it("reads released versions from the changelog, newest first, without Unreleased", async () => {
    const { parseChangelog } = await import("../whatsNew");
    const md = [
      "# Changelog", "<!-- a note -->", "## [Unreleased]", "### Added", "- Not out yet",
      "## [2.0.0] - 2026-12-01", "### Added", "- **Help** opens on", "  where you are.", "- `F1` works", "",
      "## [1.0.0] - 2026-11-01", "### Fixed", "- A [link](http://x) fix",
    ].join("\n");
    expect(parseChangelog(md)).toEqual([
      { version: "2.0.0", date: "2026-12-01", groups: [{ title: "Added", items: ["Help opens on where you are.", "F1 works"] }] },
      { version: "1.0.0", date: "2026-11-01", groups: [{ title: "Fixed", items: ["A link fix"] }] },
    ]);
    expect(parseChangelog(md, 1)).toHaveLength(1);
  });
});

describe("what ships of the changelog", () => {
  it("only the last released versions, parsed at build time", async () => {
    const list = (await import("virtual:whats-new")).default;
    expect(list.length).toBeGreaterThan(0);
    expect(list.length).toBeLessThanOrEqual(4);
    expect(list.some((r) => /unreleased/i.test(r.version))).toBe(false);
    expect(JSON.stringify(list)).not.toMatch(/<!--|single source/);
  });
});
