import "fake-indexeddb/auto";
import { beforeEach, expect, it } from "vitest";
import { TABLE_NAMES, addBundle, bundleOf, db, exportText, importText } from "./db";
import { makeSetup, makeVehicle } from "../model/factory";

beforeEach(async () => { for (const t of TABLE_NAMES) await db.table(t).clear(); });

it("adds, updates and keeps by which record is newer, and counts each", async () => {
  const at = (id: string, label: string, updated_at: string) => ({ ...makeSetup("car", { label }), id, created_at: "2026-01-01T00:00:00.000Z", updated_at });
  const same = at("same", "Same", "2026-01-01T00:00:00.000Z");
  await db.setups.bulkPut([at("mine", "Mine", "2026-03-01T00:00:00.000Z"), at("theirs", "Old", "2026-01-01T00:00:00.000Z"), same]);
  const n = await importText(JSON.stringify({ kind: "helios-setup", version: 1, setups: [at("mine", "Stale", "2026-02-01T00:00:00.000Z"), at("theirs", "Theirs", "2026-02-01T00:00:00.000Z"), same, at("new", "New", "2026-01-01T00:00:00.000Z")] }));
  expect(n).toEqual({ added: 1, updated: 1, kept: 1, same: 1 });
  expect(Object.fromEntries((await db.setups.toArray()).map((s) => [s.id, s.label]))).toEqual({ mine: "Mine", theirs: "Theirs", same: "Same", new: "New" });
});
it("opens only a file Setup saved", async () => {
  const car = makeVehicle({ name: "SDM26" });
  await expect(importText(JSON.stringify({ kind: "helios-paddock", runs: [{ id: "r" }] }))).rejects.toThrow("not saved by Setup");
  await expect(importText(JSON.stringify({ vehicles: [car] }))).rejects.toThrow("not saved by Setup");
  expect([await db.runs.count(), await db.vehicles.count()]).toEqual([0, 0]);
  await db.vehicles.add(car);
  const text = await exportText();
  await db.vehicles.clear();
  expect(await importText(text)).toEqual({ added: 1, updated: 0, kept: 0, same: 0 });
});
it("takes the setup part of a Paddock file, which has no kind of its own", async () => {
  const car = makeVehicle({ name: "SDM26" }), s = makeSetup(car.id);
  await db.vehicles.add(car); await db.setups.add(s);
  const bundle = JSON.parse(JSON.stringify(await bundleOf([s.id])));
  await db.vehicles.clear(); await db.setups.clear();
  expect(await addBundle(bundle)).toBe(2);
});
