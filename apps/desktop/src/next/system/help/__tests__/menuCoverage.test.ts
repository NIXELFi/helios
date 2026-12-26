/**
 * Every menu item of the new look says what it does under "What's this?".
 * Reads the source: every object with a `label` and a `run` or `items` that is
 * an item of a list (a menu) is found, its words are worked out, and each must
 * find its explanation in the place it is drawn. Words are followed through
 * consts, imports, maps over lists and calls of local helpers. A label whose
 * words cannot be known (a name, a date) must be listed in VALUE_LABELS, and
 * every folder of the new look that has menus must be a place this test knows.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import type { HelpModule } from "../model";
import { explainAction } from "../registry";

const ROOT = join(__dirname, "..", "..", "..");
const DIR_MODULE: Record<string, HelpModule | "*"> = {
  today: "today", projects: "pm", agora: "agora", logs: "logs", vault: "vault", cfd: "cfd", paddock: "paddock", setup: "setup", sim: "sim", notes: "amethyst", games: "games",
  market: "marketplace", admin: "org", search: "search", shell: "shell", system: "shell",
  // The kit's own menus are drawn in every place: their words must mean the same everywhere.
  kit: "*",
};
const EVERY: HelpModule[] = ["today", "pm", "agora", "logs", "vault", "cfd", "paddock", "setup", "sim", "amethyst", "games", "marketplace", "org", "search", "shell"];
// The gallery is a page for developers; styles hold no code.
const SKIP_DIRS = new Set(["__tests__", "gallery", "styles"]);

/**
 * Labels made of a value the source cannot know: names of people, subteams,
 * runs, files, channels, dates. They are choices, shown as such. Keyed by file and expression.
 */
const VALUE_LABELS = new Set<string>([
  // admin: subteam and car names
  "admin/Subteams.tsx|proj.name",
  // agora: cars, subteams, accounts, saved views, column names from data
  "agora/PartsPage.tsx|l",
  "agora/books/LedgerPage.tsx|l",
  "agora/books/LedgerPage.tsx|s.name",
  "agora/books/LoosePage.tsx|accountName(x)",
  "agora/budgets/BudgetsPage.tsx|p.car_code",
  "agora/sheet/SheetPage.tsx|HEADS[c.key] ?? c.label",
  "agora/sheet/SheetPage.tsx|p.car_code",
  "agora/sheet/SheetPage.tsx|s.name",
  "agora/sheet/SheetPage.tsx|t.name",
  "agora/sheet/SheetPage.tsx|v.shared || v.id.startsWith(\"builtin:\") ? v.name : `${v.name}, only you`",
  // cfd: designs, runs, studies, traces, export and template names
  "cfd/Compare.tsx|`${designName(path)}, ${list[0]!.what}`",
  "cfd/Compare.tsx|designName(path)",
  "cfd/Compare.tsx|s.study.name ? s.name : s.what.charAt(0).toUpperCase() + s.what.slice(1)",
  "cfd/Compare.tsx|short(p)",
  "cfd/Curves.tsx|`${R.name(r)}, ${dateText(r.startedAt, { time: true })}`",
  "cfd/Curves.tsx|`${s.name ?? `Run ${n.get(s.id)}`}, ${dateText(s.startedAt, { time: true })}`",
  "cfd/Curves.tsx|d.name",
  "cfd/Curves.tsx|m.label",
  "cfd/Inputs.tsx|d.name",
  "cfd/Lap.tsx|R.name(r)",
  "cfd/Lap.tsx|t.label",
  "cfd/Library.tsx|`${t.name}...`",
  "cfd/View.tsx|d.name",
  "cfd/exports.ts|`${LABEL[a.id] ?? a.label}...`",
  // kit: options a field is given
  "kit/Field.tsx|o.label",
  // logs: runs, laps, channels, math names
  "logs/MathPanel.tsx|`${f}( )`",
  "logs/MathPanel.tsx|k",
  "logs/MathPanel.tsx|o",
  "logs/StageMap.tsx|channelName(m)",
  "logs/Transport.tsx|`${o.subject.session.label}, ${lapName(o.subject.session.laps?.laps ?? [], o.ref.lapIndex)}`",
  "logs/View.tsx|pairName(o.subject.session, o.ref.lapIndex, logs.get().sessions)",
  "logs/View.tsx|x.label",
  "logs/model.ts|x.label",
  // notes: folder names
  "notes/View.tsx|d.split(\"/\").pop()!",
  // paddock: car names
  "paddock/Day.tsx|hub.car || \"Season\"",
  "paddock/menus.ts|c",
  // projects: people, subteams, milestones, colour words
  "projects/View.tsx|x.name",
  "projects/parts/FilterBar.tsx|label",
  "projects/views/Activity.tsx|u.name",
  "projects/views/Calendar.tsx|fillWord(p)",
  "projects/views/Calendar.tsx|m.name",
  "projects/views/Calendar.tsx|outlineWord(p)",
  "projects/views/Gantt.tsx|fillWord(p)",
  "projects/views/Gantt.tsx|m.name",
  "projects/views/Gantt.tsx|outlineWord(p)",
  "projects/views/Graph.tsx|fillWord(p)",
  "projects/views/Graph.tsx|outlineWord(p)",
  // setup: car, car model and course names
  "setup/Course.tsx|m.name || \"No name\"",
  "setup/View.tsx|m.name || \"No name\"",
  "setup/menus.ts|v.name || \"No name\"",
  // system: the team's cars
  "system/car/CarSwitch.tsx|c.name",
  // sim: drivers, devices, models, courses, lap times
  "sim/Board.tsx|deviceName(d)",
  "sim/Board.tsx|modelName(m)",
  "sim/Run.tsx|`${isMe(g.driverId) ? \"Your\" : whose(g, isMe)} ${time(best(g))}, ${dateText(g.startedAt, { column: true })}`",
  "sim/Run.tsx|courseLabel(run.track)",
  "sim/actions.tsx|`${isMe(g.driverId) ? \"Your\" : whose(g, isMe)} ${time(best(g))}`",
  "sim/actions.tsx|`${isMe(r.driverId) ? \"Your\" : whose(r, isMe)} ${time(best(r))}`",
  "sim/parts/Courses.tsx|t.name",
  // vault: vault and folder names, people
  "vault/View.tsx|f.name",
  "vault/View.tsx|v.vault?.name ?? \"Vault\"",
  "vault/View.tsx|x.name",
]);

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

/** A value inside a label: a count, a name, the file manager. Any one of these that explains it will do. */
const HOLE = "\u0000";
const FILLS = ["7", "x", "File Explorer", "Finder"];
const explained = (m: HelpModule, label: string): boolean =>
  label.includes(HOLE) ? FILLS.some((f) => !!explainAction(m, label.split(HOLE).join(f))) : !!explainAction(m, label);
const strip = (e: ts.Expression): ts.Expression => {
  let x = e;
  while (ts.isParenthesizedExpression(x) || ts.isAsExpression(x) || ts.isNonNullExpression(x) || ts.isSatisfiesExpression(x) || ts.isTypeAssertionExpression(x)) x = x.expression;
  return x;
};

/* ---------- a small resolver: follows consts, imports, maps over lists and calls of local helpers ---------- */

type V = { e: ts.Expression; sf: ts.SourceFile } | { s: string };
const parsed = new Map<string, ts.SourceFile | null>();
function parse(file: string): ts.SourceFile | null {
  if (!parsed.has(file)) {
    let sf: ts.SourceFile | null = null;
    try {
      sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    } catch {
      sf = null;
    }
    parsed.set(file, sf);
  }
  return parsed.get(file)!;
}
function moduleFile(from: ts.SourceFile, spec: string): ts.SourceFile | null {
  // The one alias the new look reads words from: the classic Projects module.
  const base = spec.startsWith("@pm/") ? join(ROOT, "..", "modules", "pm", spec.slice(4)) : spec.startsWith(".") ? join(dirname(from.fileName), spec) : null;
  if (!base) return null;
  for (const c of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")]) {
    if (existsSync(c) && statSync(c).isFile()) return parse(c);
  }
  return null;
}
/** The value an exported name has in a file, following re-exports. */
function exported(sf: ts.SourceFile, name: string, depth: number): V[] | null {
  if (depth > 12) return null;
  for (const st of sf.statements) {
    if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name) && d.name.text === name && d.initializer) return values(d.initializer, sf, depth + 1);
    }
    if (ts.isExportDeclaration(st) && st.exportClause && ts.isNamedExports(st.exportClause)) {
      for (const el of st.exportClause.elements) {
        if (el.name.text !== name) continue;
        const local = (el.propertyName ?? el.name).text;
        if (st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier)) {
          const to = moduleFile(sf, st.moduleSpecifier.text);
          return to ? exported(to, local, depth + 1) : null;
        }
        return exported(sf, local, depth + 1);
      }
    }
  }
  for (const st of sf.statements) {
    if (ts.isExportDeclaration(st) && !st.exportClause && st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier)) {
      const to = moduleFile(sf, st.moduleSpecifier.text);
      const got = to ? exported(to, name, depth + 1) : null;
      if (got) return got;
    }
  }
  return null;
}
const isScope = (n: ts.Node) => ts.isSourceFile(n) || ts.isBlock(n) || ts.isFunctionLike(n) || ts.isModuleBlock(n);
/** The nearest declaration of a name that is seen from `at`. */
function declOf(name: string, at: ts.Node, sf: ts.SourceFile): ts.Node | null {
  let best: ts.Node | null = null;
  let bestDepth = -1;
  const visit = (n: ts.Node) => {
    if ((ts.isVariableDeclaration(n) || ts.isParameter(n) || ts.isBindingElement(n)) && ts.isIdentifier(n.name) && n.name.text === name) {
      let scope: ts.Node = n.parent;
      while (scope && !isScope(scope)) scope = scope.parent;
      if (ts.isParameter(n) || ts.isBindingElement(n)) {
        let f: ts.Node = n;
        while (f && !ts.isFunctionLike(f)) f = f.parent;
        if (f) scope = f;
      }
      if (scope && scope.pos <= at.pos && at.end <= scope.end) {
        let d = 0;
        for (let p: ts.Node | undefined = scope; p; p = p.parent) d++;
        if (d > bestDepth) {
          best = n;
          bestDepth = d;
        }
      }
    }
    if ((ts.isFunctionDeclaration(n)) && n.name?.text === name) best ??= n;
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return best;
}
function importOf(name: string, sf: ts.SourceFile, depth: number): V[] | null | undefined {
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !st.importClause?.namedBindings || !ts.isNamedImports(st.importClause.namedBindings)) continue;
    for (const el of st.importClause.namedBindings.elements) {
      if (el.name.text !== name) continue;
      const to = ts.isStringLiteral(st.moduleSpecifier) ? moduleFile(sf, st.moduleSpecifier.text) : null;
      return to ? exported(to, (el.propertyName ?? el.name).text, depth + 1) : null;
    }
  }
  return undefined;
}
/** What a parameter is given: the items of the list it is mapped over, or what each call of its function passes. */
function paramValues(p: ts.ParameterDeclaration, sf: ts.SourceFile, depth: number): V[] | null {
  const f = p.parent;
  if (!ts.isFunctionLike(f)) return null;
  const i = f.parameters.indexOf(p);
  const call = f.parent;
  if (call && ts.isCallExpression(call) && call.arguments.includes(f as unknown as ts.Expression) && ts.isPropertyAccessExpression(call.expression)) {
    if (i === 0 && ["map", "flatMap", "forEach", "filter", "find", "some", "every"].includes(call.expression.name.text)) return elementsOf(call.expression.expression, sf, depth + 1);
    return null;
  }
  let fname: string | null = null;
  if (ts.isFunctionDeclaration(f) && f.name) fname = f.name.text;
  else if (f.parent && ts.isVariableDeclaration(f.parent) && ts.isIdentifier(f.parent.name)) fname = f.parent.name.text;
  if (!fname) return null;
  const out: V[] = [];
  let calls = 0;
  let bad = false;
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === fname) {
      calls++;
      const a = n.arguments[i];
      const v = a ? values(a, sf, depth + 1) : null;
      if (v) out.push(...v);
      else bad = true;
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return calls && !bad ? out : null;
}
function patternSource(pat: ts.BindingPattern, sf: ts.SourceFile, depth: number): V[] | null {
  const owner = pat.parent;
  if (ts.isParameter(owner)) return paramValues(owner, sf, depth);
  if (ts.isVariableDeclaration(owner) && owner.initializer) return values(owner.initializer, sf, depth);
  if (ts.isBindingElement(owner)) return bindingValues(owner, sf, depth);
  return null;
}
function bindingValues(b: ts.BindingElement, sf: ts.SourceFile, depth: number): V[] | null {
  const pat = b.parent;
  const src = patternSource(pat, sf, depth + 1);
  if (!src) return null;
  const out: V[] = [];
  for (const v of src) {
    if ("s" in v) return null;
    const x = strip(v.e);
    if (ts.isArrayBindingPattern(pat) && ts.isArrayLiteralExpression(x)) {
      const el = x.elements[pat.elements.indexOf(b)];
      if (!el) return null;
      out.push({ e: el, sf: v.sf });
    } else if (ts.isObjectBindingPattern(pat) && ts.isObjectLiteralExpression(x)) {
      const key = (b.propertyName ?? b.name).getText(pat.getSourceFile());
      const got = propOf(x, key, v.sf, depth + 1);
      if (!got) return null;
      out.push(...got);
    } else return null;
  }
  return out;
}
function propOf(o: ts.ObjectLiteralExpression, key: string, sf: ts.SourceFile, depth: number): V[] | null {
  for (const p of o.properties) {
    if (ts.isPropertyAssignment(p) && p.name.getText(sf).replace(/^["']|["']$/g, "") === key) return values(p.initializer, sf, depth + 1);
    if (ts.isShorthandPropertyAssignment(p) && p.name.text === key) return values(p.name, sf, depth + 1);
  }
  return null;
}
/** The items of a list: a literal, a const, a filtered or sorted one, or the keys of an object. */
function elementsOf(e: ts.Expression, sf: ts.SourceFile, depth: number): V[] | null {
  if (depth > 24) return null;
  const x = strip(e);
  if (ts.isCallExpression(x) && ts.isPropertyAccessExpression(x.expression)) {
    const m = x.expression.name.text;
    if (["filter", "slice", "sort", "reverse", "toSorted", "toReversed"].includes(m)) return elementsOf(x.expression.expression, sf, depth + 1);
    if (m === "keys" && x.expression.expression.getText(sf) === "Object" && x.arguments[0]) {
      const objs = values(x.arguments[0], sf, depth + 1);
      if (!objs) return null;
      const out: V[] = [];
      for (const o of objs) {
        if ("s" in o || !ts.isObjectLiteralExpression(strip(o.e))) return null;
        for (const p of (strip(o.e) as ts.ObjectLiteralExpression).properties) if (p.name) out.push({ s: p.name.getText(o.sf).replace(/^["']|["']$/g, "") });
      }
      return out;
    }
  }
  const vs = values(x, sf, depth + 1);
  if (!vs) return null;
  const out: V[] = [];
  for (const v of vs) {
    if ("s" in v) return null;
    const a = strip(v.e);
    if (!ts.isArrayLiteralExpression(a)) return null;
    for (const el of a.elements) {
      if (ts.isSpreadElement(el)) {
        const more = elementsOf(el.expression, v.sf, depth + 1);
        if (!more) return null;
        out.push(...more);
      } else out.push({ e: el, sf: v.sf });
    }
  }
  return out;
}
function keyTexts(k: ts.Expression, sf: ts.SourceFile, depth: number): string[] | null {
  const vs = values(k, sf, depth);
  if (!vs) return null;
  const out: string[] = [];
  for (const v of vs) {
    if ("s" in v) out.push(v.s);
    else {
      const x = strip(v.e);
      if (ts.isStringLiteral(x) || ts.isNoSubstitutionTemplateLiteral(x)) out.push(x.text);
      else return null;
    }
  }
  return out;
}
/** What an expression can stand for, followed as far as the source allows. Null: it cannot be known here. */
function values(e: ts.Expression, sf: ts.SourceFile, depth = 0): V[] | null {
  if (depth > 24) return null;
  const x = strip(e);
  if (ts.isIdentifier(x)) {
    const d = declOf(x.text, x, sf);
    if (d && ts.isVariableDeclaration(d)) return d.initializer ? values(d.initializer, sf, depth + 1) : null;
    if (d && ts.isParameter(d)) return paramValues(d, sf, depth + 1);
    if (d && ts.isBindingElement(d)) return bindingValues(d, sf, depth + 1);
    if (d) return null;
    const imp = importOf(x.text, sf, depth);
    return imp === undefined ? null : imp;
  }
  if (ts.isConditionalExpression(x)) {
    const a = values(x.whenTrue, sf, depth + 1);
    const b = values(x.whenFalse, sf, depth + 1);
    return a && b ? [...a, ...b] : null;
  }
  if (ts.isPropertyAccessExpression(x)) {
    const objs = values(x.expression, sf, depth + 1);
    if (!objs) return null;
    const out: V[] = [];
    for (const o of objs) {
      if ("s" in o || !ts.isObjectLiteralExpression(strip(o.e))) return null;
      const got = propOf(strip(o.e) as ts.ObjectLiteralExpression, x.name.text, o.sf, depth + 1);
      if (!got) return null;
      out.push(...got);
    }
    return out;
  }
  if (ts.isElementAccessExpression(x)) {
    const k = strip(x.argumentExpression);
    const objs = values(x.expression, sf, depth + 1);
    if (!objs) return null;
    const out: V[] = [];
    for (const o of objs) {
      if ("s" in o) return null;
      const t = strip(o.e);
      // The keys it is read with, when those are known: a const list mapped over.
      const keys = ts.isStringLiteral(k) ? [k.text] : keyTexts(k, sf, depth + 1);
      if (ts.isObjectLiteralExpression(t)) {
        if (keys) {
          for (const key of keys) {
            const got = propOf(t, key, o.sf, depth + 1);
            if (!got) return null;
            out.push(...got);
          }
        } else for (const p of t.properties) {
          if (ts.isPropertyAssignment(p)) out.push({ e: p.initializer, sf: o.sf });
          else return null;
        }
      } else if (ts.isArrayLiteralExpression(t)) {
        for (const el of t.elements) if (!ts.isSpreadElement(el)) out.push({ e: el, sf: o.sf });
      } else return null;
    }
    return out;
  }
  return [{ e: x, sf }];
}

type Samples = { words: string[]; open: boolean };
/** The words an expression can be. `open`: some of what it can be is a value and cannot be known. */
function samples(e: ts.Expression, sf: ts.SourceFile, depth = 0): Samples {
  if (depth > 30) return { words: [], open: true };
  const x = strip(e);
  if (ts.isStringLiteral(x) || ts.isNoSubstitutionTemplateLiteral(x) || ts.isNumericLiteral(x)) return { words: [x.text], open: false };
  if (ts.isConditionalExpression(x)) return join2(samples(x.whenTrue, sf, depth + 1), samples(x.whenFalse, sf, depth + 1));
  if (ts.isBinaryExpression(x) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(x.operatorToken.kind)) return join2(samples(x.left, sf, depth + 1), samples(x.right, sf, depth + 1));
  if (ts.isBinaryExpression(x) && x.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const a = filled(samples(x.left, sf, depth + 1));
    const b = filled(samples(x.right, sf, depth + 1));
    return { words: a.flatMap((l) => b.map((r) => l + r)), open: false };
  }
  if (ts.isTemplateExpression(x)) {
    let outs = [x.head.text];
    for (const span of x.templateSpans) {
      const fills = filled(samples(span.expression, sf, depth + 1));
      outs = outs.flatMap((o) => fills.map((f) => o + f + span.literal.text));
    }
    return { words: outs, open: false };
  }
  if (ts.isCallExpression(x) && ts.isPropertyAccessExpression(x.expression) && ["toLowerCase", "toUpperCase", "trim"].includes(x.expression.name.text)) {
    const inner = samples(x.expression.expression, sf, depth + 1);
    const m = x.expression.name.text;
    return { words: inner.words.map((w) => (m === "toLowerCase" ? w.toLowerCase() : m === "toUpperCase" ? w.toUpperCase() : w.trim())), open: inner.open };
  }
  if (ts.isIdentifier(x) || ts.isPropertyAccessExpression(x) || ts.isElementAccessExpression(x)) {
    const vs = values(x, sf);
    if (!vs) return { words: [], open: true };
    const out: Samples = { words: [], open: false };
    for (const v of vs) {
      const s = "s" in v ? { words: [v.s], open: false } : strip(v.e) === x ? { words: [], open: true } : samples(v.e, v.sf, depth + 1);
      out.words.push(...s.words);
      out.open ||= s.open;
    }
    return out;
  }
  return { words: [], open: true };
}
const join2 = (a: Samples, b: Samples): Samples => ({ words: [...a.words, ...b.words], open: a.open || b.open });
/** Inside a label, what cannot be known is a hole. */
const filled = (s: Samples): string[] => (s.open ? [...s.words, HOLE] : s.words.length ? s.words : [HOLE]);

/** Climbs past what does not change where a value goes. */
function holder(n: ts.Node): ts.Node {
  let p = n.parent;
  while (p && (ts.isParenthesizedExpression(p) || ts.isConditionalExpression(p) || ts.isAsExpression(p) || ts.isSpreadElement(p) || (ts.isBinaryExpression(p) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(p.operatorToken.kind)))) p = p.parent;
  return p;
}

interface Found { where: string; module: HelpModule | "*"; label: string }
/** A label some of whose words cannot be known from the source: `file|label expression`. */
interface Open { where: string; key: string }

function menuLabels(): { found: Found[]; open: Open[]; unmapped: string[] } {
  const found: Found[] = [];
  const open: Open[] = [];
  const unmapped: string[] = [];
  for (const file of files(ROOT)) {
    const rel = relative(ROOT, file).replace(/\\/g, "/");
    const top = rel.includes("/") ? rel.split("/")[0]! : "";
    const module = DIR_MODULE[top];
    const sf = parse(file)!;
    const visit = (node: ts.Node) => {
      if (ts.isObjectLiteralExpression(node)) {
        const labelProp = node.properties.find((p) => (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && p.name.getText(sf) === "label");
        const acts = node.properties.some((p) => p.name && ["run", "items"].includes(p.name.getText(sf)));
        const h = holder(node);
        // An item of a menu: in a list, or what a function hands back for one.
        const inMenu = ts.isArrayLiteralExpression(h) || ts.isReturnStatement(h) || ts.isArrowFunction(h);
        if (labelProp && acts && inMenu) {
          const where = `${rel}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1}`;
          if (!module) unmapped.push(where);
          else {
            const expr = ts.isPropertyAssignment(labelProp) ? labelProp.initializer : (labelProp as ts.ShorthandPropertyAssignment).name;
            const s = samples(expr, sf);
            // Words with no letters of their own (a name, then a comma, then a date) are values too.
            const known = s.words.filter((w) => /[A-Za-z]/.test(w.split(HOLE).join("")));
            if (s.open || known.length < s.words.length) open.push({ where, key: `${rel}|${expr.getText(sf)}` });
            for (const w of known) found.push({ where, module, label: w });
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return { found, open, unmapped };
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
          else if (init && ts.isJsxExpression(init) && init.expression) add(node, samples(init.expression, sf).words.filter((w) => w !== HOLE));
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
  const { found, open, unmapped } = menuLabels();

  it("finds the menus, and every folder with menus is a place it knows", () => {
    // A guard that finds nothing guards nothing.
    expect(found.length).toBeGreaterThan(500);
    if (process.env.HELP_COVERAGE) console.log(`menu items: ${found.length} words, ${new Set(found.map((f) => `${f.module}|${f.label}`)).size} distinct, ${open.length} value labels`);
    expect(new Set(found.map((f) => f.where.split("/")[0])).size).toBeGreaterThanOrEqual(12);
    expect(unmapped).toEqual([]);
  });

  it("every item has an explanation where it is drawn", () => {
    const missing = found.filter((f) => (f.module === "*" ? EVERY.some((m) => !explained(m, f.label)) : !explained(f.module, f.label)));
    if (process.env.HELP_COVERAGE) for (const m of missing) console.log(`MISS ${m.module}|${m.label.split(HOLE).join("...")}|${m.where}`);
    expect(missing.map((m) => `${m.where}  ${m.module}  "${m.label.split(HOLE).join("...")}"`)).toEqual([]);
  });

  it("a label that is a value (a name, a date) is one this list allows", () => {
    const bad = open.filter((o) => !VALUE_LABELS.has(o.key));
    if (process.env.HELP_COVERAGE) for (const o of bad) console.log(`OPEN ${JSON.stringify(o.key)},`);
    expect(bad.map((o) => `${o.where}  ${o.key}`)).toEqual([]);
  });

  it("the allowed list has nothing stale", () => {
    const seen = new Set(open.map((o) => o.key));
    expect([...VALUE_LABELS].filter((k) => !seen.has(k))).toEqual([]);
  });

  it("every tool button and worded button of Today, Projects, Agora and Vault has an explanation", () => {
    const bars = barLabels();
    expect(bars.length).toBeGreaterThan(50);
    const missing = bars.filter((f) => !explained(f.module as HelpModule, f.label));
    expect(missing.map((m) => `${m.where}  ${m.module}  "${m.label.split(HOLE).join("...")}"`)).toEqual([]);
  });
});
