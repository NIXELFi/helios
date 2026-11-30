// Realtime lookalike: joins, presence (with a believable roster), postgres_changes for every write the stub makes.
import { db } from "./backend.js";
import { people, subteams, iso, me } from "./seed/org.js";
import { net } from "./net-state.js";
const sockets = new Set();
const MOD = { Projects: "pm", Vault: "vault", Logs: "logs", Agora: "agora", CFD: "cfd", Sim: "sim", Games: "games", Amethyst: "amethyst" };
const roster = people.filter((p) => p.at && p.id !== me.id).map((p, i) => ({ phx_ref: "s" + i, user_id: p.id, name: p.name, subteam: subteams.find((s) => s.id === p.subteam_ids[0])?.name, module: MOD[p.at] ?? "pm", online_at: Date.now() - (i + 1) * 420000 }));
class FakeSocket {
  static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
  constructor(url) { this.url = url; this.readyState = 0; this.binaryType = "blob"; this.ch = new Map(); sockets.add(this); setTimeout(() => { if (net.offline) return this.die(); this.readyState = 1; this.onopen?.({}); }, 20); }
  die() { if (this.readyState === 3) return; this.readyState = 3; sockets.delete(this); this.onerror?.(new Event("error")); this.onclose?.({ code: 1006, reason: "", wasClean: false }); }
  close() { this.readyState = 3; sockets.delete(this); this.onclose?.({ code: 1000, reason: "", wasClean: true }); }
  addEventListener(t, f) { this["on" + t] = f; } removeEventListener() {}
  push(topic, event, payload, joinRef = null, ref = null) { if (this.readyState !== 1) return; const arr = this.arr !== false; this.onmessage?.({ data: JSON.stringify(arr ? [joinRef, ref, topic, event, payload] : { topic, event, payload, ref, join_ref: joinRef }) }); }
  send(raw) {
    let d; try { d = JSON.parse(raw); } catch { return; }
    const arr = Array.isArray(d); this.arr = arr; const [jr, ref, topic, event, payload] = arr ? d : [d.join_ref, d.ref, d.topic, d.event, d.payload];
    const ok = (response = {}) => this.push(topic, "phx_reply", { status: "ok", response }, jr, ref);
    setTimeout(() => {
      if (event === "phx_join") {
        const binds = (payload?.config?.postgres_changes ?? []).map((c, i) => ({ ...c, id: i + 1 }));
        this.ch.set(topic, { jr, binds, key: payload?.config?.presence?.key }); ok({ postgres_changes: binds });
        this.push(topic, "system", { status: "ok", extension: "postgres_changes", message: "Subscribed to PostgreSQL", channel: topic.replace(/^realtime:/, "") });
        if (/presence/.test(topic)) this.push(topic, "presence_state", Object.fromEntries(roster.map((m) => [m.user_id, { metas: [m] }])));
      } else if (event === "phx_leave") { this.ch.delete(topic); ok(); }
      else if (event === "presence") { ok(); const c = this.ch.get(topic); if (payload?.event === "track" && c?.key) { const meta = { phx_ref: "me" + ref, ...payload.payload }; const leaves = c.meta ? { [c.key]: { metas: [c.meta] } } : {}; c.meta = meta; this.push(topic, "presence_diff", { joins: { [c.key]: { metas: [meta] } }, leaves }); } }
      else ok();
    }, 8);
  }
}
db.subs.add((key, type, rec, old) => {
  const [schema, table] = key.split(".");
  for (const s of sockets) for (const [topic, c] of s.ch) {
    const hit = c.binds.filter((b) => b.schema === schema && (!b.table || b.table === "*" || b.table === table) && (b.event === "*" || b.event === type) && filterOk(b.filter, rec ?? old));
    if (hit.length) setTimeout(() => s.push(topic, "postgres_changes", { ids: hit.map((b) => b.id), data: { schema, table, type, commit_timestamp: new Date().toISOString(), columns: [], record: rec ?? {}, old_record: old ? (type === "DELETE" ? old : { id: old.id }) : {}, errors: null } }, c.jr), 30);
  }
});
function filterOk(f, r) { if (!f) return true; const [c, rest] = f.split("="); const [op, ...v] = rest.split("."); return op !== "eq" || String(r?.[c]) === v.join("."); }
export function dropSockets() { for (const s of [...sockets]) s.die(); }
export function broadcast(topic, event, payload) { for (const s of sockets) if (s.ch.has("realtime:" + topic)) s.push("realtime:" + topic, "broadcast", { type: "broadcast", event, payload }); }
export function installRealtime() { window.WebSocket = FakeSocket; }
