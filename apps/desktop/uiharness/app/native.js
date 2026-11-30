// Tauri lookalike: an in-memory disk, the event bus, and every command the app invokes.
import { opt } from "./query.js";
import { db } from "./backend.js";
import { net, matches } from "./net-state.js";
import { misses } from "./net.js";
import * as vault from "./seed/vault.js";
import { notes } from "./seed/notes.js";
import { buildEnvelope, logHead, RUNS } from "./seed/logs.js";
import { people, iso } from "./seed/org.js";
import { contentFor, shaIn, hex } from "./content.js";
import { preview, seenBefore } from "./previews.js";
import { reply as meshReply } from "./partmesh.js";
import IMG from "./parts/upright.webp?url";
import sweep from "./seed/sweep.json";
import sdm26 from "../../src/modules/cfd/editor/templates/sdm26.json";

// ---- callbacks, channels, events
let cbId = 1, rid = 1; const cbs = new Map(), listeners = new Map();
export function emit(event, payload) { for (const [id, l] of listeners) if (l.event === event) cbs.get(l.handler)?.({ event, id, payload }); }
const chan = () => { let index = 0; return (c, message) => cbs.get(c?.id ?? Number(String(c).replace("__CHANNEL__:", "")))?.({ index: index++, message }); };

// ---- disk. key = absolute path, or "@<baseDir>/<relative>"
const disk = new Map(), dirs = new Set(), watchers = new Map(); let kids = null;
const key = (p, o) => (o?.baseDir ? `@${o.baseDir}/` : "") + decodeURIComponent(String(p)).replace(/\\/g, "/").replace(/\/+$/, "");
const addDirs = (k) => { for (let i = k.lastIndexOf("/"); i > 0; i = k.lastIndexOf("/", i - 1)) dirs.add(k.slice(0, i)); };
export const setFile = (k, f) => { disk.set(k, { readonly: false, mtime: Date.now(), ...f }); addDirs(k); kids = null; };
const ROOT = vault.ROOT, vaultName = (id) => vault.vaults.find((v) => v.id === id)?.name ?? "SDM27";
for (const d of vault.disk) setFile(`${ROOT}/${vaultName(d.vault)}/${d.path}`, { sha: d.sha, size: d.size, readonly: d.readonly, mtime: d.mtime });
for (const v of vault.vaults) { if (opt.state !== "missing" && opt.state !== "nofolder" && !v.archived) { dirs.add(`${ROOT}/${v.name}`); addDirs(`${ROOT}/${v.name}/x`); } const text = JSON.stringify(vault.ledger(v.id)); for (const b of [15, 16, 13]) setFile(`@${b}/sync-ledgers/sync-ledger-${v.id}.json`, { text, size: text.length }); }
for (const [p, text] of Object.entries(notes)) setFile("/Users/maya/Amethyst/" + p, { text, size: text.length, mtime: Date.now() - 864e5 * (p.length % 20) });
setFile("/Users/maya/Amethyst/attachments/upright-section.webp", { url: IMG, size: 60000 });
for (const p of RUNS) setFile(p, { text: "Time,Engine RPM\n", size: 4.1e6 });
if (["nofolder", "missing"].includes(opt.state)) { for (const k of [...disk.keys()]) if (k.startsWith(ROOT)) disk.delete(k); for (const d of [...dirs]) if (d.startsWith(ROOT)) dirs.delete(d); kids = null; }
const sw = new Map(); // rel path key -> { dirty: true | false | null }  (null = SolidWorks has it open and Helios cannot tell)
for (const p of vault.openInSw) sw.set(`${ROOT}/SDM27/${p}`, { dirty: null });
const enoent = (k) => { throw `failed to open file at path: ${k} with error: No such file or directory (os error 2)`; };
const get = (k) => disk.get(k) ?? enoent(k);
const bytesOf = (f) => (f.text !== undefined ? new TextEncoder().encode(f.text) : f.bytes ?? contentFor(f.sha));
const children = (d) => { if (!kids) { kids = new Map(); const put = (k, isDir) => { const i = k.lastIndexOf("/"); if (i < 0) return; const p = k.slice(0, i); (kids.get(p) ?? kids.set(p, new Map()).get(p)).set(k.slice(i + 1), isDir); }; for (const k of disk.keys()) put(k, false); for (const k of dirs) put(k, true); } return [...(kids.get(d) ?? [])]; };
const touched = (k) => { kids = null; for (const w of watchers.values()) if (w.paths.some((p) => k.startsWith(p))) w.send(w.onEvent, { type: { modify: { kind: "any" } }, paths: [k], attrs: {} }); };
const dirty = new Map(); // sha cache for real bytes
const shaOf = async (f) => f.sha ?? (f.sha = shaIn(bytesOf(f)) ?? (await hex(bytesOf(f))));
export const disk_ = { get: (p) => disk.get(p), set: (p, f) => { setFile(p, f); touched(p); }, del: (p) => { disk.delete(p); touched(p); }, keys: () => [...disk.keys()], sw };
async function write(k, data) { const b = data instanceof Uint8Array ? data : new Uint8Array(data); const f = disk.get(k); if (f?.readonly) throw `failed to write: ${k}: Permission denied (os error 13)`; const sha = shaIn(b); const m = sha && vault.shaMeta.get(sha); setFile(k, sha ? { sha, size: m?.size ?? b.length } : { bytes: b.slice(), size: b.length }); touched(k); }
const info = (f, dir) => ({ isFile: !dir, isDirectory: !!dir, isSymlink: false, size: f?.size ?? 0, mtime: f?.mtime ?? Date.now(), atime: null, birthtime: null, readonly: !!f?.readonly, fileAttributes: null, dev: null, ino: null, mode: null, nlink: null, uid: null, gid: null, rdev: null, blksize: null, blocks: null });
const isLog = (p) => /\/Logs\//.test(String(p ?? ""));
const fs = {
  exists: (a) => { const k = key(a.path, a.options); return disk.has(k) || dirs.has(k) || k.startsWith("/res/"); },
  read_dir: (a) => { const k = key(a.path, a.options); if (!dirs.has(k)) enoent(k); const out = children(k).map(([name, d]) => ({ name, isDirectory: d, isFile: !d, isSymlink: false })); for (const [p] of sw) if (p.slice(0, p.lastIndexOf("/")) === k) out.push({ name: "~$" + p.slice(p.lastIndexOf("/") + 1), isDirectory: false, isFile: true, isSymlink: false }); return out; },
  stat: (a) => { if (isLog(a.path)) return { ...info({ size: 1000 }), size: 1000 }; const k = key(a.path, a.options); if (dirs.has(k)) return info(null, true); return info(get(k)); },
  read_file: async (a) => { if (isLog(a.path)) return new TextEncoder().encode(logHead(a.path)).buffer; const f0 = get(key(a.path, a.options)); if (f0.url) return (await window.fetch(f0.url)).arrayBuffer(); const b = bytesOf(get(key(a.path, a.options))); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); },
  read_text_file: (a) => { const k = key(a.path, a.options); if (k.startsWith("/res/")) return []; const b = bytesOf(get(k)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); },
  write_file: (a, h) => write(key(h.path, JSON.parse(h.options ?? "null")), a), write_text_file: (a, h) => { const k = key(h.path, JSON.parse(h.options ?? "null")); const text = new TextDecoder().decode(a); setFile(k, { text, size: text.length }); touched(k); },
  mkdir: (a) => { const k = key(a.path, a.options); dirs.add(k); addDirs(k + "/x"); kids = null; },
  rename: (a) => { const from = key(a.oldPath, a.options?.oldPathBaseDir ? { baseDir: a.options.oldPathBaseDir } : null), to = key(a.newPath, a.options?.newPathBaseDir ? { baseDir: a.options.newPathBaseDir } : null); if (dirs.has(from)) { for (const k of [...disk.keys()]) if (k.startsWith(from + "/")) { disk.set(to + k.slice(from.length), disk.get(k)); disk.delete(k); } for (const d of [...dirs]) if (d === from || d.startsWith(from + "/")) { dirs.delete(d); dirs.add(to + d.slice(from.length)); } } else { const f = get(from); disk.delete(from); setFile(to, { ...f }); } touched(to); },
  remove: (a) => { const k = key(a.path, a.options); if (dirs.has(k)) { for (const f of [...disk.keys()]) if (f.startsWith(k + "/")) disk.delete(f); for (const d of [...dirs]) if (d === k || d.startsWith(k + "/")) dirs.delete(d); } else { if (!disk.has(k)) enoent(k); disk.delete(k); } touched(k); },
  copy_file: (a) => { setFile(key(a.toPath), { ...get(key(a.fromPath)) }); touched(key(a.toPath)); }, size: (a) => get(key(a.path)).size, lstat: (a) => fs.stat(a),
  watch: (a) => { const id = ++rid; watchers.set(id, { paths: [a.paths].flat().map((p) => key(p)), onEvent: a.onEvent, send: chan() }); return id; }, unwatch: (a) => { watchers.delete(a.rid); },
  read_text_file_lines: () => 1, read_text_file_lines_next: () => [1],
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- SolidWorks facts for a path
const fileAt = (p) => { const f = disk.get(key(p)); const m = f?.sha && vault.shaMeta.get(f.sha); return m ? db.byId("pdm.files", m.fileId) : null; };
// ---- CFD and Sim
const CFG = "/Users/maya/Documents/Helios/cfd/configs/sdm27_baseline.json";
const ex = () => ({ path: CFG, raw: sdm26, summary: { displayName: "Honda CBR600RR (FSAE)", nCylinders: 4, boreMm: 67, strokeMm: 42.5, compressionRatio: 12.2, displacementL: 0.599, restrictorThroatMm: 20, plenumVolumeL: 1.5 }, isExample: false, warnings: [] });
export const cfdStudies = () => { const sp = { rpmList: sweep.map((p) => p.rpm), nCyclesMax: 25, junctionKind: "characteristic", convergenceTolImep: 1e-3, convergenceMinCycles: 5, captureWaves: false, capturePvLoops: false, capturePipeProfiles: false }; const scale = (k, sh) => sweep.map((p, i) => ({ ...p, lastCycle: Object.fromEntries(Object.entries(p.lastCycle).map(([a, v]) => [a, /Power|Torque|bmep|ve/i.test(a) ? v * (1 + k * Math.sin(i / 3 + sh)) : v])) })); const s = (id, name, points, d) => ({ id, kind: "sweep", name, status: "done", configPath: CFG, startedAt: Date.now() - d * 864e5, finishedAt: Date.now() - d * 864e5 + 64e4, params: sp, points }); return { lastConfigPath: CFG, studies: [s("s1", "Baseline, 245 mm runner", sweep, 0.3), s("s2", "Runner 220 mm", scale(0.03, 1), 1.2), s("s3", "Plenum 2.0 L", scale(-0.025, 0), 2.1)] }; };
const jobs = new Map();
async function runJob(id, req) { const kind = req.kind; emit("cfd:job-started", { jobId: id, kind, startedAt: Date.now() }); const pts = kind === "sweep" ? req.params.rpmList.map((rpm) => ({ ...sweep.reduce((a, b) => (Math.abs(b.rpm - rpm) < Math.abs(a.rpm - rpm) ? b : a)), rpm })) : []; let done = 0;
  if (kind === "single-rpm") for (let c = 1; c <= 12; c++) { await wait(220); if (jobs.get(id) !== "running") return emit("cfd:job-cancelled", { jobId: id, kind, partialCycles: [], partialPoints: [] }); emit("cfd:job-progress", { jobId: id, kind, payload: { kind, cycle: c, total: 12, cycleStats: { ...sweep[8].lastCycle, cycle: c } } }); }
  else for (const [i, p] of pts.entries()) { emit("cfd:job-progress", { jobId: id, kind, payload: { kind: "sweep-rpm-started", rpmIdx: i, totalRpms: pts.length, rpm: p.rpm } }); await wait(420); if (jobs.get(id) !== "running") return emit("cfd:job-cancelled", { jobId: id, kind, partialCycles: [], partialPoints: pts.slice(0, done) }); emit("cfd:job-progress", { jobId: id, kind, payload: { kind: "sweep-cycle", rpmIdx: i, rpm: p.rpm, cycle: 12, total: 12, cycleStats: p.lastCycle } }); const { cycles, ...point } = p; emit("cfd:job-progress", { jobId: id, kind, payload: { kind: "sweep-rpm-done", rpmIdx: i, rpm: p.rpm, point } }); done++; }
  jobs.set(id, "done"); emit("cfd:job-done", { jobId: id, kind, payload: kind === "single-rpm" ? { kind, convergedCycle: 12, nCyclesRun: 12, stepCount: 100000 } : { kind: "sweep", nRpms: pts.length, nCompleted: done, totalStepCount: 1e6, totalWallTimeS: 12 } }); }
const simRun = (i, o) => { const best = 47.2 + i * 0.42 + o * 0.9, sec = [best * 0.33, best * 0.35, best * 0.32], p = people[i % 14], laps = [1, 2, 3].map((l) => ({ lap: l, raw: best + (3 - l) * 0.5, cones: 0, off: 0, total: best + (3 - l) * 0.5, valid: true, sectors: sec })); return { formatVersion: 3, sampleRateHz: 100, runId: `run-${i}-${o}`, dir: "/runs/" + i, telemetryPath: `/runs/${i}/telemetry.csv`, telemetryBytes: 2.2e6, driver: p.name, driverId: p.id, session: null, track: o ? "endurance" : "autocross", trackName: o ? "Endurance" : "Autocross", startedAt: iso(-i * 0.7 - 0.1), finishedReason: "finished", profile: "wheel", detectedInput: i % 3 ? "wheel" : "controller", device: "Wheel", physics: "v2", simVersion: "0.7.5", synthetic: false, samples: 14000, assists: { traction: false, abs: false, autoShift: i % 2 === 0 }, laps, stats: { durationS: 160, distanceM: 2400, laps: 3, bestLapS: best, bestLapRawS: best, bestLapNumber: 3, bestLapCones: 0, fastestRawLapS: best, fastestRawLapNumber: 3, bestSectors: sec, theoreticalBestS: best - 0.2, totalCones: 0, totalOffCourse: 0, peakSpeedKph: 96, peakRpm: 13100, peakLatG: 1.7, peakBrakeG: 1.5, peakAccelG: 0.9, avgSpeedMps: 15.2, fullThrottleFrac: 0.34, brakingFrac: 0.16, offTrackS: 0, ffbClippedFrac: 0, vehicleModel: 2, counted: true, physicsRev: 5 } }; };
let simRuns = opt.state === "empty" || opt.state === "blank" ? [] : [...Array(12)].map((_, i) => simRun(i, 0)).concat([...Array(5)].map((_, i) => simRun(i + 2, 1))).concat(opt.data === "big" ? ["gen-ax-K7Q2", "gen-en-M4TT", "gen-ax-ZED9"].map((track, i) => ({ ...simRun(i + 4, 0), runId: "run-" + track, track })) : []);
let update = opt.state === "update" ? { rid: 901, currentVersion: "6.7.2", version: "6.8.0", date: iso(-0.2), body: "### Fixed\n- Check in no longer jumps the list.\n- Oil pressure findings name the corner.", rawJson: {} } : null;
let autostart = false; const toDisk = (p) => key(p);
export const opened = (window.__opened = []);
const pngBytes = async (url) => url;
const meshAll = ["all", "corner"].includes(new URLSearchParams(location.search).get("mesh")) ? new URLSearchParams(location.search).get("mesh") : null;
const noMesh = (name) => opt.previews === "off" || /^Mirror|DUMMY/i.test(name) || (meshAll === "corner" && !/^27-SU-A031 /.test(name)) || !meshAll;
export const commands = {
  "plugin:app|version": () => "6.7.2", "plugin:app|name": () => "Helios", "plugin:app|tauri_version": () => "2.11.0",
  "plugin:event|listen": (a) => { const id = ++rid; listeners.set(id, { event: a.event, handler: a.handler }); return id; }, "plugin:event|unlisten": (a) => { listeners.delete(a.eventId); }, "plugin:event|emit": (a) => emit(a.event, a.payload),
  "plugin:updater|check": async () => { await wait(300); return update; }, "plugin:updater|download_and_install": async (a) => { const s = chan(); s(a.onEvent, { event: "Started", data: { contentLength: 1e6 } }); for (let i = 0; i < 10; i++) { await wait(120); s(a.onEvent, { event: "Progress", data: { chunkLength: 1e5 } }); } s(a.onEvent, { event: "Finished" }); update = null; }, "plugin:updater|download": async () => ++rid, "plugin:updater|install": () => null, "plugin:resources|close": () => null, "plugin:process|relaunch": () => null, "plugin:process|restart": () => null,
  "plugin:path|resolve_directory": (a) => (a.directory === 11 ? "/res/" : "/app/" + (a.directory ?? "")) + (a.path ?? ""), "plugin:path|join": (a) => a.paths.join("/").replace(/\/+/g, "/"),
  "plugin:notification|is_permission_granted": () => true, "plugin:notification|notify": (a) => { opened.push({ notify: a.options ?? a }); }, "plugin:notification|request_permission": () => "granted",
  "plugin:window|is_maximized": () => false, "plugin:window|is_focused": () => document.hasFocus(), "plugin:window|is_fullscreen": () => false,
  // dialogs answer with a scripted path: __harness.dialog("/path"), else a plausible one
  "plugin:dialog|open": (a) => { const n = window.__nextDialog; window.__nextDialog = undefined; if (n !== undefined) return n; const o = a.options ?? {}; if (o.directory) return /knowledge/i.test(o.title ?? "") ? "/Users/maya/Amethyst" : ROOT; return o.multiple ? RUNS.slice(0, 1) : RUNS[0]; }, "plugin:dialog|save": (a) => "/Users/maya/Desktop/" + (a.options?.defaultPath ?? "export").split("/").pop(), "plugin:dialog|message": () => null, "plugin:dialog|ask": () => false, "plugin:dialog|confirm": () => false,
  load_csv: async (a) => { await wait(120); return buildEnvelope(a.path); }, get_pending_open_files: () => [], helios_relaunch: () => null,
  scan_vault_folder: async (a) => { const root = toDisk(a.root); if (!dirs.has(root)) return { rootExists: false, entries: [], openInSw: [] }; const entries = []; for (const [k, f] of disk) if (k.startsWith(root + "/") && !/\.part$/.test(k)) entries.push({ basename: k.slice(k.lastIndexOf("/") + 1), relativePath: k.slice(root.length + 1), absolutePath: k, sha256: await shaOf(f), sizeBytes: f.size, readonly: f.readonly }); await wait(40); return { rootExists: true, entries, openInSw: [...sw.keys()].filter((p) => p.startsWith(root + "/")).map((p) => p.slice(root.length + 1)) }; },
  set_path_readonly: (a) => { const f = disk.get(toDisk(a.path)); if (f) f.readonly = a.readonly; return null; }, sw_flip_readonly: () => null,
  sw_flip_readonly_batch: async (a) => { await wait(60); return { swRunning: sw.size > 0, results: a.paths.map((p) => { const s = sw.get(toDisk(p)); return { path: p, status: !s ? "not-open" : a.readonly ? (s.dirty === false ? "flipped" : "flipped-dirty") : a.reload ? (s.dirty === false ? "reloaded" : "stale-dirty") : "flipped" }; }) }; },
  parse_sw_refs: (a) => { const f = fileAt(a.path); if (f && /hub_|upright|bracket/i.test(f.name)) return ["C:\\Users\\maya\\27-SU-A001 Front Suspension.SLDASM", "C:\\Users\\maya\\27-SU-A031 Front Left Corner.SLDASM", "C:\\x\\pickup RH.SLDASM"]; return f ? db.by("pdm.refs", "parent_version_id", f.latest_version_id).map((r) => r.child_path_hint) : []; }, parse_sw_properties: (a) => { const f = fileAt(a.path); return (f && db.byId("pdm.versions", f.latest_version_id)?.properties) ?? []; },
  part_preview: async (a) => { if (opt.previews === "off") return { status: "none", preview: null, sha256: a.sha256 ?? null }; if (opt.previews === "slow") await wait(1800); const k = toDisk(a.path); if (!k.startsWith(toDisk(a.root) + "/")) throw "outside the vault folder"; const f = disk.get(k); if (!f) throw "No such file or directory (os error 2)"; const sha = await shaOf(f), m = vault.shaMeta.get(sha); if (m) m.seen = true; return preview(sha, a.size ?? "full"); },
  // A mesh that is not the part in its own picture is worse than none: none of the invented ones is built from the geometry of its poster. ?mesh=all gives every file one, ?mesh=corner only the corner.
  part_mesh: async (a) => { await wait(opt.previews === "slow" ? 2600 : 180); const k = toDisk(a.path); if (!k.startsWith(toDisk(a.root) + "/")) throw "outside the vault folder"; const f = disk.get(k); if (!f) throw "No such file or directory (os error 2)"; const sha = await shaOf(f), m = vault.shaMeta.get(sha), name = m?.name ?? k.split("/").pop(); if (m) m.meshed = true; return meshReply(name, sha, noMesh(name) ? "nostream" : undefined); },
  cached_part_mesh: async (a) => { const m = vault.shaMeta.get(a.sha256); return !m || noMesh(m.name) || !(m.meshed || seenBefore(a.sha256)) ? new ArrayBuffer(0) : meshReply(m.name, a.sha256); },
  cached_part_preview: async (a) => (opt.previews === "off" || !seenBefore(a.sha256) ? null : preview(a.sha256, a.size ?? "full")),
  reveal_in_explorer: (a) => { opened.push({ reveal: a.path }); return null; }, open_external_url: (a) => { opened.push({ url: a.url }); return null; }, "plugin:opener|open_path": (a) => { opened.push({ open: a.path }); return null; }, open_path: (a) => { opened.push({ open: a.path }); return null; },
  download_object_to_temp: async (a) => { const sha = a.req.expectedSha256; if (net.offline) throw "error sending request: connection refused"; if (matches(net.fail, "storage", "GET")) throw "storage returned 500"; const m = vault.shaMeta.get(sha); if (!m) throw "404 object not found"; await wait(120 + Math.min(900, (m.size ?? 0) / 60000)); const t = `${toDisk(a.req.destPath)}.${crypto.randomUUID()}.part`; setFile(t, { sha, size: m.size }); return { tempPath: t, bytes: m.size, wasGzip: true }; },
  bridge_sw_docs: () => opt.q.get("sw") === "changes" ? ["27-SU-A001 Front Suspension.SLDASM", "27-SU-A002 Rear Suspension.SLDASM", "27-SU-A031 Front Left Corner.SLDASM"].map((n, i) => ({ path: vault.ROOT + "/SDM27/" + vault.pathOf(vault.files.find((f) => f.name === n)), dirty: true, readOnly: true, visible: i === 2 })) : [],
  bridge_addin_active: () => sw.size > 0, bridge_set_session: () => null, bridge_clear_session: () => null, bridge_set_snapshot: () => null, bridge_respond: () => null, provision_sw_addin: () => null,
  get_autostart: () => autostart, set_autostart: (a) => { autostart = a.enabled; return null; }, set_close_to_tray: () => null,
  cfd_load_config: ex, cfd_save_config: () => null, cfd_default_save_dir: () => "/Users/maya/Documents/Helios/cfd/configs", cfd_list_examples: () => [{ id: "sdm26", name: "SDM26", description: "CBR600RR baseline", path: CFG }], cfd_list_jobs: () => [], cfd_data_usage_bytes: () => 4.2e8, cfd_clear_data: () => null, cfd_get_parameter_schema: () => [], cfd_start_job: (a) => { const id = crypto.randomUUID(); jobs.set(id, "running"); setTimeout(() => runJob(id, a.request), 150); return { jobId: id, job_id: id }; }, cfd_cancel_job: (a) => { jobs.set(a.jobId, "cancelled"); return null; },
  sim_status: () => ({ exePath: "/Applications/fsae-sim.app", exeConfigured: true, version: "0.7.5", runsDir: "/runs", runCount: simRuns.length, searched: [] }), sim_list_runs: () => simRuns, sim_read_run: () => { throw "run.json: No such file or directory (os error 2)"; }, sim_feed_platforms: () => ["macos", "windows"], sim_available_build: () => null, sim_runs_dir: () => "/runs", sim_launch: async () => { await wait(400); return null; }, sim_delete_run: (a) => { simRuns = simRuns.filter((r) => r.runId !== (a.runId ?? a.run_id)); return null; }, sim_read_telemetry: () => [], sim_run_telemetry_path: () => RUNS[0],
  install_plugin_bundle: async () => { await wait(700); return null; }, remove_plugin_bundle: () => null, discard_staged_bundle: () => null,
};
for (const [k, f] of Object.entries(fs)) commands["plugin:fs|" + k] = f;
export async function invoke(c, a, o) {
  if (matches(net.hang, "invoke:" + c, "")) return new Promise(() => {});
  if (matches(net.fail, "invoke:" + c, "")) throw `${c} failed: harness was told to fail it`;
  const f = commands[c]; if (!f) { misses.add("invoke " + c); return null; }
  const r = await f(a ?? {}, o?.headers instanceof Headers ? Object.fromEntries(o.headers) : o?.headers ?? {}); return r === undefined ? null : r;
}
export function installNative() {
  window.__TAURI_INTERNALS__ = { metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } }, plugins: { path: { sep: "/", delimiter: ":" } }, transformCallback: (f, once) => { const id = cbId++; cbs.set(id, (x) => { if (once) cbs.delete(id); return f?.(x); }); return id; }, unregisterCallback: (id) => cbs.delete(id), runCallback: (id, x) => cbs.get(id)?.(x), callbacks: cbs, convertFileSrc: (p) => p, invoke };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: (_e, id) => listeners.delete(id) };
}
