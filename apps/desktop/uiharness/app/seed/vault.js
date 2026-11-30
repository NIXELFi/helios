// Vault: 2,454 invented files in the Suspension story, every on-disk state, 11,000 versions. data=big makes it 13,000 files.
import FX from "./fx.js";
import { opt } from "../query.js";
import { uid, iso, local, people, person, ME, rnd, DAY } from "./org.js";
export const VAULT = uid("4", 1), VAULT_EV = uid("4", 2), VAULT_OLD = uid("4", 3);
export const ROOT = opt.os === "win" ? "C:/Users/maya/Helios" : "/Users/maya/Helios";
export const vaults = [["SDM27", VAULT, false], ["SDM27e", VAULT_EV, false], ["SDM26", VAULT_OLD, true]].map(([name, id, archived], i) => ({ id, name, created_at: iso(-110 - i * 300), created_by: people[2].id, spotlight_file_id: null, archived }));
const maya = people[0].id, mine = ME === maya;
let shaN = 1; const metaBySha = new Map();
export const shaMeta = metaBySha; // sha -> { name, versionNum, size, fileId }
export const mkSha = (m) => { const x = (shaN++).toString(16).padStart(8, "0"); const v = ("5d" + x).padEnd(64, x); metaBySha.set(v, m); return v; };
export const folders = [], files = [], versions = [], locks = [], refs = [], disk = [], openInSw = [];
const dirId = new Map();
export function ensureDir(vault, path) {
  if (!path) return null; const k = vault + "|" + path; if (dirId.has(k)) return dirId.get(k);
  const cut = path.lastIndexOf("/"); const parent = cut < 0 ? null : ensureDir(vault, path.slice(0, cut));
  const id = uid("3", folders.length + 1); dirId.set(k, id);
  folders.push({ id, vault_id: vault, parent_id: parent, name: path.slice(cut + 1), created_at: iso(-100), deleted_at: null, deleted_by: null, delete_batch: null }); return id;
}
const MATERIAL = ["7075-T6", "6061-T6", "4130", "Ti-6Al-4V", "ABS", "CFRP"];
let lockN = 0;
const TEAM = { Aero: ["AED", "AEM"], Brakes: ["BRK"], Chassis: ["CHA"], "Driver Interface": ["DRI"], Drivetrain: ["DRV"], Engine: ["ENG"], Helios: ["DAQ", "PER"], Manufacturing: ["CHA", "SUS", "BRK"], Suspension: ["SUS"], Battery: ["BAT"], "High Voltage": ["HV"] };
const crewOf = (top) => { const l = people.filter((p) => (TEAM[top] ?? ["CHA", "SUS"]).includes(p.team)); return l.length ? l : people.slice(0, 8); };
// students check in between 3 and 11 at night; on the boot day, before the frozen clock
const at = (daysAgo, salt) => { const d = new Date(Date.now() - Math.round(daysAgo) * DAY); if (Math.round(daysAgo) <= 0) { d.setTime(Date.now() - (25 + (salt % 320)) * 60000); return d.toISOString(); } d.setHours(15 + (salt % 8), (salt * 17) % 60, (salt * 7) % 60, 0); return d.toISOString(); };
function addFile(vault, f) {
  const id = uid("2", files.length + 1), n = f.status === "draft" ? 1 : Math.max(1, f.vault || 1);
  const author = person(f.by)?.id ?? people[4].id; let last = null; const created = [];
  const crew = crewOf(f.folder?.split("/")[0]), ages = [f.days ?? 0]; for (let k = n; k > 1; k--) ages.unshift(ages[0] + 1 + ((k * 7 + files.length * 3) % 6)); // oldest first
  const note = (c) => (c === "(no comment)" || !c ? null : c);
  const hero = f.name === "27-SU-0310 Upright LF.SLDPRT" ? FX.history : null;
  for (let k = 1; k <= n; k++) {
    const h = hero?.find((x) => x.v === k);
    const when = h ? local(h.date + "T" + (17 + (k % 5)) + ":" + String((k * 13) % 60).padStart(2, "0")) : at(ages[k - 1], files.length * 13 + k * 5);
    const size = Math.round((f.mb || 0.4) * 1048576 * (0.82 + 0.18 * (k / n)));
    last = { id: uid("1", versions.length + 1), file_id: id, version_num: k, sha256: "", size_bytes: size, author_id: h ? person(h.by)?.id : k === n ? author : crew[(files.length * 5 + k * 3) % crew.length].id, comment: h ? note(h.note) : k === n ? note(f.note) : k === 1 ? "added from local folder" : ["bulk check-in", null, "holes to 8.4", null, "fea says no, added the rib back"][(k + files.length) % 5], parent_version_id: created.at(-1)?.id ?? null, revision: h?.rev ? h.rev.charCodeAt(0) - 64 : n > 8 && k === Math.floor(n * 0.6) ? 1 : null, properties: null, created_at: when };
    last.sha256 = mkSha({ name: f.name, version: k, size, fileId: id }); versions.push(last); created.push(last);
  }
  const part = /\.(sldprt|sldasm)$/i.test(f.name);
  if (part && (f.props || files.length % 3 === 0)) last.properties = Object.entries(f.props ?? { Material: MATERIAL[files.length % 6], Mass: (0.02 + (f.mb || 1) / 40).toFixed(3) + " kg", "Part Number": (f.name.match(/^27-[A-Z]+-[A-Z]?\d+/) ?? [""])[0], Description: f.name.replace(/\.[^.]+$/, "").replace(/^27-\S+ /, "") }).filter(([, v]) => v).map(([name, value]) => ({ name, value }));
  const draft = f.status === "draft";
  const row = { id, vault_id: vault, folder_id: ensureDir(vault, f.folder), name: f.name, latest_version_id: last.id, created_at: created[0].created_at, created_by: created[0].author_id, published_at: draft ? null : created[0].created_at, deleted_at: null, deleted_by: null, delete_batch: null };
  if (draft) { row.created_by = maya; last.author_id = maya; if (!mine) return null; }
  files.push(row);
  const lock = (user, days, since) => locks.push({ id: uid("0", ++lockN), file_id: id, user_id: user, acquired_at: since ? local(since) : iso(-days - 0.15), released_at: null, force_released_by: null });
  if (["mine", "mineEdited"].includes(f.status) || draft) lock(maya, f.heldDays || 1, f.heldSince);
  if (f.status === "other") lock(person(f.holder)?.id ?? people[5].id, f.heldDays || 3);
  // what is on this machine
  const path = (f.folder ? f.folder + "/" : "") + f.name, base = { path, vault, size: last.size_bytes, mtime: new Date(last.created_at).getTime() };
  const shaAt = (v) => created.find((x) => x.version_num === v)?.sha256 ?? last.sha256;
  const edited = () => mkSha({ name: f.name, version: n, size: last.size_bytes + 8192, fileId: id, edited: true });
  const put = (o) => disk.push({ readonly: true, sha: last.sha256, ...base, ...o });
  const saved = f.savedAt ? new Date(f.savedAt).getTime() : base.mtime;
  if (!mine) { if (f.status === "notlocal") return row; if (["behind"].includes(f.status)) put({ sha: shaAt(f.local) }); else put({}); return row; }
  switch (f.status) {
    case "notlocal": break;
    case "behind": put({ sha: shaAt(f.local) }); break;
    case "loose": put({ sha: edited(), readonly: false, base: last.sha256, mtime: saved }); break;
    case "fork": put({ sha: edited(), readonly: false, base: shaAt(f.local), mtime: saved }); break;
    case "mine": put({ readonly: false }); break;
    case "mineEdited": put({ sha: edited(), readonly: false, base: last.sha256, mtime: saved }); break;
    case "draft": put({ readonly: false }); break;
    default: put({});
  }
  if (f.sw && mine) openInSw.push(path);
  return row;
}
const list = FX.files.map((f) => ({ ...f }));
const take = (folder, name, o) => { const f = list.find((x) => x.folder === folder && x.status === "current" && !list.slice(0, 19).includes(x) && x.ext !== "wbpz"); if (f) Object.assign(f, { name, path: folder + "/" + name, ext: "SLDASM", ...o }); };
take("Master Assembly", "SDM27 Master Assembly.SLDASM", { vault: 46, mb: 61.2, by: "Luca Ferrante", days: 1, note: "Rolling chassis mates, front corner v21" });
take(FX.UP + "/Rears", "27-SU-A002 Rear Suspension.SLDASM", { vault: 18, mb: 22.4, by: "Wren Adeyemi", days: 8, note: "Rocker V9 in" });
for (const f of list) if (f.status !== "refused") addFile(VAULT, f);
if (opt.data === "big") { // messy scale: 13,000 live files, deep folders, very long names
  const dirs = ["Suspension/CAD/Solidworks/Models/Archive", "Aero/Old wings/2025/Never open/Exports", "Chassis/Tube Frame/Iterations", "Manufacturing/CAD-CAM/FUSION/Posts", "Engine/Vendor models/McMaster"];
  for (let i = 0; i < 10560; i++) addFile(VAULT, { folder: dirs[i % 5] + "/Set " + (1 + Math.floor(i / 400)), name: i % 37 === 0 ? `SDM27 Extremely Long Supplier Model Name, Imported From STEP, Do Not Use ${i} (copy) final FINAL v${i % 9}.SLDPRT` : `${["Tab", "Gusset", "Spacer", "Bracket", "Insert", "Fastener"][i % 6]}_${i}.SLD${["PRT", "PRT", "ASM", "DRW"][i % 4]}`, vault: 1 + (i % 3), mb: 0.4 + (i % 40) / 10, by: people[i % people.length].name, days: i % 60, note: "", status: i % 3 ? "current" : "notlocal" });
}
["SDM27e Master Assembly.SLDASM", "Segment Frame.SLDPRT", "Accumulator Lid.SLDPRT", "27e Rear Spindle.SLDPRT", "Precharge Tray.SLDPRT"].forEach((name, i) => addFile(VAULT_EV, { folder: i ? ["Battery", "Battery", "Suspension", "High Voltage"][i - 1] : "", name, vault: 3 + i * 2, mb: 4 + i, by: ["Sofia Reyes", "Owen Tran"][i % 2], days: 2 + i * 3, note: "", status: "notlocal" }));
["SDM26 Master Assembly.SLDASM", "Upright_FL_2026.SLDPRT"].forEach((name) => addFile(VAULT_OLD, { folder: "", name, vault: 30, mb: 12, by: "Luca Ferrante", days: 190, note: "as raced", status: "notlocal" }));
vaults[0].spotlight_file_id = files.find((f) => f.name === "SDM27 Master Assembly.SLDASM")?.id ?? null;
// solver archive that is only on this machine, and is never auto added
if (mine) disk.push({ vault: VAULT, path: FX.UP + "/Upright_V4_ansys.wbpz", size: 1126.4 * 1048576, mtime: Date.now() - 2 * DAY, readonly: false, sha: mkSha({ name: "Upright_V4_ansys.wbpz", size: 1126.4 * 1048576 }) });
// deleted list
{ const pickDel = files.filter((f) => /backup|DNU|old/.test(f.name)).slice(0, 6); for (const [i, f] of pickDel.entries()) { f.deleted_at = iso(-1 - i); f.deleted_by = people[3 + i].id; for (const l of locks) if (l.file_id === f.id) l.released_at = f.deleted_at; const k = disk.findIndex((d) => d.path.endsWith("/" + f.name)); if (k >= 0) disk.splice(k, 1); } }
// what assemblies contain
const byName = new Map(files.filter((f) => f.vault_id === VAULT && !f.deleted_at).map((f) => [f.name, f]));
const refOf = (asm, kids) => { const a = byName.get(asm); if (a) for (const k of kids) { const c = byName.get(k); refs.push({ parent_version_id: a.latest_version_id, child_path_hint: "C:\\Vault\\" + k, child_file_id: c?.id ?? null, child_version_id: c?.latest_version_id ?? null }); } };
refOf("27-SU-A031 Front Left Corner.SLDASM", ["27-SU-0310 Upright LF.SLDPRT", "hub_front.SLDPRT", "caliper_bracket_front.SLDPRT", "camber_shim_0p5mm.SLDPRT", "toe_link_clevis.SLDPRT", "QX-Tab-L-FrontLower.SLDPRT", "99-07-XX-ARB-Bearing Cup 1.SLDPRT", "M6x20 socket head.SLDPRT"]);
refOf("27-SU-A001 Front Suspension.SLDASM", ["27-SU-A031 Front Left Corner.SLDASM", "27-SU-0311 Upright RF.SLDPRT", "hub_front.SLDPRT", "27-SU-0310 Upright LF.SLDPRT"]);
refOf("27-SU-A002 Rear Suspension.SLDASM", ["Rear_Rocker99_V9.SLDPRT", "hub_rear.SLDPRT"]);
refOf("SDM27 Master Assembly.SLDASM", ["27-SU-A001 Front Suspension.SLDASM", "27-SU-A002 Rear Suspension.SLDASM", "27-SU-0310 Upright LF.SLDPRT"]);
refOf("27-SU-0310 Upright LF.SLDDRW", ["27-SU-0310 Upright LF.SLDPRT"]);
const hero = new Set(FX.files.slice(0, 19).map((f) => f.name));
{ const byDir = new Map(); for (const f of files) if (f.folder_id && !f.deleted_at) (byDir.get(f.folder_id) ?? byDir.set(f.folder_id, []).get(f.folder_id)).push(f);
  let n = 0; for (const l of byDir.values()) for (const f of l) if (/SLDASM$/.test(f.name) && !/27-SU-A0|Master/.test(f.name) && n++ < 120) for (const c of l.filter((x) => /SLDPRT$/.test(x.name) && !hero.has(x.name)).slice(n % 7, (n % 7) + 4)) refs.push({ parent_version_id: f.latest_version_id, child_path_hint: "C:\\Vault\\" + c.name, child_file_id: c.id, child_version_id: c.latest_version_id }); }
export const pathOf = (f) => { let p = f.name, d = folders.find((x) => x.id === f.folder_id); while (d) { p = d.name + "/" + p; d = folders.find((x) => x.id === d.parent_id); } return p; };
// The app's own ledger of what it wrote to disk (AppLocalData/sync-ledgers).
export const ledger = (vault) => ({ entries: Object.fromEntries(disk.filter((d) => d.vault === vault).map((d) => [d.path.normalize("NFC").toLowerCase(), { sha256: d.base ?? d.sha, recordedAt: new Date(d.mtime).toISOString() }])) });
