import { beforeEach, describe, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({ calls: [] as [string, Record<string, unknown>][], cached: new Map<string, unknown>(), files: new Map<string, unknown>() }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (cmd: string, a: Record<string, unknown>) => {
    native.calls.push([cmd, a]);
    if (cmd === "cached_part_preview") return native.cached.get(a.sha256 as string) ?? null;
    if (cmd === "part_preview") {
      const r = native.files.get(a.path as string) ?? [...native.files].find(([k]) => k.startsWith("*") && (a.path as string).endsWith(k.slice(1)))?.[1];
      if (!r) throw "No such file";
      return r;
    }
    return null;
  },
}));
vi.mock("@tauri-apps/api/path", () => ({ appCacheDir: async () => "C:\\cache" }));
const disk = vi.hoisted(() => ({ made: [] as string[], removed: [] as string[], part: 0 }));
vi.mock("@tauri-apps/plugin-fs", () => ({
  mkdir: async (p: string) => void disk.made.push(p), remove: async (p: string) => void disk.removed.push(p),
  readDir: async () => [{ name: "car.sldasm.x.part" }], stat: async () => ({ size: disk.part }),
}));
const dl = vi.hoisted(() => ({ run: null as null | ((sha: string, dest: string, signal: AbortSignal) => Promise<{ ok: boolean; error?: string }>), asked: [] as string[] }));
vi.mock("../../modules/vault/data/useDownloadVersion", () => ({
  downloadVersionOnce: (_: unknown, sha: string, dest: string, o: { signal: AbortSignal }) => { dl.asked.push(sha); return dl.run!(sha, dest, o.signal); },
}));

import { CarBook, MAX_B64, carAtCheckIn, fitPicture, isOldServer, pathOf, pngSize, rankChoices, readAssemblies, readParts, type CarFile } from "../car-pictures";

/** A PNG's head and nothing more: 40 by 30. */
const PNG = btoa("\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\0\x28\0\0\0\x1e\x08\x06\0\0\0");
const ready = (sha: string, kind = "cutout") => ({ status: "ready", sha256: sha, preview: { url: `data:image/png;base64,${PNG}`, width: 40, height: 30, kind, luma: 100 } });
const S = (c: string) => c.repeat(64);

type Row = Record<string, unknown>;
interface Server { tables: Record<string, Row[]>; gone: boolean; down: boolean; rpcs: [string, Row][]; answer: Record<string, unknown>; error: Record<string, string>; reads: string[] }
let srv: Server;
function client() {
  const from = (schema: string) => (table: string) => {
    const key = `${schema}.${table}`;
    const tests: ((r: Row) => boolean)[] = [];
    let cols = "";
    const q = {
      select: (c: string) => { cols = c; return q; }, order: () => q, range: (a: number) => { if (a > 0) tests.push(() => false); return q; }, limit: () => q, is: () => q, not: () => q,
      eq: (c: string, v: unknown) => { tests.push((r) => r[c] === v); return q; },
      in: (c: string, v: unknown[]) => { tests.push((r) => v.includes(r[c])); return q; },
      ilike: (c: string, v: string) => { const re = new RegExp("^" + v.replace(/[.]/g, "\\.").replace(/%/g, ".*") + "$", "i"); tests.push((r) => re.test(String(r[c]))); return q; },
      then: (ok: (v: unknown) => void) => {
        srv.reads.push(`${key}:${cols}`);
        if (srv.down) return ok({ data: null, error: { message: "Failed to fetch" } });
        if (srv.gone && table === "project_cars") return ok({ data: null, error: { code: "PGRST205", message: "Could not find the table 'pm.project_cars' in the schema cache" } });
        return ok({ data: (srv.tables[key] ?? []).filter((r) => tests.every((t) => t(r))), error: null });
      },
    };
    return q;
  };
  const rpc = async (name: string, a: Row) => {
    srv.rpcs.push([name, a]);
    if (srv.error[name]) return { data: null, error: { message: srv.error[name] } };
    if (name === "set_project_car_picture") for (const r of srv.tables["pm.project_cars"]!) if (r.project_id === a.p_project_id) Object.assign(r, { picture: a.p_png_base64, picture_sha: a.p_sha, picture_kind: a.p_kind, updated_at: String(srv.rpcs.length) });
    if (name === "set_project_car") {
      const l = srv.tables["pm.project_cars"]!;
      let r = l.find((x) => x.project_id === a.p_project_id);
      if (!r) l.push((r = { project_id: a.p_project_id, picture_kind: "cutout" }));
      Object.assign(r, { file_id: a.p_file_id, picture: null, picture_sha: null, updated_at: String(srv.rpcs.length) });
    }
    return { data: srv.answer[name] ?? null, error: null };
  };
  return { from: from("pdm"), schema: (s: string) => ({ from: from(s), rpc }), rpc };
}
const uploads = () => srv.rpcs.filter(([n]) => n === "set_project_car_picture").map(([, a]) => a);
const file = (id: string, name: string, sha: string, num: number, vault = "v1", folder: string | null = null): Row => ({ id, name, vault_id: vault, folder_id: folder, deleted_at: null, latest: { sha256: sha, version_num: num, size_bytes: 1000 } });

beforeEach(() => {
  native.calls.length = 0; native.cached.clear(); native.files.clear();
  disk.made.length = 0; disk.removed.length = 0; disk.part = 0; dl.asked.length = 0; dl.run = null;
  srv = {
    gone: false, down: false, rpcs: [], answer: { pdm_can_edit_in: true, set_project_car_picture: true }, error: {}, reads: [],
    tables: {
      "pm.project_cars": [{ project_id: "ic", file_id: "f1", picture_sha: S("a"), picture: PNG, picture_kind: "cutout", updated_at: "1" }, { project_id: "ev", file_id: "f2", picture_sha: null, picture: null, picture_kind: "cutout", updated_at: "1" }],
      "pdm.files": [file("f1", "One.SLDASM", S("b"), 2), file("f2", "Two.SLDASM", S("c"), 1, "v2", "d2")],
      "pdm.vaults": [{ id: "v1", name: "NOW" }, { id: "v2", name: "OLD", archived: true }],
      "pdm.folders": [{ id: "d1", parent_id: null, name: "Top", vault_id: "v2" }, { id: "d2", parent_id: "d1", name: "Cars: all", vault_id: "v2" }],
      "pdm.versions": [{ id: "ver", file_id: "f1", sha256: S("b") }],
    },
  };
});
const book = async (pictures = true, c: unknown = client()) => { const b = new CarBook(c); b.forUser("me"); await b.refresh(pictures); return b; };

describe("reading the cars", () => {
  it("a server without the table is the drawings, quietly", async () => {
    srv.gone = true;
    const s = (await book()).get();
    expect([s.supported, s.settled, s.cars.size]).toEqual([false, true, 0]);
  });
  it("no answer is not no table, and keeps what was drawn", async () => {
    const b = await book();
    srv.down = true;
    await b.refresh(true);
    expect(b.get().supported).toBe(true);
    expect(b.get().pictures.has("ic")).toBe(true);
    srv.down = false; srv.gone = true;
    const other = new CarBook(client()); other.forUser("me");
    srv.down = true; await other.refresh(true);
    expect([other.get().supported, other.get().settled]).toEqual([null, true]);
  });
  it("reads a picture once, and again when it was made again", async () => {
    const b = await book();
    expect(b.get().pictures.get("ic")).toMatchObject({ width: 40, height: 30, kind: "cutout" });
    await b.refresh(true);
    expect(srv.reads.filter((r) => /,picture,/.test(r))).toHaveLength(1);
    srv.tables["pm.project_cars"]![0]!.updated_at = "2";
    await b.refresh(true);
    expect(srv.reads.filter((r) => /,picture,/.test(r))).toHaveLength(2);
  });
  it("without pictures asks for none of them", async () => {
    const b = await book(false);
    expect(srv.reads.some((r) => /,picture,/.test(r))).toBe(false);
    expect(b.get().settled).toBe(false);
  });
  it("the picture shows although the vault is closed to this person", async () => {
    srv.tables["pdm.files"] = [];
    const s = (await book()).get();
    expect(s.cars.get("ic")!.file).toBeNull();
    expect(s.pictures.has("ic")).toBe(true);
  });
  it("another person starts with nothing", async () => {
    const b = await book();
    b.forUser("you");
    expect(b.get()).toMatchObject({ supported: null, settled: false });
    expect(b.get().pictures.size).toBe(0);
  });
  it("knows an old server by its words", () => {
    expect(isOldServer({ code: "PGRST202" })).toBe(true);
    expect(isOldServer({ code: "42P01" })).toBe(true);
    expect(isOldServer({ code: "42501", message: "not authorized" })).toBe(false);
    expect(isOldServer({ message: "Failed to fetch" })).toBe(false);
  });
});

describe("self heal", () => {
  it("uploads from exactly those bytes, once", async () => {
    native.files.set("/h/OLD/Top/Cars_ all/Two.SLDASM", ready(S("c"), "plain"));
    const b = await book();
    await b.heal("/h", false);
    expect(uploads()).toEqual([{ p_project_id: "ev", p_file_id: "f2", p_sha: S("c"), p_png_base64: PNG, p_kind: "plain" }]);
    expect(b.get().pictures.has("ev")).toBe(true);
    srv.tables["pm.project_cars"]![1]!.picture_sha = null;
    await b.refresh(true);
    await b.heal("/h", false);
    expect(uploads()).toHaveLength(1);
    expect(dl.asked).toEqual([]);
  });
  it("another save on the disk is not that version", async () => {
    native.files.set("/h/OLD/Top/Cars_ all/Two.SLDASM", ready(S("d")));
    await (await book()).heal("/h", true);
    expect(uploads()).toEqual([]);
  });
  it("an older picture is brought up to date from what was seen here before", async () => {
    native.cached.set(S("b"), ready(S("b")));
    await (await book()).heal(null, true);
    expect(uploads()).toMatchObject([{ p_project_id: "ic", p_sha: S("b") }]);
  });
  it("who may not edit the vault does not try", async () => {
    native.cached.set(S("b"), ready(S("b")));
    srv.answer.pdm_can_edit_in = false;
    await (await book()).heal("/h", false);
    expect(uploads()).toEqual([]);
    expect(native.calls).toEqual([]);
  });
  it("a refusal is quiet and is not tried again", async () => {
    native.cached.set(S("b"), ready(S("b")));
    srv.error.set_project_car_picture = "no";
    const b = await book();
    await b.heal(null, true);
    await b.heal(null, true);
    expect(uploads()).toHaveLength(1);
    expect(b.get().jobs.size).toBe(0);
  });
  it("leaves a picture of the newest version and a deleted file alone", async () => {
    native.cached.set(S("b"), ready(S("b"))); native.cached.set(S("c"), ready(S("c")));
    srv.tables["pm.project_cars"]![0]!.picture_sha = S("b");
    srv.tables["pdm.files"]![1]!.deleted_at = "now";
    await (await book()).heal(null, true);
    expect(uploads()).toEqual([]);
  });
  it("does nothing on an old server", async () => {
    srv.gone = true;
    await (await book()).heal("/h", true);
    expect(srv.rpcs).toEqual([]);
  });
});

describe("getting the picture", () => {
  it("uses the copy here", async () => {
    native.files.set("/h/OLD/Top/Cars_ all/Two.SLDASM", ready(S("c")));
    const b = await book();
    await b.fetch("ev", "/h");
    expect(dl.asked).toEqual([]);
    expect(uploads()).toHaveLength(1);
    expect(b.get().jobs.size).toBe(0);
  });
  it("downloads to a place of its own, says how far, and leaves nothing", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      native.files.set("*/car.sldasm", ready(S("c")));
      let end!: () => void;
      dl.run = () => new Promise((ok) => { end = () => ok({ ok: true }); });
      const b = await book();
      const p = b.fetch("ev", null);
      await vi.waitFor(() => expect(b.get().jobs.get("ev")?.phase).toBe("downloading"));
      await vi.waitFor(() => expect(dl.asked).toEqual([S("c")]));
      disk.part = 450;
      await vi.advanceTimersByTimeAsync(600);
      await vi.waitFor(() => expect(b.get().jobs.get("ev")?.done).toBe(0.45));
      end();
      await p;
      expect(uploads()).toHaveLength(1);
      expect(disk.made[0]).toMatch(/^C:\/cache\/car-pictures\//);
      expect(disk.removed).toContain(disk.made[0]);
    } finally { vi.useRealTimers(); }
  });
  it("Cancel ends it, uploads nothing and cleans up once the transfer is over", async () => {
    let end!: () => void;
    dl.run = () => new Promise((ok) => { end = () => ok({ ok: false, error: "aborted" }); });
    const b = await book();
    const p = b.fetch("ev", null);
    await vi.waitFor(() => expect(dl.asked).toHaveLength(1));
    b.get().jobs.get("ev")!.cancel();
    await p;
    expect(b.get().jobs.size).toBe(0);
    expect(uploads()).toEqual([]);
    expect(disk.removed).not.toContain(disk.made[0]);
    end();
    await vi.waitFor(() => expect(disk.removed).toContain(disk.made[0]));
  });
  it.each([
    ["the download fails", () => { dl.run = async () => ({ ok: false, error: "HTTP 503" }); }, /503/],
    ["no picture in the file", () => { native.cached.set(S("c"), { status: "none", preview: null, sha256: S("c") }); }, /saved no picture/],
    ["the server refuses", () => { native.cached.set(S("c"), ready(S("c"))); srv.error.set_project_car_picture = "this car points at another file now"; }, /another file/],
    ["a file nobody sees", () => { srv.tables["pdm.files"] = []; }, /cannot open/],
  ])("says why: %s", async (_, set, why) => {
    set();
    const b = await book();
    await b.fetch("ev", null);
    expect(b.get().jobs.get("ev")!.error).toMatch(why);
    b.get().jobs.get("ev")!.cancel();
    expect(b.get().jobs.size).toBe(0);
  });
  it("pointing elsewhere stops it and clears the picture at once", async () => {
    const b = await book();
    expect(await b.point("ic", "f2")).toBeNull();
    expect(b.get().pictures.has("ic")).toBe(false);
    expect(b.get().cars.get("ic")!.file!.name).toBe("Two.SLDASM");
    srv.error.set_project_car = "not authorized to edit org structure";
    expect(await b.point("ic", "f1")).toMatch(/not authorized/);
    expect(b.get().cars.get("ic")!.fileId).toBe("f2");
  });
  it("Undo puts the picture this window has back, or gets it again", async () => {
    const b = await book();
    const had = b.get().pictures.get("ic");
    await b.point("ic", "f2");
    await b.point("ic", "f1");
    await b.putBack("ic", "f1", S("a"), had, null);
    expect(uploads()).toMatchObject([{ p_sha: S("a"), p_png_base64: PNG }]);
    expect(b.get().pictures.has("ic")).toBe(true);
  });
});

describe("at check-in", () => {
  const go = (name = "One.SLDASM", path = "C:\\Helios\\NOW\\One.SLDASM", c: unknown = client()) => carAtCheckIn(c, "ver", path, name);
  it("uploads the new version's picture", async () => {
    native.files.set("C:/Helios/NOW/One.SLDASM", ready(S("b")));
    await go();
    expect(uploads()).toMatchObject([{ p_project_id: "ic", p_file_id: "f1", p_sha: S("b") }]);
    expect(native.calls[0]![1]).toMatchObject({ root: "C:/Helios/NOW", sha256: S("b") });
  });
  it("asks the disk nothing for a file that is no car", async () => {
    srv.tables["pdm.versions"]![0]!.file_id = "else";
    await go();
    expect(native.calls).toEqual([]);
  });
  it("asks the server nothing for a drawing or a sheet", async () => {
    await go("a.SLDDRW");
    await go("a.xlsx");
    expect(srv.reads).toEqual([]);
  });
  it("asks which files are cars once for many check-ins", async () => {
    const c = client();
    srv.tables["pm.project_cars"] = [];
    for (let i = 0; i < 5; i++) await go("One.SLDASM", "/h/NOW/One.SLDASM", c);
    expect(srv.reads).toHaveLength(1);
  });
  it("saved again meanwhile: nothing", async () => {
    native.files.set("C:/Helios/NOW/One.SLDASM", ready(S("9")));
    await go();
    expect(uploads()).toEqual([]);
  });
  it.each([
    ["an old server", () => { srv.gone = true; }], ["no network", () => { srv.down = true; }],
    ["an unreadable file", () => {}], ["a refusal", () => { native.files.set("C:/Helios/NOW/One.SLDASM", ready(S("b"))); srv.error.set_project_car_picture = "no"; }],
  ])("never fails: %s", async (_, set) => {
    set();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(go()).resolves.toBeUndefined();
  });
  it("never fails with a client that cannot", async () => {
    await expect(go("One.SLDASM", "/x/One.SLDASM", {})).resolves.toBeUndefined();
    await expect(go("One.SLDASM", "/x/One.SLDASM", null)).resolves.toBeUndefined();
  });
});

describe("small things", () => {
  it("reads a PNG's size", () => {
    expect(pngSize(PNG)).toEqual({ width: 40, height: 30 });
    expect(pngSize(btoa("<svg xmlns='http://www.w3.org/2000/svg'>"))).toBeNull();
    expect(pngSize("%%")).toBeNull();
  });
  it("sends what fits as it is", async () => {
    expect(await fitPicture(`data:image/png;base64,${PNG}`)).toBe(PNG);
    expect(MAX_B64).toBe(Math.ceil((400 * 1024) / 3) * 4);
  });
  it("a folder that cannot be followed is no path", async () => {
    const f: CarFile = { id: "x", name: "a.sldasm", vaultId: "v2", vault: "OLD", folderId: "nope", deleted: false, sha: S("a"), num: 1, size: 1 };
    expect(await pathOf(client(), "/h", f)).toBeNull();
    expect(await pathOf(client(), "/h/", { ...f, folderId: null })).toBe("/h/OLD/a.sldasm");
    expect(await pathOf(client(), null, f)).toBeNull();
  });
  it("finds in every vault, assemblies first, the largest first", async () => {
    srv.tables["pdm.files"]!.push(file("p", "Two bracket.sldprt", S("e"), 1, "v1"));
    const c = await readAssemblies(client());
    expect(c.all.map((x) => [x.name, x.vault, x.where])).toEqual([["One.SLDASM", "NOW", ""], ["Two.SLDASM", "OLD", "Top / Cars: all"]]);
    const parts = await readParts(client(), "two", c);
    expect(parts.map((x) => x.name)).toEqual(["Two bracket.sldprt"]);
    expect(await readParts(client(), "t", c)).toEqual([]);
    expect(rankChoices([...parts, ...c.all], "two").map((x) => x.id)).toEqual(["f2", "p"]);
    expect(rankChoices(c.all, "old cars").map((x) => x.id)).toEqual(["f2"]);
    expect(rankChoices([{ ...c.all[0]!, size: 1 }, { ...c.all[1]!, size: 9 }], "").map((x) => x.id)).toEqual(["f2", "f1"]);
  });
});
