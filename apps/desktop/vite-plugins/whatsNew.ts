/**
 * "What's new" in Help: the last few released versions of CHANGELOG.md, parsed
 * when the app is built, so the app carries those and not the whole file.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";
import { parseChangelog } from "../src/next/system/help/whatsNew";

const ID = "virtual:whats-new";
const CHANGELOG = path.resolve(__dirname, "../../../CHANGELOG.md");

export function whatsNew(most = 4): Plugin {
  return {
    name: "helios-whats-new",
    resolveId: (id) => (id === ID ? `\0${ID}` : null),
    load(id) {
      if (id !== `\0${ID}`) return null;
      this.addWatchFile(CHANGELOG);
      return `export default ${JSON.stringify(parseChangelog(readFileSync(CHANGELOG, "utf8"), most))};`;
    },
  };
}
