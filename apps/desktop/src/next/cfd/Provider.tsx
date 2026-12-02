/* Light: loads with the frame. Designs and studies are found before CFD was opened; nothing is mounted. */
import { useMemo } from "react";
import { matchScore, useCommands, useSearchSource, useShell, type ProviderProps, type SearchHit, type SearchSource } from "../shell";
import { readStored } from "../kit/store";
import { DESIGNS_KEY, type Known } from "./place";

interface Slim { id: string; kind: string; name?: string; configPath: string; startedAt: number }

function Source() {
  const { open } = useShell();
  const source = useMemo((): SearchSource => ({
    id: "cfd",
    label: "CFD",
    scope: "On this computer",
    search: (q) => {
      const out: SearchHit[] = [];
      let studies: Slim[] = [];
      try {
        studies = (JSON.parse(localStorage.getItem("helios.cfd.v2") ?? "{}") as { studies?: Slim[] }).studies ?? [];
      } catch { /* unreadable: no hits */ }
      const paths = new Set([...readStored<Known[]>(DESIGNS_KEY, []).map((d) => d.path), ...studies.map((s) => s.configPath)]);
      for (const path of paths) {
        const file = path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);
        const score = matchScore(q, file.replace(/\.json$/, ""));
        if (score > 0) out.push({ id: `cfd:${path}`, kind: "design", title: file, fact: "Engine design", score, open: () => open("cfd", { at: "design", path, view: "curves" }) });
      }
      for (const s of studies) {
        if (!s.name) continue;
        const score = matchScore(q, s.name) * 0.9;
        if (score > 0) out.push({ id: `cfd:${s.id}`, kind: "study", title: s.name, fact: s.kind === "optimization" ? "Study" : "Run", score, open: () => open("cfd", s.kind === "optimization" ? { at: "design", path: s.configPath, view: "studies", study: s.id } : { at: "design", path: s.configPath, view: "curves", run: s.id }) });
      }
      return out.slice(0, 20);
    },
  }), [open]);
  useSearchSource(source);
  return null;
}

/** The sidebar's places, there before CFD was opened and after. */
function PlaceCommands() {
  const { open } = useShell();
  useCommands(() => [
    { id: "cfd:designs", title: "All designs", also: "engine cfd new design", module: "cfd", run: () => open("cfd", { at: "designs" }) },
    { id: "cfd:compare", title: "Compare runs", also: "cfd engine against overlay", module: "cfd", run: () => open("cfd", { at: "compare" }) },
  ], [open]);
  return null;
}

export function CfdSearch({ children }: ProviderProps) {
  return (
    <>
      <Source />
      <PlaceCommands />
      {children}
    </>
  );
}
