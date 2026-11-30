/**
 * vault-preview: the picture inside stored SolidWorks versions, by sha256.
 *
 *   POST {"sha256": "..."}         one. Cut out of the file the first time, then kept.
 *   POST {"sha256": ["...", ...]}  up to 40, only those already kept, in one call.
 *                                  The rest answer "todo": ask for them one by one.
 *
 * Kept pictures live in the private bucket `vault-previews` (about 25 KB each).
 * Who may see one is decided by row level security: the versions are looked up as
 * the caller, so only members of their vault get an answer. The service key only
 * moves bytes.
 *
 * Archived vaults are never read: one that is open has to hold the version.
 *
 * Needs migration 20261201010000 (the bucket). JWT verification ON.
 */
import { extractPreview, headAndTail } from "./preview.ts";

declare const Deno: { env: { get(k: string): string | undefined }; serve(h: (r: Request) => Promise<Response> | Response): void };
declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const URL_ = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const BUCKET = "vault-previews";
/** Above this the work does not fit in one call. The file answers "none", and is not remembered. */
const MAX_FILE = 120 * 1024 * 1024;
const MAX_BATCH = 40;
/** The app reads this one: it is true today, not for good. */
const ARCHIVED = "its vault is archived";
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Max-Age": "86400" };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "private, no-store" } });

const asUser = (auth: string) => ({ apikey: ANON, Authorization: auth, "Accept-Profile": "pdm" });
const asService = { apikey: SERVICE, Authorization: `Bearer ${SERVICE}` };
const isSha = (s: string) => /^[0-9a-f]{64}$/.test(s);
const keyOf = (sha: string) => `${sha.slice(0, 2)}/${sha}`;

function base64(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return btoa(s);
}

interface Row { sha256: string; size_bytes: number | null; file: { name: string; vault_id: string } | null }
interface Answer { sha256?: string; status: "ready" | "none" | "todo"; why?: string; drawing?: boolean; png?: string }

/** The kept picture, null when there is none to be had, undefined when nobody looked yet. */
async function kept(sha: string): Promise<Uint8Array | null | undefined> {
  const r = await fetch(`${URL_}/storage/v1/object/${BUCKET}/${keyOf(sha)}`, { headers: asService });
  if (!r.ok) {
    await r.body?.cancel();
    return undefined;
  }
  const png = new Uint8Array(await r.arrayBuffer());
  return png.length < 67 ? null : png;
}

const answer = (row: Row, png: Uint8Array | null): Answer => png
  ? { status: "ready", drawing: /\.slddrw$/i.test(row.file?.name ?? ""), png: base64(png) }
  : { status: "none", why: "it holds no picture" };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json(405, { error: "POST only" });
  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return json(401, { error: "sign in" });
  const want = ((await req.json().catch(() => ({}))) as { sha256?: unknown }).sha256;
  const many = Array.isArray(want);
  const shas = [...new Set((many ? want : [want]).map((s) => String(s ?? "").toLowerCase()))];
  if (!shas.length || shas.length > MAX_BATCH || !shas.every(isSha)) return json(400, { error: "not a sha256" });

  // One look, as the caller: no row means it is not theirs to see, or not there.
  // The kept picture is asked for at the same time and shown to nobody before that.
  const look = fetch(`${URL_}/rest/v1/versions?select=sha256,size_bytes,file:files!versions_file_id_fkey(name,vault_id)&sha256=in.(${shas.join(",")})`, { headers: asUser(auth) });
  const early = many ? null : kept(shas[0]!);
  early?.catch(() => {});
  const v = await look;
  if (!v.ok) return json(v.status === 401 ? 401 : 502, { error: "could not look it up" });
  const sw = (r: Row) => /\.(sldprt|sldasm|slddrw)$/i.test(r.file!.name);
  const all = ((await v.json()) as Row[]).filter((r) => r.file);
  // The same bytes can be in several vaults. Not knowing which are open is not "all of them".
  const open = new Set<string>();
  if (all.length) {
    const o = await fetch(`${URL_}/rest/v1/vaults?select=id&archived=is.false&id=in.(${[...new Set(all.map((r) => r.file!.vault_id))].join(",")})`, { headers: asUser(auth) });
    if (!o.ok) return json(502, { error: "could not look it up" });
    for (const x of (await o.json()) as { id: string }[]) open.add(x.id);
  }
  const rank = (r: Row) => (open.has(r.file!.vault_id) ? 2 : 0) + (sw(r) ? 1 : 0);
  const rows = new Map<string, Row>();
  for (const r of all) {
    const s = r.sha256.toLowerCase();
    const had = rows.get(s);
    if (!had || rank(r) > rank(had)) rows.set(s, r);
  }
  const shut = (r: Row) => !open.has(r.file!.vault_id);

  if (many) {
    const out = await Promise.all(shas.filter((s) => rows.has(s)).map(async (s): Promise<Answer> => {
      const row = rows.get(s)!;
      if (shut(row)) return { sha256: s, status: "none", why: ARCHIVED };
      if (!sw(row)) return { sha256: s, status: "none", why: "not a SolidWorks file" };
      const png = await kept(s).catch(() => undefined);
      return png === undefined ? { sha256: s, status: "todo" } : { ...answer(row, png), sha256: s };
    }));
    return json(200, { pictures: out });
  }

  const sha = shas[0]!;
  const row = rows.get(sha);
  if (!row) return json(404, { error: "no such version" });
  if (shut(row)) return json(200, { status: "none", why: ARCHIVED });
  if (!sw(row)) return json(200, { status: "none", why: "not a SolidWorks file" });
  const had = await early!.catch(() => undefined);
  if (had !== undefined) return json(200, answer(row, had));

  if ((row.size_bytes ?? 0) > MAX_FILE) return json(200, { status: "none", why: "too large" });
  const blob = await fetch(`${URL_}/storage/v1/object/vault-objects/${keyOf(sha)}`, { headers: asService });
  if (!blob.ok || !blob.body) return json(502, { error: "could not read the file" });
  let png: Uint8Array | null;
  try {
    // Stored gzipped, except very old uploads: the first bytes say which.
    const reader = blob.body.getReader();
    const first = (await reader.read()).value ?? new Uint8Array();
    const whole = new ReadableStream<Uint8Array>({
      start: (c) => c.enqueue(first),
      pull: async (c) => {
        const { done, value } = await reader.read();
        if (done) c.close();
        else c.enqueue(value);
      },
      cancel: (why) => reader.cancel(why),
    });
    const gz = first[0] === 0x1f && first[1] === 0x8b;
    const { head, tail } = await headAndTail(gz ? whole.pipeThrough(new DecompressionStream("gzip") as unknown as ReadableWritablePair<Uint8Array, Uint8Array>) : whole);
    png = await extractPreview(head, tail);
  } catch {
    return json(502, { error: "could not read the file" });
  }
  // One byte says "looked, and there is none", so the file is not read again. The answer does not wait for it.
  const put = fetch(`${URL_}/storage/v1/object/${BUCKET}/${keyOf(sha)}`, {
    method: "POST",
    headers: { ...asService, "Content-Type": "image/png", "Cache-Control": "max-age=31536000", "x-upsert": "true" },
    body: (png ?? new Uint8Array([0])) as BodyInit,
  }).then((x) => x.body?.cancel(), () => {});
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(put);
  else await put;
  return json(200, answer(row, png));
});
