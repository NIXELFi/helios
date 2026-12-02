/**
 * Every menu item of the new look says what it does under "What's this?".
 * Reads the source: every object with a `label` and a `run` or `items` that is
 * an item of a list (a menu) is found, its words are worked out, and each must
 * find its explanation in the place it is drawn. A label made only of a value
 * (a name, a number, a subteam) is a choice and needs none.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { WORDS } from "../../../kit";
import type { HelpModule } from "../model";
import { explainAction } from "../registry";

const ROOT = join(__dirname, "..", "..", "..");
const DIR_MODULE: Record<string, HelpModule | "*"> = {
  today: "today", projects: "pm", agora: "agora", logs: "logs", vault: "vault", cfd: "cfd", sim: "sim", notes: "amethyst", games: "games",
  market: "marketplace", admin: "org", search: "search", shell: "shell", system: "shell",
  // The kit's own menus are drawn in every place: their words must mean the same everywhere.
  kit: "*",
};
const EVERY: HelpModule[] = ["today", "pm", "agora", "logs", "vault", "cfd", "sim", "amethyst", "games", "marketplace", "org", "search", "shell"];
const SKIP_DIRS = new Set(["__tests__", "gallery"]);

function files(dir: string): string[] {
  const out: string[] = [];
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) {
      if (!SKIP_DIRS.has(n)) out.push(...files(p));
    } else if (/\.tsx?$/.test(n) && !/\.d\.ts$/.test(n)) out.push(p);
  }
  return out;
}

type Samples = { words: string[]; open: boolean };
/** A value inside a label: a count, a name, the file manager. Any one of these that explains it will do. */
const HOLE = "\u0000";
const FILLS = ["7", "x", "File Explorer", "Finder"];
const explained = (m: HelpModule, label: string): boolean =>
  label.includes(HOLE) ? FILLS.some((f) => !!explainAction(m, label.split(HOLE).join(f))) : !!explainAction(m, label);
const strip = (e: ts.Expression): ts.Expression => {
  let x = e;
  while (ts.isParenthesizedExpression(x) || ts.isAsExpression(x) || ts.isNonNullExpression(x) || ts.isSatisfiesExpression(x)) x = x.expression;
  return x;
};
/** The words an expression can be. `open`: some of what it can be is a value and cannot be known. */
function samples(e: ts.Expression, sf: ts.SourceFile): Samples {
  const x = strip(e);
  if (ts.isStringLiteral(x) || ts.isNoSubstitutionTemplateLiteral(x)) return { words: [x.text], open: false };
  if (ts.isConditionalExpression(x)) {
    const a = samples(x.whenTrue, sf);
    const b = samples(x.whenFalse, sf);
    return { words: [...a.words, ...b.words], open: a.open || b.open };
  }
  if (ts.isPropertyAccessExpression(x) && x.expression.getText(sf) === "WORDS") {
    const v = (WORDS as Record<string, unknown>)[x.name.text];
    return typeof v === "string" ? { words: [v], open: false } : { words: [], open: true };
  }
  if (ts.isTemplateExpression(x)) {
    // A label that starts with a value is the value: a name, a date, a count.
    if (x.head.text === "") return { words: [], open: true };
    let outs = [x.head.text];
    for (const span of x.templateSpans) {
      const inner = samples(span.expression, sf);
      const fills = inner.words.length && !inner.open ? inner.words : [HOLE];
      outs = outs.flatMap((o) => fills.map((f) => o + f + span.literal.text));
    }
    return { words: outs, open: false };
  }
  return { words: [], open: true };
}

/** Climbs past what does not change where a value goes. */
function holder(n: ts.Node): ts.Node {
  let p = n.parent;
  while (p && (ts.isParenthesizedExpression(p) || ts.isConditionalExpression(p) || ts.isAsExpression(p) || ts.isSpreadElement(p) || (ts.isBinaryExpression(p) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(p.operatorToken.kind)))) p = p.parent;
  return p;
}

/** Items whose words are only a value. */
const VALUES = { n: 0 };

interface Found { where: string; module: HelpModule | "*"; label: string }

function menuLabels(): Found[] {
  const out: Found[] = [];
  for (const file of files(ROOT)) {
    const rel = relative(ROOT, file).replace(/\\/g, "/");
    const module = DIR_MODULE[rel.split("/")[0]!];
    if (!module) continue;
    const src = readFileSync(file, "utf8");
    const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (node: ts.Node) => {
      if (ts.isObjectLiteralExpression(node)) {
        const prop = (name: string) => node.properties.find((p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && p.name.getText(sf) === name);
        const label = prop("label");
        const acts = node.properties.some((p) => p.name && ["run", "items"].includes(p.name.getText(sf)));
        const h = holder(node);
        // An item of a menu: in a list, or what a function hands back for one.
        const inMenu = ts.isArrayLiteralExpression(h) || ts.isReturnStatement(h) || ts.isArrowFunction(h);
        if (label && acts && inMenu) {
          const s = samples(label.initializer, sf);
          if (s.open && !s.words.length) VALUES.n++;
          for (const w of s.words) out.push({ where: `${rel}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1}`, module, label: w });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return out;
}

/** The buttons of the four places people use most: their tool buttons and their worded buttons. */
const BAR_DIRS = ["today", "projects", "agora", "vault"];
function barLabels(): Found[] {
  const out: Found[] = [];
  for (const dir of BAR_DIRS) {
    const module = DIR_MODULE[dir] as HelpModule;
    for (const file of files(join(ROOT, dir)).filter((f) => f.endsWith(".tsx"))) {
      const rel = relative(ROOT, file).replace(/\\/g, "/");
      const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      const add = (node: ts.Node, words: string[]) => {
        for (const w of words) out.push({ where: `${rel}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1}`, module, label: w });
      };
      const visit = (node: ts.Node) => {
        const open = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null;
        const tag = open?.tagName.getText(sf);
        if (open && tag === "ToolButton") {
          const a = open.attributes.properties.find((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText(sf) === "label");
          const init = a?.initializer;
          if (init && ts.isStringLiteral(init)) add(node, [init.text]);
          else if (init && ts.isJsxExpression(init) && init.expression) add(node, samples(init.expression, sf).words);
        }
        if (ts.isJsxElement(node) && tag === "Button") {
          // Worded buttons: only when the words are all written out.
          const kids = node.children.filter((c) => !(ts.isJsxText(c) && !c.text.trim()));
          if (kids.length === 1 && ts.isJsxText(kids[0]!)) add(node, [kids[0]!.text.replace(/\s+/g, " ").trim()]);
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }
  }
  return out;
}

describe("What's this? covers every menu item", () => {
  const found = menuLabels();

  it("finds the menus", () => {
    // A guard that finds nothing guards nothing.
    expect(found.length).toBeGreaterThan(400);
    if (process.env.HELP_COVERAGE) console.log(`menu items: ${found.length} with words, ${VALUES.n} values only, ${new Set(found.map((f) => `${f.module}|${f.label}`)).size} distinct`);
    expect(new Set(found.map((f) => f.where.split("/")[0])).size).toBeGreaterThanOrEqual(10);
  });

  it("every item has an explanation where it is drawn", () => {
    const missing = found.filter((f) => (f.module === "*" ? EVERY.some((m) => !explained(m, f.label)) : !explained(f.module, f.label)));
    expect(missing.map((m) => `${m.where}  ${m.module}  "${m.label.split(HOLE).join("...")}"`)).toEqual([]);
  });

  it("every tool button and worded button of Today, Projects, Agora and Vault has an explanation", () => {
    const bars = barLabels();
    expect(bars.length).toBeGreaterThan(50);
    const missing = bars.filter((f) => !explained(f.module as HelpModule, f.label));
    expect(missing.map((m) => `${m.where}  ${m.module}  "${m.label.split(HOLE).join("...")}"`)).toEqual([]);
  });
});
