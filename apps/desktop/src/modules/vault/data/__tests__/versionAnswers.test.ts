import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const s = vi.hoisted(() => ({ urls: [] as string[], fail: ((_: string) => false) as (u: string) => boolean, rows: [] as { file_id: string; version_num: number; sha256: string }[], open: 0, most: 0, hang: false }));
const { createClient } = createRequire(resolve(process.cwd(), "../../packages/auth/package.json"))("@supabase/supabase-js") as { createClient: (...a: unknown[]) => unknown };
const client = createClient("https://abcdefghijklmnopqrst.supabase.co", "key", { db: { schema: "pdm" }, global: { fetch: async (u: unknown) => {
  const url = String(u);
  s.urls.push(url);
  s.open++; s.most = Math.max(s.most, s.open);
  await new Promise((r) => setTimeout(r, 1));
  s.open--;
  if (s.hang) await new Promise(() => {});
  if (s.fail(url)) return new Response(JSON.stringify({ message: "Request-URI Too Large" }), { status: 414 });
  const q = new URL(url).searchParams;
  const list = (k: string) => new Set((q.get(k) ?? "").replace(/^in\.\(|\)$/g, "").split(",").map((x) => x.replace(/"/g, "")));
  const ids = list("file_id"), shas = list("sha256");
  return new Response(JSON.stringify(s.rows.filter((r) => ids.has(r.file_id) && shas.has(r.sha256))), { status: 200, headers: { "content-type": "application/json" } });
} } });
vi.mock("@helios/auth", () => ({ useSupabaseClient: () => client }));

import { localVersionKey, useLocalVersionAnswers, type LocalVersionPair } from "../useLocalVersionNums";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const sha = (n: number, c = "a") => c.repeat(56) + String(n).padStart(8, "0");
const pairs = (n: number): LocalVersionPair[] => Array.from({ length: n }, (_, i) => ({ fileId: id(i), sha256: sha(i), at: "v9" }));
const know = (n: number) => { s.rows = Array.from({ length: n }, (_, i) => ({ file_id: id(i), version_num: 3, sha256: sha(i) })); };
const ask = (p: LocalVersionPair[]) => renderHook((x: LocalVersionPair[]) => useLocalVersionAnswers(x), { initialProps: p });
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => { vi.useFakeTimers(); s.urls = []; s.fail = () => false; s.rows = []; s.open = 0; s.most = 0; s.hang = false; });
afterEach(() => vi.useRealTimers());

describe("asking which versions these bytes are", () => {
  for (const n of [600, 2000]) it(`${n} in one go: short addresses, few at a time`, async () => {
    know(n);
    const h = ask(pairs(n));
    await tick(2000);
    expect(h.result.current.map.size).toBe(n);
    expect(h.result.current.answered.size).toBe(n);
    expect(Math.max(...s.urls.map((u) => u.length))).toBeLessThan(6000);
    expect(s.urls.length).toBe(Math.ceil(n / 40));
    expect(s.most).toBeLessThanOrEqual(3);
  });
  it("600 real edits do not keep the rest waiting", async () => {
    const all = pairs(1600);
    s.rows = all.slice(600).map((p) => ({ file_id: p.fileId, version_num: 3, sha256: p.sha256 }));
    const h = ask(all);
    await tick(2000);
    expect(h.result.current.answered.size).toBe(1600);
    expect(h.result.current.map.size).toBe(1000);
  });
  it("one that never answers gives its place back, and is asked again", async () => {
    know(160);
    s.hang = true;
    const h = ask(pairs(160));
    await tick(1000);
    expect(s.most).toBe(3);
    expect(h.result.current.answered.size).toBe(0);
    s.hang = false;
    await tick(60_000);
    expect(h.result.current.answered.size).toBe(160);
    expect(h.result.current.failed).toBe(0);
  });
  it("an empty answer is asked again when the window is looked at later, and stays until then", async () => {
    const h = ask(pairs(10));
    await tick(1000);
    expect(h.result.current.answered.size).toBe(10);
    expect(h.result.current.map.size).toBe(0);
    const n = s.urls.length;
    act(() => void window.dispatchEvent(new Event("focus")));
    await tick(1000);
    // Just asked: not asked again at once.
    expect(s.urls.length).toBe(n);
    know(10);
    await tick(6 * 60_000);
    act(() => void window.dispatchEvent(new Event("focus")));
    // The old answer stands while it is asked.
    expect(h.result.current.answered.size).toBe(10);
    await tick(1000);
    expect(h.result.current.map.size).toBe(10);
    expect(h.result.current.waiting).toBe(0);
  });
  it("one that failed is asked again by itself, later each time, and counted meanwhile", async () => {
    know(80);
    s.fail = (u) => u.includes(id(0));
    const h = ask(pairs(80));
    await tick(300);
    expect(h.result.current.answered.size).toBe(40);
    expect(h.result.current.failed).toBe(40);
    const n = s.urls.length;
    s.fail = () => false;
    await tick(2500);
    expect(h.result.current.failed).toBe(0);
    expect(h.result.current.answered.size).toBe(80);
    // Only what failed was asked again.
    expect(s.urls.length).toBe(n + 1);
  });
  it("and at once when the network is back, the window is looked at, or Refresh is pressed", async () => {
    know(10);
    for (const wake of [() => window.dispatchEvent(new Event("online")), () => window.dispatchEvent(new Event("focus")), null]) {
      s.fail = () => true;
      const h = ask(pairs(10));
      await tick(40_000);
      expect(h.result.current.failed).toBe(10);
      s.fail = () => false;
      act(() => { if (wake) wake(); else h.result.current.again(); });
      await tick(300);
      expect(h.result.current.answered.size).toBe(10);
      h.unmount();
    }
  });
  it("what was answered stays, and only new ones are asked", async () => {
    know(100);
    const h = ask(pairs(80));
    await tick(500);
    const n = s.urls.length;
    h.rerender(pairs(81));
    expect(h.result.current.answered.size).toBe(80);
    await tick(500);
    expect(s.urls.length).toBe(n + 1);
    expect(h.result.current.answered.size).toBe(81);
  });
  it("a no is asked again when the file got another version", async () => {
    const h = ask(pairs(1));
    await tick(500);
    expect(h.result.current.answered.has(localVersionKey(id(0), sha(0)))).toBe(true);
    expect(h.result.current.map.size).toBe(0);
    know(1);
    h.rerender([{ ...pairs(1)[0]!, at: "v10" }]);
    expect(h.result.current.answered.size).toBe(0);
    await tick(500);
    expect(h.result.current.map.get(localVersionKey(id(0), sha(0)))).toBe(3);
  });
  it("finds one the server has in upper case", async () => {
    s.rows = [{ file_id: id(0), version_num: 2, sha256: sha(0).toUpperCase() }];
    const h = ask(pairs(1));
    await tick(500);
    expect(h.result.current.map.get(localVersionKey(id(0), sha(0)))).toBe(2);
  });
});
