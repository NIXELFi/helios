import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";

// A plugin bundle must be ONE self-contained HTML file (the sandboxed iframe
// has no origin to fetch sibling chunks from). vite-plugin-singlefile inlines
// every chunk and stylesheet; the fit worker is inlined too (`?worker&inline`
// → a blob: URL, which the plugin CSP allows via worker-src blob:).
export default defineConfig({
  plugins: [react(), viteSingleFile()],
  worker: { format: "iife" },
  build: {
    outDir: "../../apps/desktop/public/plugins/tire-lab/dist",
    emptyOutDir: true,
    assetsInlineLimit: 100_000_000,
    chunkSizeWarningLimit: 100_000,
    // No sibling chunks to preload; Vite's preload polyfill ships a dead
    // `fetch()` the compliance validator would (rightly) flag.
    modulePreload: false,
  },
});
