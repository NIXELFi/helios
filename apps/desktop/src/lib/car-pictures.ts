import { invoke } from "@tauri-apps/api/core";
import { appCacheDir } from "@tauri-apps/api/path";
import { mkdir, readDir, remove, stat } from "@tauri-apps/plugin-fs";
import { localDestPathStrict } from "../modules/vault/data/folder-paths";
import { fetchAllRows } from "../modules/vault/data/paginate";
import { downloadVersionOnce } from "../modules/vault/data/useDownloadVersion";
import { rootFor, type PartPreview } from "../modules/vault/data/usePartPreview";
import { sanitizeVaultName } from "../modules/vault/data/useVaultFolder";
import type { Folder } from "../modules/vault/data/types";

/**
 * The real cars in Admin: which vault file a car is (pm.project_cars) and one
 * picture of it, kept on the server so everyone sees it. Nothing here cuts a
 * picture on the server: those files are too large, or in an archived vault. A
 * computer with the bytes of the newest version cuts what SolidWorks saved in
 * them and uploads that once: who points at the file, who checks it in, or the
 * next computer that has it.
 *
 * A server without the table is not an error: `supported` is false and the
 * bundled drawings stay.
 */

// Whatever useSupabaseClient() returns; its type is not in this package's tree.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

export interface CarFile {
  id: string;
  name: string;
  vaultId: string;
  vault: string | null;
  folderId: string | null;
  deleted: boolean;
  sha: string | null;
  num: number | null;
  size: number;
}
export interface Car {
  projectId: string;
  /** Null: the drawing. */
  fileId: string | null;
  /** Null: not read, or in a vault this person cannot open. */
  file: CarFile | null;
  pictureSha: string | null;
}
export interface CarPicture { url: string; width: number; height: number; kind: "cutout" | "plain" }
export type JobPhase = "looking" | "downloading" | "saving";
export interface CarJob { phase: JobPhase; /** 0 to 1 while downloading. */ done: number | null; error: string | null; cancel: () => void }
export interface CarsState {
  /** Null until the server was asked. False: it has no such table. */
  supported: boolean | null;
  /** The first answer is here, whatever it was: before it nothing is drawn, so nothing is swapped. */
  settled: boolean;
  cars: ReadonlyMap<string, Car>;
  /** By project. */
  pictures: ReadonlyMap<string, CarPicture>;
  jobs: ReadonlyMap<string, CarJob>;
}

const EXT = /\.sld(asm|prt)$/i;
export const canBeCar = (name: string): boolean => EXT.test(name);
/** 400 KB of PNG, as base64. The server refuses more. */
export const MAX_B64 = 546_136;
const ANSWER_MS = 10_000;
const RECENT_MS = 5 * 60_000;

type Failed = { code?: string; message?: string } | null | undefined;
/** The server is from before this. */
export const isOldServer = (e: Failed): boolean =>
  !!e && (/^(PGRST20[25]|PGRST106|42P01|42883)$/.test(e.code ?? "") || /schema cache|schema must be one of/i.test(e.message ?? ""));
const wordsOf = (e: unknown): string => (e instanceof Error ? e.message : typeof e === "string" ? e : ((e as Failed)?.message ?? "Something went wrong."));

function within<T>(p: PromiseLike<T>, ms: number): Promise<T> {
  return new Promise((ok, no) => {
    const t = setTimeout(() => no(new Error("The server did not answer.")), ms);
    Promise.resolve(p).then((v) => { clearTimeout(t); ok(v); }, (e) => { clearTimeout(t); no(e as Error); });
  });
}
async function rows<T>(q: PromiseLike<{ data: unknown; error: Failed }>): Promise<T[]> {
  const { data, error } = await within(q, ANSWER_MS);
  if (error) throw Object.assign(new Error(error.message ?? "failed"), { code: error.code });
  return (data as T[] | null) ?? [];
}

/* ---------- pictures ---------- */

/** Width and height out of a PNG's own head. Null when it is none. */
export function pngSize(b64: string): { width: number; height: number } | null {
  try {
    const s = atob(b64.slice(0, 32));
    if (s.length < 24 || s.slice(1, 4) !== "PNG") return null;
    const at = (i: number) => ((s.charCodeAt(i) << 24) | (s.charCodeAt(i + 1) << 16) | (s.charCodeAt(i + 2) << 8) | s.charCodeAt(i + 3)) >>> 0;
    const width = at(16), height = at(20);
    return width > 0 && height > 0 ? { width, height } : null;
  } catch {
    return null;
  }
}
const b64Of = (url: string): string => url.slice(url.indexOf(",") + 1);

async function decoded(url: string): Promise<boolean> {
  if (typeof Image === "undefined") return true;
  const img = new Image();
  img.src = url;
  if (typeof img.decode !== "function") return true;
  return img.decode().then(() => true, () => false);
}

/** Under the server's limit; a picture with more in it is made smaller. */
export async function fitPicture(url: string): Promise<string> {
  const whole = b64Of(url);
  if (whole.length <= MAX_B64) return whole;
  const img = new Image();
  img.src = url;
  await img.decode();
  for (const k of [0.8, 0.65, 0.5, 0.35]) {
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(img.naturalWidth * k));
    c.height = Math.max(1, Math.round(img.naturalHeight * k));
    const g = c.getContext("2d");
    if (!g) break;
    g.imageSmoothingQuality = "high";
    g.drawImage(img, 0, 0, c.width, c.height);
    const out = b64Of(c.toDataURL("image/png"));
    if (out.length <= MAX_B64) return out;
  }
  throw new Error("The picture in the file is too large to keep.");
}

interface Reply { status: "ready" | "none"; preview: PartPreview | null; sha256: string | null }
/** null: these bytes are not here. "none": they are, and hold no picture. */
type Cut = PartPreview | "none" | null;
const cutOf = (r: Reply | null, sha: string): Cut =>
  !r || (r.sha256 && r.sha256.toLowerCase() !== sha) ? null : r.status === "ready" && r.preview ? r.preview : r.status === "none" ? "none" : null;

/** The picture in the file at `path`, if its bytes are exactly `sha`. */
async function cutFrom(root: string, path: string, sha: string): Promise<Cut> {
  return cutOf(await invoke<Reply | null>("part_preview", { root: rootFor(root, path), path, sha256: sha, size: "full" }), sha);
}

/** Where this computer keeps the file, or null. Asks for its folders one by one: there are a handful. */
export async function pathOf(client: Client, root: string | null, f: CarFile): Promise<string | null> {
  if (!root || !f.vault) return null;
  const chain: Folder[] = [];
  for (let id = f.folderId; id; id = chain[chain.length - 1]!.parent_id) {
    if (chain.length > 60) return null;
    const [row] = await rows<Folder>(client.from("folders").select("id,vault_id,parent_id,name").eq("id", id));
    if (!row) return null;
    chain.push(row);
  }
  return localDestPathStrict(`${root.replace(/\/+$/, "")}/${sanitizeVaultName(f.vault)}`, f.folderId, f.name, chain);
}

/** Without downloading: what this computer cut from these bytes before, or its own copy of the file. */
async function cutHere(client: Client, root: string | null, f: CarFile, sha: string): Promise<Cut> {
  try {
    const seen = cutOf(await invoke<Reply | null>("cached_part_preview", { sha256: sha, size: "full" }), sha);
    if (seen) return seen;
  } catch { /* not here */ }
  try {
    const path = await pathOf(client, root, f);
    if (!path) return null;
    return await cutFrom(root!, path, sha);
  } catch {
    return null;
  }
}

/** The whole file once, to a place of its own, only to cut its picture. Nothing of it stays. */
let downloads = 0;
async function cutDownloaded(client: Client, f: CarFile, sha: string, onProgress: (done: number) => void, signal: AbortSignal): Promise<Cut> {
  const base = `${(await appCacheDir()).replace(/\\/g, "/").replace(/\/+$/, "")}/car-pictures`;
  const dir = `${base}/${crypto.randomUUID()}`;
  // What a window that was closed half way left behind.
  if (downloads++ === 0) await remove(base, { recursive: true }).catch(() => {});
  await mkdir(dir, { recursive: true });
  const path = `${dir}/car${f.name.slice(f.name.lastIndexOf(".")).toLowerCase()}`;
  // The download says nothing on its way; the part it writes does.
  const look = setInterval(() => void (async () => {
    const part = (await readDir(dir)).find((e) => e.name.endsWith(".part"));
    if (part && f.size > 0 && !signal.aborted) onProgress(Math.min(1, (await stat(`${dir}/${part.name}`)).size / f.size));
  })().catch(() => {}), 500);
  const clean = () => remove(dir, { recursive: true }).catch(() => {}).finally(() => { downloads--; });
  const got = downloadVersionOnce(client, sha, path, { signal });
  const stopped = new Promise<"stopped">((ok) => signal.addEventListener("abort", () => ok("stopped"), { once: true }));
  try {
    const r = await Promise.race([got, stopped]);
    if (r === "stopped" || signal.aborted) {
      // What is under way runs out by itself and is thrown away.
      void got.catch(() => {}).then(clean);
      return null;
    }
    if (!r.ok) throw new Error(r.error);
    return await cutFrom(dir, path, sha);
  } finally {
    clearInterval(look);
    if (!signal.aborted) void clean();
  }
}

async function upload(client: Client, projectId: string, fileId: string, sha: string, p: { url: string; kind: string }): Promise<boolean> {
  const png = await fitPicture(p.url);
  const { data, error } = await within<{ data: unknown; error: Failed }>(
    client.schema("pm").rpc("set_project_car_picture", { p_project_id: projectId, p_file_id: fileId, p_sha: sha, p_png_base64: png, p_kind: p.kind === "plain" ? "plain" : "cutout" }), 60_000);
  if (error) throw Object.assign(new Error(error.message ?? "failed"), { code: error.code });
  return data !== false;
}

/* ---------- the book ---------- */

interface CarRow { project_id: string; file_id: string | null; picture_sha: string | null; updated_at: string }
interface FileRow { id: string; name: string; vault_id: string; folder_id: string | null; deleted_at: string | null; latest: { sha256: string; version_num: number; size_bytes: number } | null }
const FILE = "id,name,vault_id,folder_id,deleted_at,latest:versions!files_latest_version_fk(sha256,version_num,size_bytes)";
const toFile = (f: FileRow, vaults: ReadonlyMap<string, string>): CarFile => ({
  id: f.id, name: f.name, vaultId: f.vault_id, vault: vaults.get(f.vault_id) ?? null, folderId: f.folder_id, deleted: !!f.deleted_at,
  sha: f.latest?.sha256?.toLowerCase() ?? null, num: f.latest?.version_num ?? null, size: f.latest?.size_bytes ?? 0,
});

const START: CarsState = { supported: null, settled: false, cars: new Map(), pictures: new Map(), jobs: new Map() };
const KEEP = 24;

/** One per client: what is known of the cars, and what is being done about them. */
export class CarBook {
  private state: CarsState = START;
  private subs = new Set<() => void>();
  private uid: string | null = null;
  /** By version and moment, so a picture made again is read again. */
  private seen = new Map<string, CarPicture>();
  private turn = 0;
  private asking: { n: number; pictures: boolean; p: Promise<void> } | null = null;
  private askedAt = 0;
  private tried = new Set<string>();
  private healing = false;

  constructor(private client: Client) {}

  get = (): CarsState => this.state;
  subscribe = (cb: () => void): (() => void) => {
    this.subs.add(cb);
    return () => void this.subs.delete(cb);
  };
  private set(next: Partial<CarsState>) {
    this.state = { ...this.state, ...next };
    for (const f of [...this.subs]) f();
  }

  /** Another person signed in: nothing of the last one stays. */
  forUser(uid: string | null): void {
    if (uid === this.uid) return;
    this.uid = uid;
    this.turn++;
    this.asking = null;
    this.askedAt = 0;
    this.seen.clear();
    this.tried.clear();
    for (const j of this.state.jobs.values()) j.cancel();
    this.set(START);
  }

  /** Reads the cars; with `pictures`, those pictures this window does not have. Never throws. */
  refresh = (pictures: boolean): Promise<void> => {
    if (this.asking && (this.asking.pictures || !pictures)) return this.asking.p;
    const n = ++this.turn;
    const p = this.read(n, pictures).finally(() => {
      if (this.asking?.n === n) this.asking = null;
    });
    this.asking = { n, pictures, p };
    return p;
  };
  /** For whoever only wants to know now and then. */
  refreshIfOld = (ms: number): Promise<void> => (Date.now() - this.askedAt > ms ? this.refresh(false) : Promise.resolve());

  private async read(n: number, pictures: boolean): Promise<void> {
    this.askedAt = Date.now();
    try {
      const list = await rows<CarRow>(this.client.schema("pm").from("project_cars").select("project_id,file_id,picture_sha,updated_at"));
      const ids = [...new Set(list.flatMap((r) => (r.file_id ? [r.file_id] : [])))];
      // No file to see is not no picture: the car is for everyone, the vault may not be.
      const [files, vaults] = ids.length ? await Promise.all([
        rows<FileRow>(this.client.from("files").select(FILE).in("id", ids)).catch(() => null),
        rows<{ id: string; name: string }>(this.client.from("vaults").select("id,name")).catch(() => []),
      ]) : [[], []];
      const names = new Map(vaults.map((v) => [v.id, v.name]));
      const byId = new Map((files ?? []).map((f) => [f.id, toFile(f, names)]));
      const old = this.state.cars;
      const cars = new Map<string, Car>(list.map((r) => [r.project_id, {
        projectId: r.project_id, fileId: r.file_id, pictureSha: r.file_id ? r.picture_sha : null,
        file: r.file_id ? (byId.get(r.file_id) ?? (files === null && old.get(r.project_id)?.fileId === r.file_id ? old.get(r.project_id)!.file : null)) : null,
      }]));
      const keyOf = (r: CarRow) => `${r.picture_sha}|${r.updated_at}`;
      const drawn = list.filter((r) => r.file_id && r.picture_sha);
      const missing = pictures ? drawn.filter((r) => !this.seen.has(keyOf(r))) : [];
      if (missing.length) {
        const got = await rows<CarRow & { picture: string | null; picture_kind: string }>(
          this.client.schema("pm").from("project_cars").select("project_id,file_id,picture_sha,updated_at,picture,picture_kind").in("project_id", missing.map((r) => r.project_id)));
        for (const r of got) {
          const size = r.picture ? pngSize(r.picture) : null;
          if (!r.picture || !size) continue;
          const url = `data:image/png;base64,${r.picture}`;
          // Decoded before it is shown, so it arrives whole.
          if (await decoded(url)) this.seen.set(keyOf(r), { url, ...size, kind: r.picture_kind === "plain" ? "plain" : "cutout" });
        }
        while (this.seen.size > KEEP) this.seen.delete(this.seen.keys().next().value as string);
      }
      if (n !== this.turn) return;
      const shown = new Map<string, CarPicture>();
      for (const r of drawn) {
        const p = this.seen.get(keyOf(r)) ?? (old.get(r.project_id)?.fileId === r.file_id ? this.state.pictures.get(r.project_id) : undefined);
        if (p) shown.set(r.project_id, p);
      }
      this.set({ supported: true, cars, pictures: shown, settled: this.state.settled || pictures });
    } catch (e) {
      if (n !== this.turn) return;
      // Not reached: what was drawn stays drawn.
      if (isOldServer(e as Failed)) this.set({ ...START, supported: false, settled: true, jobs: this.state.jobs });
      else this.set({ settled: this.state.settled || pictures });
    }
  }

  /** The row as the server has it this moment. Throws when it could not be read. */
  look = async (projectId: string): Promise<{ file_id: string | null }> =>
    (await rows<{ file_id: string | null }>(this.client.schema("pm").from("project_cars").select("file_id").eq("project_id", projectId)))[0] ?? { file_id: null };

  /** Null when it was done, else what the server said. */
  point = async (projectId: string, fileId: string | null): Promise<string | null> => {
    try {
      const { error } = await within<{ error: Failed }>(this.client.schema("pm").rpc("set_project_car", { p_project_id: projectId, p_file_id: fileId }), 30_000);
      if (error) return error.message ?? "Something went wrong.";
    } catch (e) {
      return wordsOf(e);
    }
    this.state.jobs.get(projectId)?.cancel();
    recentAt.delete(this.client);
    const cars = new Map(this.state.cars);
    const was = cars.get(projectId);
    if (was?.fileId !== fileId) {
      cars.set(projectId, { projectId, fileId, file: null, pictureSha: null });
      const pictures = new Map(this.state.pictures);
      pictures.delete(projectId);
      this.set({ cars, pictures });
    }
    // One under way may have read the row before this.
    this.asking = null;
    await this.refresh(true);
    return null;
  };

  private setJob(projectId: string, j: CarJob | null) {
    const jobs = new Map(this.state.jobs);
    if (j) jobs.set(projectId, j);
    else jobs.delete(projectId);
    this.set({ jobs });
  }

  /** Gets the picture of the newest version, downloading it when it is not here. Says how far it is in `jobs`. */
  fetch = async (projectId: string, root: string | null): Promise<void> => {
    this.state.jobs.get(projectId)?.cancel();
    const abort = new AbortController();
    const uid = this.uid;
    const job: CarJob = { phase: "looking", done: null, error: null, cancel: () => { abort.abort(); if (mine()) this.setJob(projectId, null); } };
    const mine = () => this.state.jobs.get(projectId)?.cancel === job.cancel;
    const say = (p: Partial<CarJob>) => { if (mine() && !abort.signal.aborted) this.setJob(projectId, { ...this.state.jobs.get(projectId)!, ...p }); };
    this.setJob(projectId, job);
    try {
      const f = this.state.cars.get(projectId)?.file;
      if (!f) throw new Error("The file could not be read. It may be in a vault you cannot open.");
      const sha = f.sha;
      if (!sha) throw new Error("The file has no version yet. Check it in first.");
      let cut = await cutHere(this.client, root, f, sha);
      if (cut === null && !abort.signal.aborted) {
        say({ phase: "downloading", done: 0 });
        cut = await cutDownloaded(this.client, f, sha, (done) => say({ done }), abort.signal);
      }
      if (abort.signal.aborted) return;
      if (cut === null) throw new Error("The downloaded file could not be read.");
      if (cut === "none") throw new Error("SOLIDWORKS saved no picture in this file. Open it, save it and check it in.");
      say({ phase: "saving", done: null });
      await upload(this.client, projectId, f.id, sha, cut);
      if (abort.signal.aborted || uid !== this.uid) return;
      this.asking = null;
      await this.refresh(true);
      if (mine()) this.setJob(projectId, null);
    } catch (e) {
      say({ error: wordsOf(e), done: null });
    }
  };

  /** After Undo: the picture this window still has of the file that came back. */
  putBack = async (projectId: string, fileId: string, sha: string | null, p: CarPicture | undefined, root: string | null): Promise<void> => {
    try {
      if (!p || !sha) throw new Error("none kept");
      await upload(this.client, projectId, fileId, sha, p);
      this.asking = null;
      await this.refresh(true);
    } catch {
      await this.fetch(projectId, root);
    }
  };

  /**
   * A car without the picture of its newest version, and this computer has
   * exactly that version: it uploads it. One try per version and session, and
   * never a download.
   */
  heal = async (root: string | null, manages: boolean): Promise<void> => {
    if (this.healing || !this.state.supported) return;
    this.healing = true;
    const uid = this.uid;
    try {
      for (const car of [...this.state.cars.values()]) {
        const f = car.file;
        if (!f || f.deleted || !f.sha || f.sha === car.pictureSha || this.state.jobs.has(car.projectId)) continue;
        const key = `${car.projectId}|${f.sha}`;
        if (this.tried.has(key)) continue;
        this.tried.add(key);
        try {
          if (!manages && (await within<{ data: unknown }>(this.client.rpc("pdm_can_edit_in", { p_vault_id: f.vaultId }), ANSWER_MS)).data !== true) continue;
          const cut = await cutHere(this.client, root, f, f.sha);
          if (!cut || cut === "none" || uid !== this.uid) continue;
          if (await upload(this.client, car.projectId, f.id, f.sha, cut)) await this.refresh(this.state.settled);
        } catch { /* the next computer, or the next session */ }
        if (uid !== this.uid) return;
      }
    } finally {
      this.healing = false;
    }
  };

  /** After a check-in here uploaded one. */
  changed(): void {
    if (this.askedAt) void this.refresh(this.state.settled);
  }
}

const books = new WeakMap<object, CarBook>();
export function carBook(client: Client): CarBook {
  let b = books.get(client);
  if (!b) books.set(client, (b = new CarBook(client)));
  return b;
}

/* ---------- check-in ---------- */

/** Which files are cars, as this computer knew it a few minutes ago: a check-in asks nothing more for a file that is none. */
const recentAt = new WeakMap<object, { at: number; cars: { project_id: string; file_id: string }[] }>();

/**
 * The person checking in has the bytes of the new version: if it is a car, its
 * picture goes up with them. Best effort, after the check-in is done: it never
 * fails one and never delays one.
 */
export async function carAtCheckIn(client: Client, versionId: string, localPath: string, fileName: string): Promise<void> {
  try {
    if (!canBeCar(fileName) || typeof client?.schema !== "function") return;
    let known = recentAt.get(client);
    if (!known || Date.now() - known.at > RECENT_MS) {
      known = { at: Date.now(), cars: [] };
      try {
        known.cars = (await rows<{ project_id: string; file_id: string | null }>(client.schema("pm").from("project_cars").select("project_id,file_id").not("file_id", "is", null))) as typeof known.cars;
      } catch (e) {
        if (!isOldServer(e as Failed)) return; // not reached: asked again at the next one
      }
      recentAt.set(client, known);
    }
    if (!known.cars.length) return;
    const [v] = await rows<{ file_id: string; sha256: string }>(client.from("versions").select("file_id,sha256").eq("id", versionId));
    const mine = known.cars.filter((c) => c.file_id === v?.file_id);
    if (!v || !mine.length) return;
    const sha = v.sha256.toLowerCase();
    const path = localPath.replace(/\\/g, "/");
    const cut = await cutFrom(path.slice(0, path.lastIndexOf("/")), path, sha);
    if (!cut || cut === "none") return;
    for (const c of mine) await upload(client, c.project_id, v.file_id, sha, cut).catch(() => false);
    books.get(client)?.changed();
  } catch (e) {
    console.warn("[vault] the picture of the car was not updated (non-fatal):", e);
  }
}

/* ---------- choosing ---------- */

export interface Choice { id: string; name: string; vault: string; where: string; num: number | null; size: number; asm: boolean }
export interface Choices { all: Choice[]; folders: Folder[]; vaults: ReadonlyMap<string, string> }

function whereText(folderId: string | null, byId: ReadonlyMap<string, Folder>): string {
  const out: string[] = [];
  for (let f = folderId ? byId.get(folderId) : undefined, i = 0; f && i < 60; f = f.parent_id ? byId.get(f.parent_id) : undefined, i++) out.unshift(f.name);
  return out.join(" / ");
}
const toChoices = (files: FileRow[], folders: Folder[], vaults: ReadonlyMap<string, string>): Choice[] => {
  const byId = new Map(folders.map((f) => [f.id, f]));
  return files.map((f) => ({ id: f.id, name: f.name, vault: vaults.get(f.vault_id) ?? "", where: whereText(f.folder_id, byId), num: f.latest?.version_num ?? null, size: f.latest?.size_bytes ?? 0, asm: /\.sldasm$/i.test(f.name) }));
};

/** Every assembly of every vault this person can open, archived ones too. Throws. */
export async function readAssemblies(client: Client): Promise<Choices> {
  const page = async <T,>(q: () => unknown): Promise<T[]> => {
    const { rows: r, error } = await fetchAllRows<T>(q);
    if (error) throw error;
    return r;
  };
  const [files, folders, vaults] = await Promise.all([
    page<FileRow>(() => client.from("files").select(FILE).ilike("name", "%.sldasm").is("deleted_at", null).not("published_at", "is", null).order("id", { ascending: true })),
    page<Folder>(() => client.from("folders").select("id,vault_id,parent_id,name").is("deleted_at", null).order("id", { ascending: true })),
    rows<{ id: string; name: string }>(client.from("vaults").select("id,name")),
  ]);
  const names = new Map(vaults.map((v) => [v.id, v.name]));
  return { all: toChoices(files, folders, names), folders, vaults: names };
}

/** Parts are thousands: only those that are called like it. Throws. */
export async function readParts(client: Client, words: string, c: Choices): Promise<Choice[]> {
  const like = words.trim().replace(/[\\%_]/g, "\\$&");
  if (like.length < 2) return [];
  return toChoices(await rows<FileRow>(client.from("files").select(FILE).ilike("name", `%${like}%.sldprt`).is("deleted_at", null).not("published_at", "is", null).limit(60)), c.folders, c.vaults);
}

/** Assemblies first; whole cars are the largest. Every word has to be in the name, the folder or the vault. Pure. */
export function rankChoices(list: readonly Choice[], words: string): Choice[] {
  const ws = words.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hit = list.filter((c) => {
    const hay = `${c.name} ${c.where} ${c.vault}`.toLowerCase();
    return ws.every((w) => hay.includes(w));
  });
  return hit.sort((a, b) => Number(b.asm) - Number(a.asm) || b.size - a.size || a.name.localeCompare(b.name));
}
