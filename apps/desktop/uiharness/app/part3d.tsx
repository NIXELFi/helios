// PartStage on its own, with invented parts. ?part=upright|assembly|bracket|arm, ?theme=, ?os=, ?mesh=/@fs/abs/file.hm3d
// (a buffer you made yourself, never committed), ?state=nostream|empty|poster|tile, ?grid=1
import { StrictMode, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "../../src/next/styles/tokens.css";
import "../../src/next/styles/kit.css";
import { PartStage, type PartHandle, type PartViewState } from "../../src/next/part3d";
import { parseModel } from "../../src/next/part3d/mesh";
import { ObjectHead } from "../../src/next/kit/Stage";
import { synthetic } from "./partmesh.js";

const q = new URLSearchParams(location.search);
const NAMES: Record<string, string> = { upright: "Upright LF.SLDPRT", assembly: "Front corner.SLDASM", bracket: "Caliper bracket.SLDPRT", arm: "Toe link.SLDPRT" };
const part = q.get("part") ?? "upright";
const raw = q.get("mesh") ? new Uint8Array(await (await fetch(q.get("mesh")!)).arrayBuffer()) : synthetic(NAMES[part] ?? part, q.get("state") === "nostream" ? "nostream" : undefined);
const w = Number(q.get("w")) || 0;

function One({ height, model }: { height: number | string; model: ReturnType<typeof parseModel> }) {
  const ref = useRef<PartHandle>(null);
  const [s, set] = useState<PartViewState | null>(null);
  Object.assign(window, { __part: ref, __state: s });
  return (
    <PartStage
      ref={ref}
      height={height}
      path={null}
      sha={null}
      name={q.get("name") ?? NAMES[part] ?? part}
      model={q.get("state") === "tile" ? null : model}
      onState={set}
      pad={q.get("bare") ? Number(q.get("pad") ?? 16) : [24, 24, 72, 24]}
      onFullWindow={() => {}}
      title={q.get("bare") ? undefined : <ObjectHead name={q.get("name") ?? NAMES[part] ?? part} facts={s?.note ?? `${model.triangles.toLocaleString()} triangles, ${model.parts} ${model.parts === 1 ? "part" : "parts"}`} />}
    />
  );
}
const model = parseModel(raw);
function App() {
  const [on, setOn] = useState(true);
  Object.assign(window, { __mount: setOn });
  return (
    <div className="nx" data-os={q.get("os") ?? "mac"} style={{ width: w || "100vw", height: "100vh", background: "var(--nx-content)" }}>
      {on && <One height={q.get("h") ? Number(q.get("h")) : "100vh"} model={model} />}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
