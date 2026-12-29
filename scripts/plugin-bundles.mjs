#!/usr/bin/env node
/**
 * Is the committed bundle of an add-on that ships with Helios built from the source
 * that is committed with it?
 *
 * Nothing rebuilds apps/desktop/public/plugins/<id>/dist: not CI, not a release. So
 * an add-on's build writes down what it was built from (packages/<package>/bundle.json)
 * and scripts/__tests__/plugin-bundles.test.mjs, which CI runs, compares.
 *
 *   node scripts/plugin-bundles.mjs --write lap-sim   the last step of its `build`
 *   node scripts/plugin-bundles.mjs                   check them all
 *
 * What counts as source: the add-on's own files and those of the workspace packages
 * it uses (not their tests), tsconfig.base.json, and the exact versions of the npm
 * packages behind them. The rest of the lockfile does not count, nor do line endings.
 *
 * Not here: coast. Its source is in another repository.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const ROOT = fileURLToPath(new URL("..", import.meta.url));

/** The add-ons that are built here: folder under public/plugins -> its package. */
export const PLUGINS = { "lap-sim": "lap-sim-plugin", "tire-lab": "tire-plugin" };

const NOT_SOURCE = /(^|\/)(tests|__tests__|cli)\/|\.test\.|\.md$|(^|\/)(vitest\.config\.\w+|package\.json|bundle\.json)$/;
/** What of a package.json changes how it is bundled. Its npm packages come from the lockfile. */
const MANIFEST_FIELDS = ["type", "main", "module", "browser", "exports", "sideEffects", "browserslist"];
/** npm packages that check the code or test it and put nothing in the bundle. */
const NOT_BUNDLED = /^(@types\/.*|typescript|vitest)$/;

/** A file's text without any CR: a Windows checkout has CRLF, and a bundle built from one keeps some. */
export const plain = (bytes) => (bytes.includes(0) ? bytes.toString("base64") : bytes.toString("utf8").replaceAll("\r", ""));
export const readRepo = (file) => plain(readFileSync(path.join(ROOT, file)));
const sha = (text) => createHash("sha256").update(text).digest("hex");

/** The lockfile's three sections: name -> its indented lines. pnpm writes it one way, so no YAML parser is needed. */
function lockSections(text) {
  const out = {};
  let section = null, entry = null;
  for (const line of text.split("\n")) {
    let m;
    if ((m = /^(\w+):/.exec(line))) out[m[1]] = section = {};
    else if (section && (m = /^ {2}'?([^' ].*?)'?:(?: \{\})?$/.exec(line))) section[m[1]] = entry = [];
    else if (section && entry && line.startsWith("    ")) entry.push(line);
  }
  for (const s of ["importers", "packages", "snapshots"]) if (!out[s]) throw new Error(`pnpm-lock.yaml has no "${s}". Has its format changed?`);
  return out;
}

/** [name, version, is it a devDependency] of each thing a lockfile entry depends on. */
function dependenciesOf(lines) {
  const out = [];
  let group = "", name = "";
  for (const line of lines) {
    let m;
    if ((m = /^ {4}(\w+):$/.exec(line))) group = m[1];
    else if (!/^(dev|optional)?dependencies$/i.test(group)) continue;
    else if ((m = /^ {6}'?([^' ]+?)'?: (.+)$/.exec(line))) out.push([m[1], m[2].replace(/^'|'$/g, ""), false]);
    else if ((m = /^ {6}'?([^' ]+?)'?:$/.exec(line))) name = m[1];
    else if ((m = /^ {8}version: (.+)$/.exec(line))) out.push([name, m[1].replace(/^'|'$/g, ""), group === "devDependencies"]);
  }
  return out;
}

/** Everything a bundle is made from: { what: hash }. `read` and `list` are for the tests. */
export function sourcesOf(id, { read = readRepo, list = listRepo } = {}) {
  const lock = lockSections(read("pnpm-lock.yaml"));
  const out = { "tsconfig.base.json": sha(read("tsconfig.base.json")) };

  const npm = (name, version) => {
    const key = [`${name}@${version}`, version].find((k) => lock.snapshots[k]);
    if (!key) throw new Error(`pnpm-lock.yaml has no ${name}@${version}`);
    if (seen.has(key)) return;
    seen.add(key);
    const exact = key.replace(/\(.*$/, "");
    out[`npm ${exact}`] = /integrity: ([^,}]+)/.exec((lock.packages[exact] ?? []).join("\n"))?.[1] ?? "";
    for (const [n, v] of dependenciesOf(lock.snapshots[key])) if (!NOT_BUNDLED.test(n)) npm(n, v);
  };
  const workspace = (dir, isPlugin) => {
    if (seen.has(dir)) return;
    seen.add(dir);
    for (const f of list(dir)) if (!NOT_SOURCE.test(f)) out[f] = sha(read(f));
    const manifest = JSON.parse(read(`${dir}/package.json`));
    out[`${dir}/package.json`] = sha(JSON.stringify(MANIFEST_FIELDS.map((k) => manifest[k] ?? null)));
    if (!lock.importers[dir]) throw new Error(`pnpm-lock.yaml has no ${dir}`);
    for (const [name, version, dev] of dependenciesOf(lock.importers[dir])) {
      // The add-on's devDependencies build it. Those of a package it uses do not.
      if (NOT_BUNDLED.test(name) || (dev && !isPlugin)) continue;
      if (version.startsWith("link:")) workspace(path.posix.join(dir, version.slice(5)), false);
      else npm(name, version);
    }
  };
  const seen = new Set();
  workspace(`packages/${PLUGINS[id]}`, true);
  return out;
}

/** Tracked files and new ones, without what .gitignore leaves out. */
function listRepo(dir) {
  const out = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", dir], { cwd: ROOT, encoding: "utf8" });
  return [...new Set(out.split("\0"))].filter((f) => f && existsSync(path.join(ROOT, f)));
}

const recordFile = (id) => `packages/${PLUGINS[id]}/bundle.json`;
const bundleFile = (id) => `apps/desktop/public/plugins/${id}/dist/index.html`;

/** What the build writes down: one hash of all the sources, one of the bundle. */
export function describe(id, opts = {}) {
  const sources = sourcesOf(id, opts);
  return {
    sources: sha(Object.keys(sources).sort().map((k) => `${k} ${sources[k]}\n`).join("")),
    bundle: sha((opts.read ?? readRepo)(bundleFile(id))),
  };
}

/** Null when the bundle is current, else what is wrong and what to run. */
export function problem(id, opts = {}) {
  const read = opts.read ?? readRepo;
  let was;
  try { was = JSON.parse(read(recordFile(id))); } catch { was = {}; }
  const is = describe(id, opts);
  const why =
    was.sources !== is.sources ? "was not built from the source that is here"
    : was.bundle !== is.bundle ? "is not the one its last build made"
    : null;
  return why && `The ${id} add-on's bundle ${why}. Rebuild it and commit ${bundleFile(id)} and ${recordFile(id)}:\n  pnpm install && pnpm --filter @helios/${PLUGINS[id]} build`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [flag, id] = process.argv.slice(2);
  if (flag === "--write" && PLUGINS[id]) {
    writeFileSync(path.join(ROOT, recordFile(id)), JSON.stringify(describe(id), null, 2) + "\n");
  } else if (!flag) {
    const wrong = Object.keys(PLUGINS).map((p) => problem(p)).filter(Boolean);
    for (const w of wrong) console.error(w);
    if (wrong.length) process.exitCode = 1;
    else console.log("The add-on bundles are current.");
  } else {
    console.error(`usage: node scripts/plugin-bundles.mjs [--write ${Object.keys(PLUGINS).join("|")}]`);
    process.exitCode = 2;
  }
}
