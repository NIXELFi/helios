// window.__harness: what a step script (or the console) uses to change the world after boot.
import { opt } from "./query.js";
import { db, asUser, uid } from "./backend.js";
import { rpcs } from "./rpc.js";
import { net } from "./net-state.js";
import { dropSockets, broadcast } from "./realtime.js";
import { disk_, emit, opened, setFile } from "./native.js";
import { misses, log } from "./net.js";
import * as org from "./seed/org.js";
import * as vault from "./seed/vault.js";
const who = (n) => (org.person(n) ?? org.people.find((p) => p.name.startsWith(n)))?.id ?? org.people[3].id;
const file = (n) => db.rows("pdm.files").find((f) => f.name === n && !f.deleted_at) ?? db.rows("pdm.files").find((f) => f.name.startsWith(n) && !f.deleted_at);
const pathOf = (f) => `${vault.ROOT}/${vault.vaults.find((v) => v.id === f.vault_id).name}/${vault.pathOf(f)}`;
const task = (t) => db.rows("pm.tasks").find((x) => x.title === t) ?? db.rows("pm.tasks").find((x) => x.title.startsWith(t));
const h = (window.__harness = {
  opt, db, misses, log, opened, net, org,
  rows: (t) => db.rows(t), file, task,
  offline() { net.offline = true; dropSockets(); Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false }); window.dispatchEvent(new Event("offline")); },
  online() { net.offline = false; Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true }); window.dispatchEvent(new Event("online")); },
  fail(...k) { net.fail.push(...k); }, hang(...k) { net.hang.push(...k); }, heal() { Object.assign(net, { fail: [], hang: [], error: false, loading: false, expired: false }); },
  set(state) { if (state === "offline") h.offline(); else net[state] = true; },
  dialog(path) { window.__nextDialog = path; },
  emit, broadcast,
  // the disk, as if SolidWorks or Finder did it
  edit(name) { const f = file(name), p = pathOf(f), cur = disk_.get(p); const sha = vault.mkSha({ name: f.name, version: 0, size: (cur?.size ?? 1e6) + 4096, fileId: f.id, edited: true }); disk_.set(p, { sha, size: (cur?.size ?? 1e6) + 4096, readonly: cur?.readonly ?? false }); return p; },
  create(rel, size = 2e6) { const p = `${vault.ROOT}/SDM27/${rel}`; disk_.set(p, { sha: vault.mkSha({ name: rel.split("/").pop(), version: 1, size, edited: true }), size, readonly: false, mtime: Date.now() - 60000 }); return p; },
  removeLocal(name) { disk_.del(pathOf(file(name))); },
  sw(name, dirty = null) { const p = pathOf(file(name)); if (dirty === "close") disk_.sw.delete(p); else disk_.sw.set(p, { dirty }); },
  // other people
  other: {
    checkOut: (name, person = "Diego") => asUser(who(person), () => db.insert("pdm.locks", { file_id: file(name).id, user_id: uid() })),
    giveBack: (name) => { const l = db.by("pdm.locks", "file_id", file(name).id).find((x) => !x.released_at); if (l) db.update("pdm.locks", l, { released_at: new Date().toISOString() }); },
    checkIn: (name, person = "Diego", comment = "Moved pickup 2 mm") => { const f = file(name), id = who(person); let l = db.by("pdm.locks", "file_id", f.id).find((x) => !x.released_at); if (l && l.user_id !== id) db.update("pdm.locks", l, { released_at: new Date().toISOString() }); asUser(id, () => { if (!db.by("pdm.locks", "file_id", f.id).some((x) => !x.released_at)) db.insert("pdm.locks", { file_id: f.id, user_id: id }); const v = db.byId("pdm.versions", f.latest_version_id); rpcs.pdm_check_in({ p_file_id: f.id, p_sha256: vault.mkSha({ name: f.name, version: v.version_num + 1, size: v.size_bytes, fileId: f.id }), p_size: v.size_bytes, p_comment: comment }); }); },
    task: (title, patch, person = "Luca") => asUser(who(person), () => db.update("pm.tasks", task(title), patch)),
    comment: (title, body, person = "Luca") => asUser(who(person), () => db.insert("pm.task_comments", { task_id: task(title).id, author_id: uid(), body, kind: "general" })),
    approve: (code, person = "Hannah") => asUser(who(person), () => rpcs.decide({ p_id: db.rows("purchasing.items").find((i) => i.code === code).id, p_decision: "approve" })),
    notify: (message, kind = "ready") => db.insert("purchasing.notifications", { item_id: null, kind, message, read_at: null }),
  },
});
if (opt.live) { let n = 0; const names = ["hub_front.SLDPRT", "toe_link_clevis.SLDPRT", "27-SU-0311 Upright RF.SLDPRT", "27-SU-A001 Front Suspension.SLDASM"]; setInterval(() => { const f = names[n++ % 4], l = db.by("pdm.locks", "file_id", file(f).id).find((x) => !x.released_at); if (l?.user_id === org.ME) return; l ? h.other.checkIn(f, org.people.find((p) => p.id === l.user_id).name) : h.other.checkOut(f, ["Luca", "Lena", "Wren"][n % 3]); if (n % 2) h.other.task("Front corner trial", { priority: ["high", "critical", "medium"][n % 3] }); }, opt.live * 1000); }
