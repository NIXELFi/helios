/* Files out and in. The builders are the app's own; only the words are here. */
import { buildWorkspaceJson } from "../../modules/cfd/lib/export/buildJson";
import { exportActionsFor } from "../../modules/cfd/lib/export/exportStudy";
import { copyText, fileTimestamp, openTextFile, saveTextFile } from "../../modules/cfd/lib/export/io";
import { parseStudyImport } from "../../modules/cfd/lib/import/importStudy";
import { parseDynoCsv } from "../../modules/cfd/lib/import/importDyno";
import { basename } from "../../modules/cfd/lib/cfdPath";
import type { CfdContextValue } from "../../modules/cfd/state/CfdContext";
import type { Study, SweepStudy } from "../../modules/cfd/state/types";
import { plural, type MenuItem } from "../kit";
import type { Hub } from "./hub";

type Show = Hub["note"]["show"];
const words = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Runs a save and says what happened. A cancelled dialog says nothing. */
export async function saved(show: Show, run: () => Promise<string | null>): Promise<void> {
  try {
    const path = await run();
    if (path) show({ text: `Saved ${basename(path)}` });
  } catch (e) {
    show({ text: `Not saved. ${words(e)}`, tone: "error" });
  }
}
export async function copied(show: Show, text: string, what: string): Promise<void> {
  try {
    await copyText(text);
    show({ text: `Copied ${what}` });
  } catch (e) {
    show({ text: `Not copied. ${words(e)}`, tone: "error" });
  }
}

const LABEL: Record<string, string> = {
  "single-cycles-csv": "Cycles, CSV", "single-study-json": "Everything, JSON", "sweep-per-rpm-csv": "One row a speed, CSV", "sweep-cycles-csv": "Every cycle, CSV",
  "sweep-study-json": "Everything, JSON", "opt-trials-csv": "Trials, CSV", "opt-curves-csv": "Curve of every trial, CSV", "opt-study-json": "Everything, JSON",
};
export function exportMenu(s: Study, cfd: CfdContextValue, show: Show, extra: MenuItem[] = []): MenuItem[] {
  return [
    ...exportActionsFor(s, { getSchema: (p) => cfd.bridge.getParameterSchema(p) }).map((a): MenuItem => ({ label: `${LABEL[a.id] ?? a.label}...`, run: () => void saved(show, a.run) })),
    ...extra,
  ];
}

export async function exportAll(hub: Hub): Promise<void> {
  await saved(hub.note.show, () => saveTextFile(`cfd-workspace-${fileTimestamp()}`, "json", buildWorkspaceJson([...hub.studies].sort((a, b) => b.startedAt - a.startedAt))));
}

export async function importFile(hub: Hub, cfd: CfdContextValue): Promise<void> {
  try {
    const picked = await openTextFile("json");
    if (!picked) return;
    const stamp = fileTimestamp();
    const { studies, warnings } = parseStudyImport(picked.contents, (i) => `import-${stamp}-${i}-${Math.random().toString(36).slice(2, 8)}`);
    if (!studies.length) {
      hub.note.show({ text: `Nothing was brought in. ${warnings[0] ?? "The file holds no results."}`, tone: "error" });
      return;
    }
    cfd.importStudies(studies);
    const last = studies[studies.length - 1]!;
    hub.go({ at: "design", path: last.configPath, view: last.kind === "optimization" ? "studies" : "curves", ...(last.kind === "optimization" ? { study: last.id } : { run: last.id }) });
    hub.note.show({ text: `Brought in ${plural(studies.length, "result")}${warnings.length ? `, ${warnings.length} skipped` : ""}`, action: { label: "Undo", run: () => studies.forEach((s) => cfd.deleteStudy(s.id)) } });
  } catch (e) {
    hub.note.show({ text: `Nothing was brought in. ${words(e)}`, tone: "error" });
  }
}

export async function attachDyno(hub: Hub, cfd: CfdContextValue, run: SweepStudy): Promise<void> {
  try {
    const picked = await openTextFile("csv");
    if (!picked) return;
    const ref = parseDynoCsv(picked.contents, basename(picked.path));
    const before = run.dynoRef;
    cfd.setSweepDynoRef(run.id, ref);
    hub.note.show({ text: `${plural(ref.points.length, "dyno point")} from ${ref.label}${ref.skippedRows ? `, ${plural(ref.skippedRows, "row")} had no power or torque` : ""}`, action: { label: "Undo", run: () => cfd.setSweepDynoRef(run.id, before) } });
  } catch (e) {
    hub.note.show({ text: `The dyno file was not read. ${words(e)}`, tone: "error" });
  }
}
