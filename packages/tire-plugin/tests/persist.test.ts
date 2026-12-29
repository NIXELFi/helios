// Saving, opening and autosave when the test data is too big to keep between sessions.

import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ prefs: new Map<string, unknown>(), saved: [] as { name: string; bytes: Uint8Array }[], pick: null as { name: string; bytes: Uint8Array } | null, accept: true, room: true }));
vi.mock("../src/host", () => ({
  loadPref: async (k: string) => h.prefs.get(k) ?? null,
  storePref: async (k: string, v: unknown) => (h.room ? (h.prefs.set(k, v), true) : false),
  writeFile: async (bytes: Uint8Array, name: string) => (h.accept ? (h.saved.push({ name, bytes }), true) : false),
  pickFile: async () => h.pick,
  pickFiles: async () => [],
  toast: () => {},
}));

import * as act from "../src/project/actions";
import { writeCsv } from "@helios/tire-core";
import { importMany } from "../src/project/bundle";
import * as file from "../src/project/file";
import { loadMissingData, newProject, openProject, restoreAutosave, saveCopyWithoutData, saveProject, scheduleAutosave } from "../src/project/persist";
import { emptyProject, getProject, getUi, loadProject, setNote, undo } from "../src/project/store";
import { sample, tick } from "./helpers";

const { decodeProject, encodeProject, missingData } = file;
const rows = () => getProject().datasets.map((d) => d.raw.columns[0]?.data.length ?? 0);

/** The sample project saved as Big.tirlab, then reopened by a new session that lost the columns. */
async function afterRestart() {
  await sample();
  const full = encodeProject(getProject());
  const lost = decodeProject(encodeProject(getProject(), false));
  loadProject(lost, "Big.tirlab", true);
  h.pick = { name: "Big.tirlab", bytes: full };
}

describe("a project whose test data isn't loaded", () => {
  beforeEach(async () => {
    h.prefs.clear();
    h.saved = [];
    h.accept = h.room = true;
    await afterRestart();
  });

  it("is never saved over its file", async () => {
    await saveProject();
    expect(h.saved).toEqual([]);
    expect(getUi().dirty).toBe(true);
    expect(getUi().note?.tone).toBe("warn");
  });

  it("a copy without the data gets another name and the project stays unsaved", async () => {
    await saveCopyWithoutData();
    expect(h.saved.map((s) => s.name)).toEqual(["Big-without-data.tirlab"]);
    expect([getUi().dirty, getUi().fileName]).toEqual([true, "Big.tirlab"]);
  });

  it.each([["Load missing data", loadMissingData], ["Open project", openProject]])("%s brings the data back and keeps the edits, undo included", async (_n, load) => {
    act.editMeta({ owner: "Edited after the restart" });
    await tick();
    await load();
    expect(getProject().meta.owner).toBe("Edited after the restart");
    expect(rows().every((n) => n > 0)).toBe(true);
    expect(getUi().dirty).toBe(true);
    undo();
    expect(missingData(getProject())).toBe(false);
    await saveProject();
    expect(missingData(decodeProject(h.saved[0].bytes))).toBe(false);
    expect(getUi().dirty).toBe(false);
  });

  it("says which data sets the file doesn't have, and refuses a file with none", async () => {
    const part = decodeProject(h.pick!.bytes);
    h.pick = { name: "Older.tirlab", bytes: encodeProject({ ...part, datasets: part.datasets.slice(0, 1) }) };
    await loadMissingData();
    expect(getUi().note?.text).toContain(getProject().datasets[1].name);
    expect(missingData(getProject())).toBe(true);
    h.pick = { name: "Other.tirlab", bytes: encodeProject(emptyProject("Other")) };
    await loadMissingData();
    expect(getUi().note?.text).toContain("none of the missing");
  });

  it("opening another project still replaces it, and undo brings it back", async () => {
    h.pick = { name: "Other.tirlab", bytes: encodeProject(emptyProject("Other")) };
    await openProject();
    expect(getProject().meta.name).toBe("Other");
    expect(getUi().note?.text).toContain("Undo");
    undo();
    expect(getProject().meta.name).toBe("Sample");
  });
});

describe("opening a copy saved without its data", () => {
  it("says so", async () => {
    await afterRestart();
    loadProject(emptyProject(), null);
    h.pick = { name: "copy.tirlab", bytes: encodeProject(decodeProject(h.pick!.bytes), false) };
    await openProject();
    expect(getUi().note).toEqual({ text: "Opened copy.tirlab. Some of its test data isn't in this file.", tone: "warn" });
  });
});

describe("saving", () => {
  beforeEach(async () => {
    h.saved = [];
    h.accept = true;
    await sample();
  });

  it("logs the save in the file and the project, but not when cancelled", async () => {
    const saves = (p = getProject()) => p.changelog.filter((c) => c.kind === "save").length;
    h.accept = false;
    await saveProject();
    expect([saves(), getUi().dirty]).toEqual([0, true]);
    h.accept = true;
    await saveProject();
    expect([saves(), saves(decodeProject(h.saved[0].bytes)), getUi().dirty]).toEqual([1, 1, false]);
  });
});

describe("autosave", () => {
  beforeEach(async () => {
    h.prefs.clear();
    h.room = true;
    vi.useRealTimers();
    await sample();
  });
  const settle = async () => {
    vi.useFakeTimers();
    scheduleAutosave();
    await vi.advanceTimersByTimeAsync(1600);
    vi.useRealTimers();
  };

  it("keeps a small project whole", async () => {
    await settle();
    newProject();
    expect(await restoreAutosave()).toBe(true);
    expect(getProject().meta.name).toBe("Sample");
    expect(rows().every((n) => n > 0)).toBe(true);
  });

  it("never packs data that can't fit", async () => {
    const n = 60_000;
    const columns = Array.from({ length: 20 }, (_, i) => ({ name: `c${i}`, unit: "", data: new Float64Array(n).map((_, j) => (j * 7919 + i) % 1013) }));
    act.addDataset("long.dat", { source: "long", description: "", warnings: [], columns });
    const enc = vi.spyOn(file, "encodeProject");
    await settle();
    expect(enc.mock.calls.every(([, withData]) => withData === false)).toBe(true);
    enc.mockRestore();
    newProject();
    await restoreAutosave();
    expect(missingData(getProject())).toBe(true);
    expect(getUi().note?.text).toContain("Import the same test files again");
  });

  const big = (k: number) => ({
    source: `big${k}`, description: "", warnings: [],
    columns: Array.from({ length: 20 }, (_, i) => ({ name: `c${i}`, unit: "", data: new Float64Array(60_000).map((_, j) => (j * 7919 + i + k) % 1013) })),
  });

  it("warns once when test data is left out, before it is lost, and keeps an import warning visible", async () => {
    h.accept = true;
    act.addDataset("big1.csv", big(1));
    setNote("Check the units.", "warn");
    await settle();
    expect(getUi().note).toMatchObject({ tone: "warn", text: expect.stringMatching(/^Check the units\. This project's test data is too big.*Save the project before/) });
    setNote(null);
    await settle();
    expect(getUi().note).toBeNull();
    await saveProject();
    setNote(null);
    act.addDataset("big2.csv", big(2));
    await settle();
    expect(getUi().note?.text).toContain("The test data you added is too big");
  });

  it("stays quiet when the data is in the project's file", async () => {
    h.accept = true;
    act.addDataset("big3.csv", big(3));
    await saveProject();
    setNote(null);
    act.editMeta({ owner: "x" });
    await settle();
    expect(getUi().note).toBeNull();
  });

  it("a project never saved gets its data back by importing the test file again", async () => {
    loadProject(emptyProject("Never saved"), null);
    const csv = new TextEncoder().encode(writeCsv(big(4)));
    importMany([{ name: "big4.csv", bytes: csv }]);
    const id = getProject().datasets[0].id;
    act.newProcessed([id], "Built on it");
    await settle();
    await restoreAutosave();
    expect(missingData(getProject())).toBe(true);
    expect(getUi().note?.text).toContain("Import the same test files again");
    importMany([{ name: "other.csv", bytes: csv }]);
    expect(missingData(getProject())).toBe(true);
    importMany([{ name: "big4.csv", bytes: csv }]);
    expect(getUi().note).toMatchObject({ tone: "info", text: expect.stringContaining("Loaded the test data for big4 again") });
    expect(getProject().datasets.map((d) => [d.id === id, d.raw.columns[0].data.length])).toEqual([[true, 60_000], [false, 60_000]]);
    // With nothing missing, the same file is a new data set.
    importMany([{ name: "big4.csv", bytes: csv }]);
    expect(getProject().datasets.length).toBe(3);
  });

  it("says so when nothing can be kept", async () => {
    h.room = false;
    await settle();
    expect(getUi().note?.text).toContain("too big to keep");
  });
});
