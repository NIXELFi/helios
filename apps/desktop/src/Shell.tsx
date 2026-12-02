import { lazy, Suspense } from "react";
import { AuthShell } from "./auth/AuthShell";
import { ClassicFrame } from "./shell/ClassicFrame";
import { AwayDim } from "./shell/AwayDim";
import { useShellServices } from "./shell/useShellServices";
import { Splash } from "./components/Splash";
import { readPrefs } from "./lib/prefs";
import { applyTheme } from "./lib/theme";

// The new look is its own chunk: someone who has not switched it on never
// downloads or parses it.
const NextFrame = lazy(() => import("./next").then((m) => ({ default: m.NextFrame })));

// Theme before the first React paint (index.html already set the attribute
// from localStorage; this wires the live listeners for "system").
applyTheme(readPrefs().theme);

// Top-level component. The AuthShell is hoisted ABOVE the module picker so
// every module — Logs, Vault, CFD — can read auth state from the same
// provider. The inner HeliosShell is where the actual UI lives.
export default function ShellRoot() {
  return (
    <AuthShell>
      <HeliosShell />
      <AwayDim />
    </AuthShell>
  );
}

// Each module mounts on first visit and stays mounted afterward. Switching tabs
// just toggles visibility, so LogsApp keeps its loaded sessions / workspace
// state and Vault keeps its Supabase queries — no reload + flash on every
// switch.
//
// The shell owns the cross-module chrome and services that must not disappear
// when the user navigates (see useShellServices). Only the frame around the
// modules depends on the look, Settings > General > New look.
function HeliosShell() {
  const s = useShellServices();
  if (!s.next) return <ClassicFrame s={s} />;
  return (
    <Suspense fallback={<Splash stage="Signing in…" version={s.appVersion} />}>
      <NextFrame s={s} />
    </Suspense>
  );
}
