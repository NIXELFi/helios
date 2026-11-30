import { describe, expect, it } from "vitest";
import { renderMarkdown } from "../render/markdown";
import { embedNames, extractWikiTargets } from "../data/parse";

const env = { resolveWiki: (t: string) => ({ id: t === "A/Note" ? "A/Note" : null, exists: t === "A/Note" }), resolveEmbed: (n: string) => (n === "fig.png" ? "blob:x" : null) };
const r = (s: string) => renderMarkdown(s, env);

describe("notes markdown", () => {
  it("links, aliases, headings and missing notes", () => {
    expect(r("[[A/Note]]")).toContain('data-wiki-id="A/Note"');
    expect(r("[[A/Note|the note]]")).toContain(">the note</a>");
    expect(r("[[A/Note#Wall thickness|w]]")).toContain('data-wiki-hash="Wall thickness"');
    expect(r("[[#Loads]]")).toContain('data-wiki-hash="Loads"');
    expect(r("[[Gone]]")).toContain("No note named Gone");
    expect(r("[[]]")).toContain("[[]]");
  });
  it("leaves code alone", () => {
    expect(r("write `[[x]]` here")).toContain("<code>[[x]]</code>");
    expect(r("```\n[[x]] ![[fig.png]]\n```")).not.toContain("data-wiki");
    expect(extractWikiTargets("a [[b]] `[[c]]`\n\n```\n[[d]]\n```\n[[e]]")).toEqual(["b", "e"]);
  });
  it("embeds figures and says which is missing", () => {
    expect(r("![[fig.png|300]]")).toContain('src="blob:x"');
    expect(r("![[nope.png]]")).toContain("nope.png");
  });
  it("finds a plain Markdown figure by its file name and boxes tasks", () => {
    expect(r("![a plot](../img/fig.png)")).toContain('src="blob:x"');
    expect(r("![a plot](../img/none.png)")).toContain("a plot");
    expect(r("![x](https://a.b/c.png)")).toContain('src="https://a.b/c.png"');
    expect(embedNames("![[a/b.png|3]] ![x](img/my%20plot.png) ![y](https://a/b.png)")).toEqual(["a/b.png", "my plot.png"]);
    expect(r("- [ ] one\n- [x] two")).toContain('<li class="kb-task kb-done">');
  });
  it("draws callouts with their title and no raw html", () => {
    const h = r("> [!warning] Careful <b>\n> It bends.");
    expect(h).toContain('<span class="kb-callout-title kb-callout-warning">Careful &lt;b&gt;</span>');
    expect(h).toContain("<p>It bends.</p>");
    expect(h).not.toContain("&lt;span");
    expect(r("> [!note]")).toContain(">Note</span>");
    expect(r("> plain")).not.toContain("kb-callout");
  });
  it("keeps an alias inside a table cell, escaped or not", () => {
    const h = r("| a | b |\n|---|---|\n| [[A/Note|n]] | [[A/Note\\|m]] |");
    expect(h).toContain(">n</a>");
    expect(h).toContain(">m</a>");
    expect((h.match(/<td/g) ?? []).length).toBe(2);
  });
  it("marks searched words in link labels", () => {
    expect(renderMarkdown("see [[A/Note]]", { ...env, highlight: ["note"] })).toContain("<mark");
  });
  it("keeps an alias in a quoted table and in one without outer bars", () => {
    const q = r("> | a | b |\n> |---|---|\n> | [[A/Note|n]] | x |");
    expect(q).toContain(">n</a>");
    expect((q.match(/<td/g) ?? []).length).toBe(2);
    const o = r("a | b\n--- | ---\n[[A/Note|n]] | x\n\nafter [[A/Note|m]]");
    expect((o.match(/<td/g) ?? []).length).toBe(2);
    expect(o).toContain(">n</a>");
    expect(o).toContain(">m</a>");
    expect(o.match(/data-wiki-id="A\/Note"/g)).toHaveLength(2);
    // Not a table, and code in a quote.
    expect(r("[[A/Note|n]]\n---")).toContain('data-wiki-id="A/Note"');
    expect(r("> ```\n> | [[x|y]] |\n> ```")).toContain("| [[x|y]] |");
  });
  it("inline code ends with its paragraph", () => {
    expect(extractWikiTargets("a ` stray\n\n[[b]] and ` again")).toEqual(["b"]);
  });
});
