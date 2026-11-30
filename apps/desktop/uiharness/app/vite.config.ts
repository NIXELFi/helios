// Full app harness: the real Shell and every module against an in-memory backend. Not shipped, not in tsconfig.
//   HARNESS_PORT=1481 npx vite --config uiharness/app/vite.config.ts      (from apps/desktop)
import { defineConfig } from "vite";
import path from "node:path";
import base from "../../vite.config";
const port = Number(process.env.HARNESS_PORT ?? 1480);
const b = base as Record<string, any>;
const desktop = path.resolve(__dirname, "../..");
export default defineConfig({
  ...b,
  root: desktop,
  // One dep cache per port, so parallel agents do not fight over it.
  cacheDir: path.resolve(desktop, `node_modules/.vite-harness-${port}`),
  // No HMR: other agents edit the same tree, and a reload in the middle of a screenshot is worse than a refresh.
  server: { port, strictPort: true, hmr: process.env.HARNESS_HMR ? undefined : false, fs: { strict: false }, watch: { ignored: ["**/src-tauri/**", "**/target/**"] } },
  optimizeDeps: { entries: ["uiharness/app.html", "src/main.tsx"], include: ["apache-arrow"] },
  resolve: { alias: { ...b.resolve.alias, "apache-arrow": path.resolve(desktop, "../../packages/store/node_modules/apache-arrow") } },
});
