import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const ESLINT = path.join(path.dirname(createRequire(import.meta.url).resolve("eslint/package.json")), "bin", "eslint.js");

/** `pnpm lint`, errors only. */
const lint = (args, input) => {
  const r = spawnSync(process.execPath, [ESLINT, "--quiet", ...args], { cwd: ROOT, input, encoding: "utf8" });
  return { ok: r.status === 0, said: r.stdout + r.stderr };
};

test("no component breaks the rules of hooks", () => {
  const { ok, said } = lint(["apps", "packages"]);
  assert.ok(ok, `\n${said}`);
});

test("a hook after an early return is refused", () => {
  const { ok, said } = lint(["--stdin", "--stdin-filename", "apps/desktop/src/X.tsx"],
    'import { useMemo } from "react";\nexport function X({ a }: { a?: number }) {\n  if (!a) return null;\n  return <b>{useMemo(() => a + 1, [a])}</b>;\n}\n');
  assert.equal(ok, false);
  assert.match(said, /react-hooks\/rules-of-hooks/);
});
