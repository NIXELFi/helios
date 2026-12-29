import { test } from "node:test";
import assert from "node:assert/strict";
import { PLUGINS, plain, problem, readRepo } from "../plugin-bundles.mjs";

for (const id of Object.keys(PLUGINS)) {
  test(`the committed ${id} bundle is built from the committed source`, () => {
    assert.equal(problem(id), null, problem(id) ?? "");
  });
}

/** The repo with some files changed. */
const changed = (edits) => ({
  read: (file) => {
    const text = readRepo(file);
    if (!edits[file]) return text;
    const next = edits[file](text);
    assert.notEqual(next, text, `the edit of ${file} changed nothing`);
    return next;
  },
});

test("an edit of the add-on, of a package it uses or of its build config asks for a rebuild", () => {
  for (const [id, file] of [
    ["lap-sim", "packages/lap-sim-plugin/src/LapSimScreen.tsx"],
    ["lap-sim", "packages/lapsim-core/src/lapSim.ts"],
    ["lap-sim", "packages/lapsim-core/src/tracks/endurance-2026-visual.json"],
    ["lap-sim", "packages/lap-sim-plugin/tailwind.config.ts"],
    ["tire-lab", "packages/tire-core/src/model/mf.ts"],
    ["tire-lab", "packages/tire-plugin/vite.config.ts"],
  ]) {
    const said = problem(id, changed({ [file]: (t) => t + "\n" }));
    assert.match(said ?? "", /not built from the source/, file);
    assert.ok(said.includes(`pnpm --filter @helios/${PLUGINS[id]} build`), said);
  }
});

test("so does another version of an npm package behind it, and only of one behind it", () => {
  const lock = (edit) => changed({ "pnpm-lock.yaml": edit });
  const other = (name) => (t) => t.replaceAll(new RegExp(`(?<=^  '?${name}@[^:]*'?:\\n    resolution: \\{integrity: )[^}]+`, "gm"), "sha512-other");
  assert.match(problem("lap-sim", lock(other("uplot"))) ?? "", /not built from the source/);
  assert.match(problem("tire-lab", lock(other("rollup"))) ?? "", /not built from the source/, "one it uses through vite");
  assert.equal(problem("tire-lab", lock(other("uplot"))), null, "the tire lab has no uplot");
  for (const id of Object.keys(PLUGINS)) {
    assert.equal(problem(id, lock(other("jsdom"))), null);
    assert.equal(problem(id, lock((t) => t.replaceAll("@types/node@25.6.0", "@types/node@25.6.1"))), null);
  }
});

test("line endings and the fields of a package.json that do not change the bundle do not matter", () => {
  assert.equal(plain(Buffer.from("a\r\nb\r\n")), plain(Buffer.from("a\nb\n")));
  assert.equal(plain(Buffer.from("a\r\r\nb\n")), plain(Buffer.from("a\r\nb\n")), "a bundle built from a Windows checkout");
  assert.equal(problem("lap-sim", changed({ "packages/lapsim-core/package.json": (t) => t.replace('"version": "', '"version": "9') })), null);
});

test("a bundle that its last build did not make is refused", () => {
  const said = problem("tire-lab", changed({ "apps/desktop/public/plugins/tire-lab/dist/index.html": (t) => t + "<!-- by hand -->" }));
  assert.match(said, /not the one its last build made/);
});
