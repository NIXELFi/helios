/**
 * vault-refs: reads the references inside stored SolidWorks versions.
 *
 *   POST {"version_id": "..."}   one version. The caller must be able to see it.
 *   POST {"backfill": 3}         the next ones nobody has read yet, then the assemblies
 *                                read before their parts were counted. Vault admins.
 *
 * Deployed 2026-11-30. Archived vaults are never read. Needs migration 20261201020000, then:
 *   supabase functions deploy vault-refs         (JWT verification ON)
 * Counts need migration 20261222000400; without it they are left out by the server.
 */
import { parseRefCounts, sortRefs, type Counts, type VaultName } from "./refs.ts";

declare const Deno: { env: { get(k: string): string | undefined }; serve(h: (r: Request) => Promise<Response> | Response): void };

const URL_ = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
/** The stored and the unpacked file are held at once, and a function has 256 MB. */
const MAX_FILE = 60 * 1024 * 1024;
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "private, no-store" } });
const asUser = (auth: string) => ({ apikey: ANON, Authorization: auth, "Accept-Profile": "pdm", "Content-Profile": "pdm", "Content-Type": "application/json" });
const asService = { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Accept-Profile": "pdm", "Content-Profile": "pdm", "Content-Type": "application/json" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Todo { version_id: string; file_id: string; vault_id: string; name: string; sha256: string; size_bytes: number | null }

async function rows<T>(path: string, headers: Record<string, string>): Promise<T[]> {
  const r = await fetch(`${URL_}/rest/v1/${path}`, { headers });
  if (!r.ok) throw new Error(`${r.status}`);
  return await r.json();
}
/** Archived vaults are never read. One that cannot be asked counts as archived. */
async function isOpen(vault: string): Promise<boolean> {
  return (await rows<{ archived: boolean }>(`vaults?select=archived&id=eq.${vault}`, asService))[0]?.archived === false;
}
async function rpc<T>(fn: string, body: unknown, headers: Record<string, string>): Promise<T> {
  const r = await fetch(`${URL_}/rest/v1/rpc/${fn}`, { method: "POST", headers, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${fn} ${r.status}`);
  const t = await r.text();
  return (t ? JSON.parse(t) : null) as T;
}

/**
 * Read once for a run of catch-up calls: a vault's names are several thousand rows.
 * A version is read only once, so a name that is too old to know a file would stay
 * unknown for good: one version always reads them afresh, and a run does when a name
 * is missing.
 */
const NAMES_MS = 120_000;
const NAMES_MISSED_MS = 15_000;
const namesKept = new Map<string, { at: number; names: Promise<Map<string, VaultName[]>> }>();
function namesOf(vault: string, maxAge: number): Promise<Map<string, VaultName[]>> {
  const hit = namesKept.get(vault);
  if (hit && Date.now() - hit.at < maxAge) return hit.names;
  const kept = { at: Date.now(), names: readNames(vault) };
  namesKept.set(vault, kept);
  kept.names.catch(() => { if (namesKept.get(vault) === kept) namesKept.delete(vault); });
  return kept.names;
}

/** Every live SolidWorks file of a vault by name, with its folders: names repeat. */
async function readNames(vault: string): Promise<Map<string, VaultName[]>> {
  const all = async <T>(q: string): Promise<T[]> => {
    const out: T[] = [];
    for (;;) {
      const page = await rows<T>(`${q}&order=id&limit=1000&offset=${out.length}`, asService);
      out.push(...page);
      if (page.length < 1000) return out;
    }
  };
  const [folders, files] = await Promise.all([
    all<{ id: string; parent_id: string | null; name: string }>(`folders?select=id,parent_id,name&vault_id=eq.${vault}`),
    all<{ id: string; folder_id: string | null; name: string }>(`files?select=id,folder_id,name&vault_id=eq.${vault}&deleted_at=is.null&or=(name.ilike.*.sldprt,name.ilike.*.sldasm,name.ilike.*.slddrw)`),
  ]);
  const at = new Map(folders.map((f) => [f.id, f]));
  const dirs = new Map<string, string[]>();
  const dirOf = (id: string | null): string[] => {
    if (!id) return [];
    const hit = dirs.get(id);
    if (hit) return hit;
    const f = at.get(id);
    dirs.set(id, []);
    const d = f ? [...dirOf(f.parent_id), f.name.toLowerCase()] : [];
    dirs.set(id, d);
    return d;
  };
  const out = new Map<string, VaultName[]>();
  for (const f of files) {
    const k = f.name.toLowerCase();
    const list = out.get(k);
    const x = { id: f.id, name: f.name, dir: dirOf(f.folder_id) };
    if (list) list.push(x);
    else out.set(k, [x]);
  }
  return out;
}

async function load(sha: string): Promise<Uint8Array> {
  const r = await fetch(`${URL_}/storage/v1/object/vault-objects/${sha.slice(0, 2)}/${sha}`, { headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}` } });
  if (!r.ok) throw new Error(`storage ${r.status}`);
  const raw = new Uint8Array(await r.arrayBuffer());
  if (raw[0] !== 0x1f || raw[1] !== 0x8b) return raw;
  return new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
}

async function read(t: Todo, maxAge: number): Promise<string> {
  const store = (status: string, contains: unknown = [], context: unknown = []) => rpc("store_refs", { p_version_id: t.version_id, p_status: status, p_contains: contains, p_context: context }, asService);
  if ((t.size_bytes ?? 0) > MAX_FILE) {
    await store("too_large");
    return "too_large";
  }
  let paths: Counts | null;
  try {
    paths = await parseRefCounts(await load(t.sha256.toLowerCase()));
  } catch {
    await store("failed");
    return "failed";
  }
  if (!paths) {
    await store("unreadable");
    return "unreadable";
  }
  let s = sortRefs(t.name, paths.refs, await namesOf(t.vault_id, maxAge));
  if (maxAge && [...s.contains, ...s.context].some((x) => !x.id)) s = sortRefs(t.name, paths.refs, await namesOf(t.vault_id, NAMES_MISSED_MS));
  // The last one has no name: it says that the counts were looked for (store_refs).
  await store("ok", [...s.contains, { counted: true, virtual_parts: paths.virtualParts }], s.context);
  return "ok";
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json(405, { error: "POST only" });
  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return json(401, { error: "sign in" });
  const body = (await req.json().catch(() => ({}))) as { version_id?: unknown; backfill?: unknown };
  try {
    let todo: Todo[];
    if (typeof body.backfill === "number") {
      if ((await rpc<boolean>("pdm_is_admin", {}, asUser(auth))) !== true) return json(403, { error: "admins only" });
      const p_limit = Math.min(5, Math.max(1, Math.floor(body.backfill)));
      todo = await rpc<Todo[]>("next_ref_reads", { p_limit }, asService);
      // A database without this has no counts to fill in either.
      if (!todo.length) todo = await rpc<Todo[]>("next_ref_counts", { p_limit }, asService).catch(() => []);
    } else {
      const id = String(body.version_id ?? "");
      if (!UUID.test(id)) return json(400, { error: "which version" });
      // As the caller: no row means it is not theirs to see, or not there.
      const v = (await rows<{ id: string; file_id: string; sha256: string; size_bytes: number | null }>(`versions?select=id,file_id,sha256,size_bytes&id=eq.${id}`, asUser(auth)))[0];
      const f = v && (await rows<{ vault_id: string; name: string }>(`files?select=vault_id,name&id=eq.${v.file_id}`, asUser(auth)))[0];
      if (!v || !f) return json(404, { error: "no such version" });
      if (!/\.sld(prt|asm|drw)$/i.test(f.name)) return json(200, { done: 0 });
      if (!(await isOpen(f.vault_id))) return json(200, { done: 0, status: "archived" });
      // Read once. A version never changes.
      const seen = (await rows<{ status: string; tries: number }>(`ref_reads?select=status,tries&version_id=eq.${id}`, asService))[0];
      if (seen && (seen.status !== "failed" || seen.tries >= 3)) return json(200, { done: 0, status: seen.status });
      todo = [{ version_id: v.id, file_id: v.file_id, vault_id: f.vault_id, name: f.name, sha256: v.sha256, size_bytes: v.size_bytes }];
    }
    const maxAge = typeof body.backfill === "number" ? NAMES_MS : 0;
    const out: Record<string, number> = {};
    for (const t of todo) {
      const s = await read(t, maxAge);
      out[s] = (out[s] ?? 0) + 1;
    }
    return json(200, { done: todo.length, ...out });
  } catch (e) {
    return json(502, { error: "could not read", detail: e instanceof Error ? e.message : "" });
  }
});
