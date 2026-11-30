// Every boot switch, parsed once. Documented in /helios-redesign/port/HARNESS.md and in README.md next to this file.
const q = new URLSearchParams(location.search);
const pick = (v, list, d) => (list.includes(v) ? v : d);
const MODULE_ALIAS = { projects: "pm", today: "today", purchasing: "agora", market: "marketplace", admin: "org" };
const m = q.get("module") ?? q.get("m") ?? "pm";
export const opt = {
  ui: pick(q.get("ui"), ["classic", "next"], "classic"),
  module: MODULE_ALIAS[m] ?? m,
  theme: pick(q.get("theme"), ["dark", "light", "system"], "dark"),
  os: pick(q.get("os"), ["mac", "win"], "mac"),
  state: pick(q.get("state"), ["ok", "loading", "empty", "blank", "offline", "error", "noaccess", "novault", "signedout", "noconn", "expired", "nofolder", "missing", "update"], "ok"),
  as: q.get("as") ?? "owner",
  data: pick(q.get("data"), ["normal", "big"], "normal"),
  previews: pick(q.get("previews"), ["on", "off", "slow"], "on"),
  // after=ms: let the app load, then enter `state` (offline, error, loading, expired) this long after boot.
  after: Number(q.get("after") ?? 0),
  // fail=pdm.locks:POST,rpc:pdm_check_in,invoke:scan_vault_folder   hang=... same grammar
  fail: (q.get("fail") ?? "").split(",").filter(Boolean),
  hang: (q.get("hang") ?? "").split(",").filter(Boolean),
  latency: Number(q.get("latency") ?? 25),
  live: Number(q.get("live") ?? 0), // seconds between other people's invented activity; 0 = quiet
  now: q.get("now") ?? "2026-11-29T14:10:00", // "real" for the wall clock
  sync: pick(q.get("sync"), ["manual", "auto"], "manual"),
  motion: q.get("motion"), // "reduce" forces prefers-reduced-motion
  pm: q.get("pm") ?? "dashboard", agora: q.get("agora") ?? "parts", ws: q.get("ws") ?? "overview",
  project: q.get("project") ?? "ic",
  prefs: q.get("prefs"), // raw JSON merged into helios:prefs
  keep: q.get("keep") === "1", // keep localStorage from the previous boot
  q,
};
