import { describe, expect, it, beforeEach, vi } from "vitest";
import {
  serializeSnapshot,
  deserializeSnapshot,
  saveSnapshot,
  loadSnapshotWithMeta,
  snapshotKey,
} from "../workspace-snapshot";
import type { Workspace } from "../data";

const db = vi.hoisted(() => ({ rows: new Map<string, string>(), broken: false }));
vi.mock("../snapshot-db", () => ({
  dbGet: async (k: string) => (db.broken ? null : db.rows.get(k) ?? null),
  dbPut: async (k: string, v: string) => (db.broken ? false : (db.rows.set(k, v), true)),
  dbDelete: async (k: string) => (db.broken ? false : (db.rows.delete(k), true)),
  dbKeys: async () => (db.broken ? null : [...db.rows.keys()]),
}));
import { clearAllSnapshots, countSnapshots } from "../workspace-snapshot";

// Minimal Workspace — serialize/deserialize only require projects (array) +
// projectData (object); the rest round-trips opaquely.
function ws(over: Partial<Workspace> = {}): Workspace {
  return {
    projects: [{ id: "p1", name: "Proj", description: null, car_code: "C1" }],
    projectData: { p1: { foo: "bar" } },
    baselineOrg: { subteams: [], subsystems: [], users: [] },
    roles: { p1: "admin" },
    ...over,
  } as unknown as Workspace;
}

describe("serialize/deserialize snapshot", () => {
  it("round-trips a workspace for the same user", () => {
    const json = serializeSnapshot(ws(), "u1", "2026-06-06T00:00:00Z");
    expect(json).not.toBeNull();
    const out = deserializeSnapshot(json, "u1");
    expect(out).toEqual(ws());
  });

  it("returns null for a different user (no cross-account bleed)", () => {
    const json = serializeSnapshot(ws(), "u1", "2026-06-06T00:00:00Z");
    expect(deserializeSnapshot(json, "u2")).toBeNull();
  });

  it("returns null on a version mismatch", () => {
    const json = serializeSnapshot(ws(), "u1", "t")!;
    const bumped = JSON.parse(json);
    bumped.version = 999;
    expect(deserializeSnapshot(JSON.stringify(bumped), "u1")).toBeNull();
  });

  it("rejects a v1 snapshot (pre-`links`) so PM refetches instead of hydrating a links-less record", () => {
    // Regression: a v1 snapshot's ProjectData has no `links`, which crashed
    // hydration. The version gate must reject it so the app reloads fresh data.
    const json = serializeSnapshot(ws(), "u1", "t")!;
    const v1 = JSON.parse(json);
    v1.version = 1;
    expect(deserializeSnapshot(JSON.stringify(v1), "u1")).toBeNull();
  });

  it("returns null on corrupt / non-object / null input", () => {
    expect(deserializeSnapshot("not json", "u1")).toBeNull();
    expect(deserializeSnapshot("123", "u1")).toBeNull();
    expect(deserializeSnapshot(null, "u1")).toBeNull();
  });

  it("returns null when required workspace fields are missing", () => {
    const json = serializeSnapshot(ws(), "u1", "t")!;
    const broken = JSON.parse(json);
    delete broken.workspace.projects;
    expect(deserializeSnapshot(JSON.stringify(broken), "u1")).toBeNull();
  });

  it("refuses to serialize an oversize snapshot (skips persistence, no throw)", () => {
    const huge = ws({ projectData: { p1: { blob: "x".repeat(3_100_000) } } as unknown as Workspace["projectData"] });
    expect(serializeSnapshot(huge, "u1", "t")).toBeNull();
  });
});

describe("where it is kept", () => {
  beforeEach(() => {
    localStorage.clear();
    db.rows.clear();
    db.broken = false;
  });

  // Chromium commits localStorage to disk at about 10 MB an hour, all keys
  // together. A 1.8 MB snapshot in it held every setting back for ten minutes,
  // and a Helios that was killed before then lost them (the vault folder).
  it("writes nothing to localStorage, where the settings are", async () => {
    const set = vi.spyOn(Storage.prototype, "setItem");
    await saveSnapshot(ws(), "u1", "t");
    expect(set).not.toHaveBeenCalled();
    set.mockRestore();
    expect(localStorage.length).toBe(0);
  });

  it("save then load round-trips, namespaced by user", async () => {
    await saveSnapshot(ws(), "u1", "2026-06-06T00:00:00Z");
    expect((await loadSnapshotWithMeta("u1"))?.workspace).toEqual(ws());
    expect(await loadSnapshotWithMeta("u2")).toBeNull(); // different user → miss
  });

  it("still opens from the copy an older Helios left, and the next save takes that one away", async () => {
    localStorage.setItem(snapshotKey("u1"), serializeSnapshot(ws(), "u1", "2026-06-06T00:00:00Z")!);
    expect((await loadSnapshotWithMeta("u1"))?.workspace).toEqual(ws());
    localStorage.setItem("helios.vault.localFolder", "C:/vault");
    localStorage.setItem(snapshotKey("other"), "x");
    await saveSnapshot(ws(), "u1", "t");
    expect(Object.keys(localStorage)).toEqual(["helios.vault.localFolder"]);
  });

  it("a newer copy wins over the old one", async () => {
    db.rows.set(snapshotKey("u1"), serializeSnapshot(ws({ roles: { p1: "lead" } as never }), "u1", "t")!);
    localStorage.setItem(snapshotKey("u1"), serializeSnapshot(ws(), "u1", "t")!);
    expect((await loadSnapshotWithMeta("u1"))?.workspace.roles).toEqual({ p1: "lead" });
  });

  it("an oversize workspace leaves no stale copy in the settings' way", async () => {
    localStorage.setItem(snapshotKey("u1"), "x".repeat(100));
    const huge = ws({ projectData: { p1: { blob: "x".repeat(3_100_000) } } as unknown as Workspace["projectData"] });
    await saveSnapshot(huge, "u1", "t");
    expect(localStorage.length).toBe(0);
    expect(db.rows.size).toBe(0);
  });

  it("a database that cannot be opened is a miss, never a throw", async () => {
    db.broken = true;
    await saveSnapshot(ws(), "u1", "t");
    expect(await loadSnapshotWithMeta("u1")).toBeNull();
    expect(await countSnapshots()).toBe(0);
  });

  it("counts and clears both places", async () => {
    await saveSnapshot(ws(), "u1", "t");
    localStorage.setItem(snapshotKey("u2"), "x");
    expect(await countSnapshots()).toBe(2);
    expect(await clearAllSnapshots()).toBe(2);
    expect(await countSnapshots()).toBe(0);
    expect(await loadSnapshotWithMeta("u1")).toBeNull();
  });
});
