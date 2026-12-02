import React from "react";
import ReactDOM from "react-dom/client";
// Self-hosted fonts (no runtime CDN dependency — works offline + identical on
// every machine). Variable faces cover all weights in one file; the CSS type
// stack in styles.css / tailwind.config.ts references these family names.
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "@fontsource/orbitron/500.css";
import "@fontsource/orbitron/700.css";
import "@fontsource/orbitron/900.css";
import App from "./Shell";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { installGlobalCapture } from "./lib/breadcrumbs";
import { installExternalLinkHandler } from "./lib/external-links";
import { installBootMotion } from "./boot/handoff";
import { installBootPicker } from "./boot/picker";
import "./styles.css";

// Start capturing diagnostic breadcrumbs (window errors, unhandled rejections,
// console.error/warn) before anything renders, so a crash during boot is still
// recorded for a bug report.
installGlobalCapture();
// External <a target="_blank"> links do nothing in the macOS webview; open them
// in the system browser instead.
installExternalLinkHandler();
// Start-up hand-off and the restore-from-minimized entrance (src/boot), plus,
// in dev builds only, the preview picker for choosing between them
// (Ctrl+Alt+Shift+B).
installBootMotion();
if (import.meta.env.DEV) installBootPicker();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);
