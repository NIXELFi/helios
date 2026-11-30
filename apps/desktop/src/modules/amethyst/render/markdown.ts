import MarkdownIt from "markdown-it";
import { fileName, slugify } from "../data/parse";

// Resolvers are threaded per-render via markdown-it's `env` so the singleton
// instance stays stateless. resolveWiki -> {id, exists} for a wikilink target;
// resolveEmbed -> an <img>-ready URL (blob:) for an attachment filename.
export interface RenderEnv {
  resolveWiki?: (target: string) => { id: string | null; exists: boolean };
  resolveEmbed?: (name: string) => string | null;
  headingSlugs?: Map<string, number>;
  /** Lowercased search terms to wrap in <mark> (jump-to-match from search). */
  highlight?: string[];
  /** Where a link with no note says so. The classic reader uses the native title. */
  missingAttr?: string;
}

const md = new MarkdownIt({
  html: false, // vault files are user-trusted, but escape raw HTML anyway
  linkify: true,
  breaks: false,
  typographer: true,
});
md.enable("table");

// Heading anchors (so the outline can scroll to a section).
md.renderer.rules.heading_open = (tokens, idx, options, env: RenderEnv, self) => {
  const token = tokens[idx];
  if (!token) return self.renderToken(tokens, idx, options);
  const inline = tokens[idx + 1];
  const text = inline && inline.type === "inline" ? inline.content.replace(/[*_`~]/g, "") : "";
  const slugs = env.headingSlugs ?? (env.headingSlugs = new Map());
  let slug = slugify(text);
  const n = slugs.get(slug) ?? 0;
  slugs.set(slug, n + 1);
  if (n > 0) slug = `${slug}-${n}`;
  token.attrSet("id", slug);
  token.attrJoin("class", "kb-h");
  return self.renderToken(tokens, idx, options);
};

// Wikilinks: preprocessed into [label](kbwiki:target). Render as an internal
// link carrying data-wiki (the NoteView delegates clicks) + resolved styling.
const defaultLinkOpen =
  md.renderer.rules.link_open ??
  ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));
md.renderer.rules.link_open = (tokens, idx, options, env: RenderEnv, self) => {
  const token = tokens[idx];
  if (!token) return defaultLinkOpen(tokens, idx, options, env, self);
  const href = token.attrGet("href") ?? "";
  if (href.startsWith("kbwiki:")) {
    const target = decodeURIComponent(href.slice("kbwiki:".length));
    const hash = (token.meta as { hash?: string } | null)?.hash ?? "";
    const res = target ? (env.resolveWiki?.(target) ?? { id: null, exists: false }) : { id: null, exists: true };
    token.attrSet("href", "#");
    token.attrSet("data-wiki", target);
    if (hash) token.attrSet("data-wiki-hash", hash);
    if (res.id) token.attrSet("data-wiki-id", res.id);
    if (!res.exists) token.attrSet(env.missingAttr ?? "title", `No note named ${target}`);
    token.attrJoin("class", res.exists ? "kb-link" : "kb-link kb-link-missing");
    return self.renderToken(tokens, idx, options);
  }
  if (/^https?:/i.test(href)) {
    token.attrSet("target", "_blank");
    token.attrSet("rel", "noreferrer");
    token.attrJoin("class", "kb-extlink");
  }
  return defaultLinkOpen(tokens, idx, options, env, self);
};

// Embeds: preprocessed into ![](kbembed:filename). Resolve to a blob URL.
md.renderer.rules.image = (tokens, idx, options, env: RenderEnv, self) => {
  const token = tokens[idx];
  if (!token) return self.renderToken(tokens, idx, options);
  const src = token.attrGet("src") ?? "";
  if (src.startsWith("kbembed:")) {
    const name = decodeURIComponent(src.slice("kbembed:".length));
    const url = env.resolveEmbed?.(name);
    if (url) {
      return `<img class="kb-embed" src="${md.utils.escapeHtml(url)}" alt="${md.utils.escapeHtml(name)}" loading="lazy" />`;
    }
    return `<span class="kb-embed-missing">▢ ${md.utils.escapeHtml(name)}</span>`;
  }
  // A plain Markdown figure beside the note: the same folder of figures answers.
  if (src && !/^[a-z]+:/i.test(src)) {
    const url = env.resolveEmbed?.(fileName(src));
    const alt = md.utils.escapeHtml(token.content || fileName(src));
    return url ? `<img class="kb-embed" src="${md.utils.escapeHtml(url)}" alt="${alt}" loading="lazy" />` : `<span class="kb-embed-missing">▢ ${alt}</span>`;
  }
  return self.renderToken(tokens, idx, options);
};

// Search highlighting at the text-token level, so the <mark>s are part of the
// rendered HTML and survive React re-renders (e.g. as embeds finish loading).
const defaultText =
  md.renderer.rules.text ?? ((tokens, idx) => md.utils.escapeHtml(tokens[idx]?.content ?? ""));
md.renderer.rules.text = (tokens, idx, options, env: RenderEnv, self) => {
  const token = tokens[idx];
  const terms = env.highlight;
  if (!token || !terms || terms.length === 0) return defaultText(tokens, idx, options, env, self);
  const content = token.content;
  // Phrase-first alternation with whitespace-tolerant terms, so a contiguous
  // phrase ("rear wing structure") is matched as one unit and tagged kb-phrase.
  const alt = terms.map((t) => escapeReg(t).replace(/ /g, "\\s+")).join("|");
  const re = new RegExp(`(${alt})`, "ig");
  let out = "";
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content))) {
    if (m[0].length === 0) {
      re.lastIndex++;
      continue;
    }
    if (m.index > last) out += md.utils.escapeHtml(content.slice(last, m.index));
    const cls = /\s/.test(m[0]) ? "kb-search-hit kb-phrase" : "kb-search-hit";
    out += `<mark class="${cls}">${md.utils.escapeHtml(m[0])}</mark>`;
    last = m.index + m[0].length;
  }
  if (last < content.length) out += md.utils.escapeHtml(content.slice(last));
  return out;
};

function escapeReg(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Obsidian embeds and wikilinks, as inline rules: `[[x]]` inside code stays text.
const EMBED_AT = /^!\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]+)?\]\]/;
const WIKI_AT = /^\[\[([^\]|#]*)(?:#([^\]|]+))?(?:\|([^\]]+))?\]\]/;
md.inline.ruler.before("link", "kb_wiki", (state, silent) => {
  const at = state.src.slice(state.pos);
  const e = EMBED_AT.exec(at);
  if (e?.[1]) {
    if (!silent) {
      const t = state.push("image", "img", 0);
      t.attrs = [["src", `kbembed:${encodeURIComponent(e[1].trim())}`], ["alt", ""]];
      t.content = "";
      t.children = [];
    }
    state.pos += e[0].length;
    return true;
  }
  const w = WIKI_AT.exec(at);
  const target = (w?.[1] ?? "").trim();
  const hash = (w?.[2] ?? "").trim();
  if (!w || (!target && !hash)) return false;
  if (!silent) {
    const open = state.push("link_open", "a", 1);
    open.attrs = [["href", `kbwiki:${encodeURIComponent(target)}`]];
    open.meta = { hash };
    state.push("text", "", 0).content = (w[3] ?? (target ? (target.split("/").pop() ?? target) : hash)).trim();
    state.push("link_close", "a", -1);
  }
  state.pos += w[0].length;
  return true;
});

// Obsidian callouts: `> [!type] Title` becomes a titled blockquote.
const CALLOUT = /^\[!(\w+)\]([+-]?)[ \t]*([^\n]*)(?:\n|$)/;
md.core.ruler.after("block", "kb_callout", (state) => {
  const t = state.tokens;
  for (let i = 0; i < t.length - 2; i++) {
    if (t[i]!.type !== "blockquote_open" || t[i + 1]!.type !== "paragraph_open" || t[i + 2]!.type !== "inline") continue;
    const inline = t[i + 2]!;
    const m = CALLOUT.exec(inline.content);
    if (!m?.[1]) continue;
    const type = m[1].toLowerCase();
    t[i]!.attrJoin("class", `kb-callout kb-callout-is-${type}`);
    const title = new state.Token("kb_callout_title", "", 0);
    title.block = true;
    title.meta = { type };
    title.content = (m[3] ?? "").trim() || type[0]!.toUpperCase() + type.slice(1);
    inline.content = inline.content.slice(m[0].length);
    // The first line was the whole paragraph: only the title is left of it.
    if (inline.content.trim() === "" && t[i + 3]?.type === "paragraph_close") t.splice(i + 1, 3, title);
    else t.splice(i + 1, 0, title);
  }
});
// `- [ ] todo` and `- [x] done`: a box instead of brackets. Reading only, it ticks nothing.
md.core.ruler.after("block", "kb_task", (state) => {
  const t = state.tokens;
  for (let i = 0; i < t.length - 2; i++) {
    if (t[i]!.type !== "list_item_open" || t[i + 1]!.type !== "paragraph_open" || t[i + 2]!.type !== "inline") continue;
    const m = /^\[([ xX])\]\s+/.exec(t[i + 2]!.content);
    if (!m) continue;
    t[i + 2]!.content = t[i + 2]!.content.slice(m[0].length);
    t[i]!.attrJoin("class", m[1] === " " ? "kb-task" : "kb-task kb-done");
  }
});

md.renderer.rules.kb_callout_title = (tokens, idx) => {
  const token = tokens[idx]!;
  const type = String((token.meta as { type: string }).type);
  return `<span class="kb-callout-title kb-callout-${md.utils.escapeHtml(type)}">${md.utils.escapeHtml(token.content)}</span>\n`;
};

const WIKI = /!?\[\[[^\]]*\]\]/g;
const DELIMITER = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
/** Where a table ends without a blank line: another block begins. */
const BLOCK = /^\s{0,3}(?:#{1,6}\s|>|[-*+]\s|\d+[.)]\s)|^(?: {4}|\t)|^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;

/** A line without its quote marks, and how many there were. */
function unquote(line: string, most = Infinity): { depth: number; text: string } {
  let depth = 0;
  let text = line;
  while (depth < most) {
    const m = /^ {0,3}> ?/.exec(text);
    if (!m) break;
    text = text.slice(m[0].length);
    depth++;
  }
  return { depth, text };
}
/** How many cells a row has. The bars of links and escaped ones do not count. */
function cells(row: string): number {
  return row.replace(WIKI, "x").replace(/\\\|/g, "x").trim().replace(/^\||\|$/g, "").split("|").length;
}

/** In a table row an alias bar would end the cell. Obsidian escapes it; be as kind to those who did not. */
function preprocess(src: string): string {
  const lines = src.split(/\r?\n/);
  let fence: { mark: string; depth: number } | null = null;
  let table: number | null = null; // quote depth of the table this line is in
  return lines
    .map((line, i) => {
      if (fence !== null) {
        const q = unquote(line, fence.depth);
        // A fence in a quote ends with the quote.
        if (q.depth === fence.depth) {
          const f = /^\s{0,3}(`{3,}|~{3,})/.exec(q.text)?.[1];
          if (f && f[0] === fence.mark[0] && f.length >= fence.mark.length) fence = null;
          return line;
        }
        fence = null;
      }
      const { depth, text } = unquote(line);
      const mark = /^\s{0,3}(`{3,}|~{3,})/.exec(text)?.[1];
      if (mark) {
        fence = { mark, depth };
        table = null;
        return line;
      }
      if (table !== null && (depth !== table || text.trim() === "" || BLOCK.test(text))) table = null;
      const under = lines[i + 1];
      if (table === null && under !== undefined && text.includes("|")) {
        const below = unquote(under);
        if (below.depth === depth && below.text.includes("|") && DELIMITER.test(below.text) && cells(below.text) === cells(text)) table = depth;
      }
      if (table === null && !/^\s*\|/.test(text)) return line;
      return line.replace(WIKI, (w) => w.replace(/(?<!\\)\|/g, "\\|"));
    })
    .join("\n");
}

export function renderMarkdown(body: string, env: RenderEnv): string {
  const e: RenderEnv = { ...env, headingSlugs: new Map() };
  return md.render(preprocess(body), e);
}
