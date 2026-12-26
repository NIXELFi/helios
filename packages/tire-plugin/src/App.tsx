import { useEffect, useState } from "react";
import { getContext } from "@helios/plugin-sdk";
import { setChartTheme } from "./charts/theme";
import { connect, isInHelios } from "./host";
import { restoreAutosave, scheduleAutosave } from "./project/persist";
import { getUi, useUi } from "./project/store";
import { Guard } from "./shell/Guard";
import { Sidebar } from "./shell/Sidebar";
import { SideResizer } from "./shell/SideResizer";
import { undoKeys } from "./shell/undoKeys";
import { ProjectBlock } from "./blocks/ProjectBlock";
import { DatasetBlock } from "./blocks/DatasetBlock";
import { CollectionBlock } from "./blocks/CollectionBlock";
import { ModelBlock } from "./blocks/ModelBlock";
import { FitBlock } from "./blocks/FitBlock";
import { PlotBlock } from "./blocks/PlotBlock";
import { CompareBlock } from "./blocks/CompareBlock";
import { ChangelogBlock } from "./blocks/ChangelogBlock";

const isWin = typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent);

export function App() {
  const sel = useUi((s) => s.selection);
  const project = useUi((s) => s.project);
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    void (async () => {
      await connect();
      const t = isInHelios() ? (getContext()?.theme ?? "light") : window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
      setTheme(t);
      await restoreAutosave();
      setReady(true);
    })();
  }, []);

  useEffect(() => {
    document.body.dataset.theme = theme;
    setChartTheme(theme);
  }, [theme]);

  // Autosave after every change once restored.
  useEffect(() => {
    if (ready && getUi().dirty) scheduleAutosave();
  }, [project, ready]);

  // Standalone testing: Alt+T flips the theme (inside Helios the host decides).
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === "t" && !isInHelios()) setTheme((t) => (t === "light" ? "dark" : "light"));
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);

  useEffect(() => {
    window.addEventListener("keydown", undoKeys);
    return () => window.removeEventListener("keydown", undoKeys);
  }, []);

  let view: JSX.Element;
  switch (sel.kind) {
    case "project":
      view = <ProjectBlock />;
      break;
    case "changelog":
      view = <ChangelogBlock />;
      break;
    case "dataset":
      view = <DatasetBlock id={sel.id} />;
      break;
    case "collection":
      view = <CollectionBlock id={sel.id} />;
      break;
    case "model":
      view = <ModelBlock id={sel.id} />;
      break;
    case "fit":
      view = <FitBlock id={sel.id} />;
      break;
    case "plot":
      view = <PlotBlock id={sel.id} />;
      break;
    case "compare":
      view = <CompareBlock id={sel.id} />;
      break;
  }

  return (
    <div data-theme={theme} className="tl-themehost">
      <div className="nx nx-app tl-root" data-os={isWin ? "win" : "mac"} data-bars="overlay">
        <div className="nx-win">
          <Sidebar />
          <SideResizer />
          {ready ? <Guard key={JSON.stringify(sel)}>{view}</Guard> : null}
        </div>
      </div>
    </div>
  );
}
