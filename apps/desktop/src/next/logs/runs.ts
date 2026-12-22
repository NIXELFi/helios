/* Opening, dropping and removing runs. */
import { appCacheDir, join } from "@tauri-apps/api/path";
import { open as openFileDialog } from "@tauri-apps/plugin-dialog";
import { mkdir, remove, writeFile } from "@tauri-apps/plugin-fs";
import { logs, type OpenFailure } from "../../lib/logs/logs-store";
import { did, showOpened } from "./model";
import { notes } from "./note";
import { openBundles } from "./exports";

const base = (p: string) => p.split(/[\\/]/).pop() ?? p;

/** What to do about a file that is not a log Helios reads. */
export function refusal(path: string, reason: string): { name: string; words: string; link: boolean } {
  const name = base(path);
  const low = name.toLowerCase();
  if (/\.(llgx|llg)$/.test(low)) return { name, words: "is Link's own file. In PCLink use Export to CSV, then open that.", link: true };
  if (/\.(ld|ldx)$/.test(low)) return { name, words: "is MoTeC's own file. In i2 use Export to CSV, then open that.", link: true };
  if (/no such file|os error 2\b|not found|cannot find/i.test(reason)) return { name, words: "is not there any more.", link: false };
  if (/unsupported extension/i.test(reason)) return { name, words: "is not a CSV log.", link: false };
  return { name, words: `could not be read. ${reason.replace(/[^\x20-\x7e]/g, "").slice(0, 140)}`, link: false };
}

export async function openLog(): Promise<void> {
  let got: string | string[] | null;
  try {
    got = await openFileDialog({ multiple: true, filters: [{ name: "Logs", extensions: ["csv", "helios"] }] });
  } catch (e) {
    return notes.error(`The file window did not open. ${String(e).slice(0, 120)}`);
  }
  if (!got) return;
  await openPaths(Array.isArray(got) ? got : [got]);
}

export async function openPaths(paths: readonly string[]): Promise<OpenFailure[]> {
  const bundles = paths.filter((p) => /\.helios$/i.test(p));
  const data = paths.filter((p) => !/\.helios$/i.test(p));
  if (bundles.length) await openBundles(bundles);
  if (!data.length) return [];
  const { opened, failures } = await logs.add(data);
  showOpened(opened);
  return failures;
}

const hash = (b: Uint8Array): string => {
  let h1 = 0x811c9dc5, h2 = 5381;
  for (let i = 0; i < b.length; i++) {
    h1 = Math.imul(h1 ^ b[i]!, 16777619) >>> 0;
    h2 = (Math.imul(h2, 33) + b[i]!) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
};

/** Copies of dropped files are read once and never listed again, so those of an earlier launch go. Only our own cache folder. */
let swept = false;
async function sweepDropped(dir: string): Promise<void> {
  if (swept) return;
  swept = true;
  try { await remove(dir, { recursive: true }); } catch { /* nothing there yet */ }
}

/** A dropped file comes without its folder. A copy is read, and it says so. */
export async function dropFiles(items: DataTransfer): Promise<void> {
  const entries = [...items.items].map((i) => (i.kind === "file" ? i.webkitGetAsEntry?.() : null));
  if (entries.some((e) => e?.isDirectory)) return notes.error("That is a folder. Drop the CSV files in it.");
  const files = [...items.files];
  if (!files.length) return;
  const bundles = files.filter((f) => /\.helios$/i.test(f.name));
  for (const f of bundles) {
    const { parseBundle } = await import("../../lib/workspace-bundle");
    const r = parseBundle(await f.text());
    if (r.ok) (await import("./exports")).takeIn(r.bundle.workspaces);
    else notes.error(`${f.name}: ${r.reason}`);
  }
  const csv = files.filter((f) => /\.csv$/i.test(f.name));
  const other = files.filter((f) => !/\.(csv|helios)$/i.test(f.name));
  const paths: string[] = [];
  try {
    const dir = csv.length ? await join(await appCacheDir(), "logs-dropped") : "";
    if (dir) await sweepDropped(dir);
    for (const f of csv) {
      const bytes = new Uint8Array(await f.arrayBuffer());
      const d = await join(dir, hash(bytes));
      await mkdir(d, { recursive: true });
      const p = await join(d, f.name);
      await writeFile(p, bytes);
      paths.push(p);
    }
  } catch (e) {
    notes.error(`The dropped file could not be read here. Use Open a log. ${(e instanceof Error ? e.message : String(e)).slice(0, 120)}`);
  }
  if (other.length) logs.store.setState({ failures: other.map((f) => ({ path: f.name, reason: "unsupported extension" })) });
  if (paths.length) {
    const { opened } = await logs.add(paths, { remember: false, labels: paths.map((p) => base(p).replace(/\.csv$/i, "")) });
    if (other.length) logs.store.setState({ failures: [...logs.get().failures, ...other.map((f) => ({ path: f.name, reason: "unsupported extension" }))] });
    showOpened(opened);
    if (opened.length) notes.say(`${opened.length === 1 ? "A copy was read" : "Copies were read"}. Open from the folder to keep ${opened.length === 1 ? "it" : "them"} in this list.`);
  }
}

/** Nothing on disk changes, so nothing is asked. */
export function removeRun(id: string): void {
  const s = logs.get();
  const label = s.sessions.find((x) => x.id === id)?.label ?? s.runs.find((r) => r.id === id)?.label ?? "The run";
  const back = logs.remove(id);
  did(`${label} taken off the list. The file stays where it is.`, back);
}

/** A run whose file moved: point at it again. */
export async function findRun(id: string): Promise<void> {
  const r = logs.get().runs.find((x) => x.id === id);
  if (!r) return;
  const got = await openFileDialog({ multiple: false, filters: [{ name: "Logs", extensions: ["csv"] }] });
  if (typeof got !== "string") return;
  const { opened } = await logs.add([got]);
  showOpened(opened);
  // The same file again is the same run.
  if (opened.length && !opened.some((s) => s.id === id)) logs.remove(id);
}

/** One that is remembered but was not read yet. */
export async function loadRun(id: string): Promise<void> {
  if (await logs.load(id)) showOpened(logs.get().sessions.filter((x) => x.id === id));
}
