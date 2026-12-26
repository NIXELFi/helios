import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { TABLES, db, exportText, importText } from "./db";
import { draftsFrom, saveDrafts, type Draft, type FolderScan, type ScannedRun } from "./scan";
import { noTires, type Part, type RunHistory, type RunMetrics, type Session } from "./model/types";

beforeEach(async () => { for (const t of TABLES) await db.table(t).clear(); });

const history = (data: string): RunHistory => ({ n: 1, starts: [0], imuHz: 10, dampers: [], data });
const scanned = (path: string, fingerprint: string, o: Partial<ScannedRun> = {}): ScannedRun =>
  ({ session: "11_14_26", name: path.split("/").pop()!.replace(".csv", ""), path, format: "csv", fingerprint, driverHint: null, metrics: { distanceM: 1000 } as RunMetrics, history: history(path), ...o });
const scan = (runs: ScannedRun[], keys = ["11_14_26"]): FolderScan =>
  ({ root: "C:\\Logs\\Testing", sessions: keys.map((key) => ({ key, name: key.split("/").pop()!, year: 2026, month: 11, day: 14 })), runs, errors: [], unconverted: [] });
const drafts = async (s: FolderScan): Promise<Draft[]> => draftsFrom(s, await db.sessions.toArray());
const day = async (): Promise<Session> => (await db.sessions.toArray())[0]!;

describe("reading a folder again", () => {
  it("keeps what was typed on the day since it was read, and writes the name and date from the review", async () => {
    await saveDrafts(await drafts(scan([scanned("11_14_26/1.csv", "a")])), "SDM26");
    const [d] = await drafts(scan([scanned("11_14_26/1.csv", "a")]));
    const { id } = await day();
    await db.sessions.update(id, { notes: "New pads", fuel_used_l: 4, tires: { ...noTires(), fl: "t1" }, name: "Typed meanwhile" });
    await saveDrafts([{ ...d!, date: "2026-11-15" }], "OTHER");
    expect(await day()).toMatchObject({ id, notes: "New pads", fuel_used_l: 4, tires: { fl: "t1" }, name: "Typed meanwhile", date: "2026-11-15", car: "SDM26" });
    await saveDrafts([{ ...d!, name: "Brakes" }], "SDM26");
    expect(await day()).toMatchObject({ name: "Brakes", notes: "New pads" });
  });
  it("leaves a day deleted, with its runs, when it was deleted meanwhile", async () => {
    await saveDrafts(await drafts(scan([scanned("11_14_26/1.csv", "a")])), "SDM26");
    const again = await drafts(scan([scanned("11_14_26/1.csv", "a")]));
    await db.sessions.clear(); await db.runs.clear(); await db.histories.clear();
    expect(await saveDrafts(again, "SDM26")).toBe(1);
    expect([await db.sessions.count(), await db.runs.count(), await db.histories.count()]).toEqual([0, 0, 0]);
  });
  it("keeps two copies of a log in one day apart", async () => {
    const both = [scanned("11_14_26/a/1.csv", "a"), scanned("11_14_26/b/1.csv", "a")];
    await saveDrafts(await drafts(scan(both)), "SDM26");
    const was = await db.runs.toArray();
    await db.runs.update(was.find((r) => r.path === "11_14_26/a/1.csv")!.id, { driver: "Sam" });
    await saveDrafts(await drafts(scan([...both].reverse().map((r) => ({ ...r, metrics: { distanceM: 2000 } as RunMetrics })))), "SDM26");
    const now = await db.runs.toArray();
    expect(now.map((r) => r.id).sort()).toEqual(was.map((r) => r.id).sort());
    expect(now.map((r) => [r.path, r.driver, r.metrics!.distanceM]).sort()).toEqual([["11_14_26/a/1.csv", "Sam", 2000], ["11_14_26/b/1.csv", "", 2000]]);
    expect(await db.histories.count()).toBe(2);
    // The day's own folder this time, so its paths are shorter.
    const alone = { ...scan(both.map((r) => ({ ...r, session: "", path: r.path.slice(9), metrics: { distanceM: 3000 } as RunMetrics })).reverse(), [""]), root: "C:\\Logs\\Testing\\11_14_26" };
    await saveDrafts(await drafts(alone), "SDM26");
    expect((await db.runs.toArray()).map((r) => [r.path, r.driver, r.metrics!.distanceM]).sort()).toEqual([["a/1.csv", "Sam", 3000], ["b/1.csv", "", 3000]]);
  });
  it("finds a day that was added from the folder above, when it is the only one there", async () => {
    const own = { id: "x", folder: "C:/Logs/Testing/2026", name: "Mine", date: "2026-11-14" } as Session;
    expect(draftsFrom(scan([], ["2026/11_14_26"]), [own])[0]!.existing).toBe(own);
    expect(draftsFrom(scan([], ["2026/11_14_26", "2026/11_16_26"]), [own]).map((d) => d.existing)).toEqual([null, null]);
    expect(draftsFrom(scan([], ["2026", "2026/11_14_26"]), [own]).map((d) => d.existing)).toEqual([own, null]);
  });
});

describe("opening a saved file", () => {
  const part = (o: Partial<Part>): Part => ({ id: "p", created_at: "2026-01-01T00:00:00.000Z", car: "SDM26", name: "Chain", serial: "", system: "", installed_on: "", removed_on: "", prior_km: 0, prior_hours: 0, life_km: null, life_hours: null, notes: "", ...o });
  const file = (o: Record<string, unknown>) => JSON.stringify({ kind: "helios-paddock", version: 1, ...o });

  it("adds, updates and keeps by which record is newer, and counts each", async () => {
    await db.parts.bulkPut([part({ id: "mine", name: "Mine", updated_at: "2026-03-01T00:00:00.000Z" }), part({ id: "theirs", name: "Old" }), part({ id: "same" }), part({ id: "unknown", name: "Here" })]);
    const n = await importText(file({ parts: [
      part({ id: "mine", name: "Stale", updated_at: "2026-02-01T00:00:00.000Z" }), part({ id: "theirs", name: "Theirs", updated_at: "2026-02-01T00:00:00.000Z" }),
      part({ id: "same" }), part({ id: "unknown", name: "There" }), part({ id: "new", name: "New" }),
    ] }));
    expect(n).toEqual({ added: 1, updated: 1, kept: 2, same: 1 });
    expect(Object.fromEntries((await db.parts.toArray()).map((p) => [p.id, p.name]))).toEqual({ mine: "Mine", theirs: "Theirs", same: "Chain", unknown: "Here", new: "New" });
  });
  it("takes a run's driving with the run, and not over a newer one", async () => {
    const run = (id: string, updated_at?: string) => ({ id, created_at: "2026-01-01T00:00:00.000Z", ...(updated_at ? { updated_at } : {}) });
    await db.runs.bulkPut([run("kept", "2026-03-01T00:00:00.000Z"), run("old"), run("bare")] as never[]);
    await db.histories.bulkPut([{ id: "kept", ...history("here") }, { id: "old", ...history("here") }]);
    const n = await importText(file({ runs: [run("kept"), run("old", "2026-02-01T00:00:00.000Z"), run("bare"), run("new")], histories: ["kept", "old", "bare", "new"].map((id) => ({ id, ...history("file") })) }));
    expect(Object.fromEntries((await db.histories.toArray()).map((h) => [h.id, h.data]))).toEqual({ kept: "here", old: "file", bare: "file", new: "file" });
    expect(n).toEqual({ added: 1, updated: 2, kept: 1, same: 0 });
  });
  it("opens its own export, with the setup part handed on", async () => {
    await db.parts.put(part({}));
    const text = await exportText({ setups: [1] });
    await db.parts.clear();
    expect(await importText(text, async (d) => { expect(d).toEqual({ setups: [1] }); return 3; })).toEqual({ added: 4, updated: 0, kept: 0, same: 0 });
    await expect(importText(JSON.stringify({ kind: "helios-setup" }))).rejects.toThrow("not saved by Paddock");
  });
});
