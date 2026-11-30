// Live switches the page can flip after boot (see control.js).
import { opt } from "./query.js";
const now = opt.after ? "ok" : opt.state;
export const net = { offline: now === "offline", error: now === "error", loading: now === "loading", expired: now === "expired", fail: [...opt.fail], hang: [...opt.hang], latency: opt.latency };
// "pdm.locks:POST" | "pdm.locks" | "rpc:decide" | "invoke:scan_vault_folder" | "storage"
export const matches = (list, key, method) => list.some((p) => p === key || p === `${key}:${method}` || (p.endsWith("*") && key.startsWith(p.slice(0, -1))));
