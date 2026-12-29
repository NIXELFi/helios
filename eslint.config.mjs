// Only React's two hook rules: a broken one is an error, a missing dependency a
// warning. Types are tsc's business (`pnpm typecheck`). CI runs this through
// scripts/__tests__/lint.test.mjs.
import parser from "@typescript-eslint/parser";
import hooks from "eslint-plugin-react-hooks";

export default [
  { ignores: ["**/node_modules/", "**/dist/", "**/target/", "apps/desktop/public/"] },
  {
    files: ["apps/**/*.{ts,tsx}", "packages/**/*.{ts,tsx}"],
    languageOptions: { parser },
    // The code has comments that turn off rules that are not on here. ESLint wants
    // to know the one of a plugin, so it is here and does nothing.
    linterOptions: { reportUnusedDisableDirectives: "off" },
    plugins: { "react-hooks": hooks, "@typescript-eslint": { rules: { "no-explicit-any": { create: () => ({}) } } } },
    rules: { "react-hooks/rules-of-hooks": "error", "react-hooks/exhaustive-deps": "warn" },
  },
];
