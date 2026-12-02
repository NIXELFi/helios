import fs from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";
import { BOOT_VARIANTS, DEFAULT_BOOT_VARIANT } from "../src/boot/variants";

const dir = path.resolve(__dirname, "../src/boot");
const read = (f: string) => fs.readFileSync(path.join(dir, f), "utf8");

/**
 * Inlines the start-up overlay (src/boot/boot.inline.{css,js,html}) into every
 * HTML entry that asks for it, so the first painted frame is already the
 * animation: `<!-- helios:boot-head -->` in <head> after the theme script,
 * `<!-- helios:boot-body -->` first in <body>. Read fresh on each transform so
 * a dev server picks up edits on reload.
 */
export function bootSplash(): Plugin {
  return {
    name: "helios-boot-splash",
    transformIndexHtml: {
      order: "pre",
      handler(html) {
        if (!html.includes("<!-- helios:boot-head -->")) return html;
        // Function replacers, so nothing in the inlined text is ever read as a
        // `$&`-style replacement pattern.
        const js = read("boot.inline.js")
          .replace("__BOOT_IDS__", () => JSON.stringify(BOOT_VARIANTS.map((v) => v.id)))
          .replace("__BOOT_DEFAULT__", () => JSON.stringify(DEFAULT_BOOT_VARIANT));
        const head = `<style>\n${read("boot.inline.css")}</style>\n<script>\n${js}</script>`;
        const body = read("boot.inline.html");
        return html.replace("<!-- helios:boot-head -->", () => head).replace("<!-- helios:boot-body -->", () => body);
      },
    },
  };
}
