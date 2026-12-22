import { describe, expect, it } from "vitest";
import { MARK_TITLE, type MarkName, type MenuItem } from "../../../kit";
import { KEY_GROUPS } from "../../settings/keyRows";
import { ACTIONS, GLOSSARY, MARKS, THINGS, TOPICS, explainAction, explainMenu, hasSomething, pieces, plainText, relatedOf, topicOf, topicsOf } from "../registry";

const ids = (xs: readonly { id: string }[]) => xs.map((x) => x.id);
const dupes = (xs: string[]) => xs.filter((x, i) => xs.indexOf(x) !== i);

describe("help content holds together", () => {
  it("ids are unique", () => {
    expect(dupes(ids(TOPICS))).toEqual([]);
    expect(dupes(ids(GLOSSARY))).toEqual([]);
    expect(dupes(ids(ACTIONS))).toEqual([]);
    expect(dupes(ids(THINGS))).toEqual([]);
  });

  it("every link points at a topic that exists", () => {
    const bad: string[] = [];
    const check = (from: string, to: string | undefined) => {
      if (to && !topicOf(to)) bad.push(`${from} -> ${to}`);
    };
    for (const t of TOPICS) for (const r of t.related ?? []) check(t.id, r);
    for (const g of GLOSSARY) check(g.id, g.topic);
    for (const a of ACTIONS) check(a.id, a.topic);
    for (const t of THINGS) check(t.id, t.topic);
    for (const m of MARKS) check(m.name, m.topic);
    expect(bad).toEqual([]);
  });

  it("every mark the kit draws is explained", () => {
    const have = new Set(MARKS.map((m) => m.name));
    expect((Object.keys(MARK_TITLE) as MarkName[]).filter((n) => !have.has(n))).toEqual([]);
  });

  it("every topic has words, and the text has no stray tokens", () => {
    for (const t of TOPICS) {
      expect(t.body.length, t.id).toBeGreaterThan(0);
      expect(t.summary.length, t.id).toBeGreaterThan(10);
      for (const text of [t.summary, ...t.body.flatMap((b) => ("p" in b ? [b.p] : "note" in b ? [b.note] : "steps" in b ? [...b.steps] : "list" in b ? [...b.list] : []))]) {
        expect(plainText(text), t.id).not.toMatch(/\{\w+\}|\[\[|\]\]/);
      }
    }
  });

  it("key tables name groups that exist", () => {
    const groups = new Set(KEY_GROUPS.map((g) => g.title));
    for (const t of TOPICS) for (const b of t.body) if ("keys" in b && b.keys !== "*") expect(groups.has(b.keys), t.id).toBe(true);
  });

  it("the glossary has the words people ask about", () => {
    const terms = GLOSSARY.map((g) => `${g.term} ${g.also ?? ""}`.toLowerCase());
    for (const w of ["check out", "check in", "get", "version", "reference", "where used", "left out", "locked by", "synced", "leave out", "budget line"]) {
      expect(terms.some((t) => t.includes(w)), w).toBe(true);
    }
  });

  it("every place has its own page", () => {
    for (const m of ["today", "pm", "agora", "logs", "vault", "cfd", "paddock", "setup", "sim", "amethyst", "games", "marketplace", "org"] as const) {
      expect(topicsOf(m).length, m).toBeGreaterThan(0);
      expect(topicsOf(m)[0]!.kind, m).toBe("place");
    }
  });

  it("Show me only goes somewhere: a place, a list, or a form that saves nothing until pressed", () => {
    const PLACE_KEYS = new Set(["kind", "view", "scope", "at", "place", "form", "new", "create", "item", "id"]);
    for (const t of TOPICS.filter((x) => x.show)) {
      const keys = Object.keys((t.show!.place ?? {}) as object);
      expect(keys.filter((k) => !PLACE_KEYS.has(k)), t.id).toEqual([]);
    }
  });
});

describe("words about people", () => {
  it("name no role a team makes: Help speaks of what a role allows", () => {
    const all = [
      ...TOPICS.flatMap((t) => [t.title, t.summary, ...t.body.flatMap((b) => ("p" in b ? [b.p] : "note" in b ? [b.note] : "steps" in b ? [...b.steps] : "list" in b ? [...b.list] : []))]),
      ...GLOSSARY.map((g) => g.text), ...ACTIONS.map((a) => a.text), ...THINGS.map((t) => t.text),
    ];
    expect(all.filter((x) => /\b(engineers?|execs?|viewers?|CFO|captains?|admins?)\b/.test(x) || /\bleads of\b/i.test(x))).toEqual([]);
  });
});

describe("text pieces", () => {
  it("draws keys and system words", () => {
    expect(pieces("Press [[F1]] for help")).toEqual([{ text: "Press " }, { keys: "F1" }, { text: " for help" }]);
    expect(pieces("[[search]]")).toEqual([{ keys: "Mod+K" }]);
    expect(plainText("Use {show}.")).toMatch(/^Use Show in (File Explorer|Finder)\.$/);
    expect(pieces("{nope}")).toEqual([{ text: "{nope}" }]);
  });
});

describe("explainAction", () => {
  it("finds the words of this place before the common ones", () => {
    expect(explainAction("vault", "Check out")?.id).toMatch(/^vault\./);
    expect(explainAction("pm", "Delete...")?.id).toMatch(/^pm\./);
    expect(explainAction("sim", "Delete...")?.id).toBe("sim.delete");
  });

  it("matches labels with numbers and names in them", () => {
    expect(explainAction("marketplace", "Install Boreas...")?.id).toBe("market.install");
    expect(explainAction("marketplace", "Update to 1.2.0...")?.id).toBe("market.update");
    expect(explainAction("vault", "Show in File Explorer")?.id).toBe("any.show-file");
  });

  it("a name pattern does not swallow new words", () => {
    expect(explainAction("agora", "Open in Logs")).toBeNull();
    expect(explainAction("shell", "Open a new window")).toBeNull();
    expect(explainAction("org", "Show standings")).toBeNull();
    expect(explainAction("pm", "Show in the timeline")).toBeNull();
    expect(explainAction("marketplace", "Open its page")).toBeNull();
    expect(explainAction("cfd", "Something new...")).toBeNull();
    expect(explainAction("shell", "Open Vault")?.id).toBe("shell.open-place");
    expect(explainAction("pm", "Show in Chassis")?.id).toBe("pm.show-in");
  });

  it("knows nothing about words no menu has", () => {
    expect(explainAction("vault", "Frobnicate the widget")).toBeNull();
  });

  it("a word of one place is not explained in another", () => {
    expect(explainAction("games", "Let in...")).toBeNull();
    expect(explainAction("org", "Let in...")?.id).toBe("org.letin");
  });
});

describe("explainMenu", () => {
  const items: MenuItem[] = [
    { label: "Open", run: () => {} },
    { label: "Check out", why: "Mia has it checked out.", run: () => {} },
    "-",
    { head: "Show" },
    { label: "Engine team", checked: true, run: () => {} },
    { label: "Versions", items: [{ label: "v3", run: () => {} }] },
    null,
  ];

  it("explains each item, says why one is dimmed, and keeps choices apart", () => {
    const e = explainMenu("vault", items);
    expect(e.thing?.id).toBe("vault.file");
    const check = e.rows.find((r) => r.label === "Check out")!;
    expect(check.text).toBeTruthy();
    expect(check.why).toBe("Mia has it checked out.");
    expect(e.rows.find((r) => r.label === "Versions")?.sub).toBe(true);
    expect(e.choices).toEqual(["Engine team"]);
    expect(e.topic?.id).toBeTruthy();
    expect(hasSomething(e)).toBe(true);
  });

  it("what the menu holds says what it is about; the element's name is for when it does not", () => {
    expect(explainMenu("vault", items, { helpId: "vault.deleted" }).thing?.id).toBe("vault.file");
    expect(explainMenu("vault", [{ label: "Open", run: () => {} }], { helpId: "vault.deleted" }).thing?.id).toBe("vault.deleted");
  });

  it("explains marks with Vault's words in Vault, and with their own words elsewhere", () => {
    const inVault = explainMenu("vault", items, { marks: [{ name: "late", title: MARK_TITLE.late }] });
    expect(inVault.marks[0]!.help.text).toBe(MARKS.find((m) => m.name === "late")!.text);
    const inAdmin = explainMenu("org", [], { marks: [{ name: "late", title: "Failed" }] });
    expect(inAdmin.marks[0]!.help.text).toBe("Failed");
  });

  it("choices that say the same are one row", () => {
    const e = explainMenu("agora", [{ label: "Ordered", run: () => {} }, { label: "Shipped", checked: true, run: () => {} }, { label: "Delivered...", run: () => {} }]);
    expect(e.rows).toHaveLength(1);
    expect(e.rows[0]).toMatchObject({ label: "Ordered, Shipped, Delivered...", checked: true });
  });

  it("says what Throw away my changes really does", () => {
    expect(explainAction("vault", "Throw away my changes...")?.text).toMatch(/check out/);
  });

  it("a menu of only names has nothing to explain", () => {
    expect(hasSomething(explainMenu("pm", [{ label: "Avery", run: () => {} }, { label: "Blake", run: () => {} }]))).toBe(false);
  });
});

describe("related", () => {
  it("goes both ways", () => {
    const t = TOPICS.find((x) => x.related?.length)!;
    const other = topicOf(t.related![0]!)!;
    expect(relatedOf(other).map((x) => x.id)).toContain(t.id);
  });
});
