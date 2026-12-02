import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "assemble-updater-json.mjs");

const ASSETS = {
  assets: [
    { name: "Helios_9.9.9_x64-setup.exe" },
    { name: "Helios_9.9.9_x64-setup.exe.sig" },
    { name: "Helios_aarch64.app.tar.gz" },
  ],
};

// Runs the assembler in a scratch folder and returns the latest.json it wrote.
function assemble(tag, changelog) {
  const dir = mkdtempSync(join(tmpdir(), "assemble-"));
  try {
    for (const [target, sig] of [["windows-x86_64", "c2ln"], ["darwin-aarch64", "c2lnMg=="]]) {
      mkdirSync(join(dir, "fragments", target), { recursive: true });
      writeFileSync(join(dir, "fragments", target, "fragment.json"), JSON.stringify({ target, signature: sig }));
    }
    const env = { ...process.env, RELEASE_TAG: tag, FRAG_DIR: "fragments", ASSETS_JSON: JSON.stringify(ASSETS), GITHUB_REPOSITORY: "o/r" };
    if (changelog !== undefined) {
      writeFileSync(join(dir, "CHANGELOG.md"), changelog);
      env.CHANGELOG = join(dir, "CHANGELOG.md");
    } else {
      env.CHANGELOG = join(dir, "missing.md");
    }
    execFileSync(process.execPath, [SCRIPT], { cwd: dir, env, stdio: "pipe" });
    return JSON.parse(readFileSync(join(dir, "latest.json"), "utf8"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const CHANGELOG = [
  "# Changelog",
  "",
  "## [Unreleased]",
  "",
  "## [9.9.9] - 2026-12-02",
  "",
  "### Added",
  "- Something new.",
  "",
  "### Fixed",
  "- Something broken.",
  "",
  "## [9.9.8] - 2026-12-01",
  "",
  "- Older.",
  "",
].join("\r\n");

test("notes carry the tagged version's changelog section", () => {
  const m = assemble("v9.9.9", CHANGELOG);
  assert.equal(m.version, "9.9.9");
  assert.equal(m.notes, "### Added\n- Something new.\n\n### Fixed\n- Something broken.");
  assert.ok(!m.notes.includes("Older"));
  assert.equal(m.platforms["windows-x86_64"].url, "https://github.com/o/r/releases/download/v9.9.9/Helios_9.9.9_x64-setup.exe");
});

test("falls back to the plain line when the section or file is missing", () => {
  assert.equal(assemble("v1.0.0", CHANGELOG).notes, "Helios v1.0.0");
  assert.equal(assemble("v9.9.9").notes, "Helios v9.9.9");
});
