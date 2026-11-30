/**
 * vault-preview: the picture inside one stored SolidWorks version, by sha256.
 *
 * The first time a picture is asked for it is cut out of the stored file and
 * kept in the private bucket `vault-previews` (about 25 KB); after that it is
 * read from there. Who may see it is decided by row level security: the version
 * is looked up as the caller, so only members of its vault get an answer. The
 * service key only moves bytes, after that.
 *
 * Deployed 2026-11-30. Archived vaults are never read. Needs the migration 20261201010000 (the bucket) and:
 *   supabase functions deploy vault-preview      (JWT verification ON)
 */
import { extractPreview, headAndTail } from "./preview.ts";

declare const Deno: { env: { get(k: string): string | undefined }; serve(h: (r: Request) => Promise<Response> | Response): void };

const URL_ = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const BUCKET = "vault-previews";
/** Above this the work does not fit in one call. The file answers "none", and is not remembered. */
const MAX_FILE = 120 * 1024 * 1024;
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "private, no-store" } });
const none = (why: string) => json(200, { status: "none", why });

const asUser = (auth: string) => ({ apikey: ANON, Authorization: auth, "Accept-Profile": "pdm" });
const asService = { apikey: SERVICE, Authorization: `Bearer ${SERVICE}` };

function base64(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return btoa(s);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json(405, { error: "POST only" });
  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return json(401, { error: "sign in" });
  let sha = "";
  try {
    sha = String((await req.json()).sha256 ?? "").toLowerCase();
  } catch { /* below */ }
  if (!/^[0-9a-f]{64}$/.test(sha)) return json(400, { error: "not a sha256" });

  // As the caller: no row means it is not theirs to see, or not there. One answer for both.
  const get = async <T>(path: string): Promise<T[] | number> => {
    const r = await fetch(`${URL_}/rest/v1/${path}`, { headers: asUser(auth) });
    return r.ok ? ((await r.json()) as T[]) : r.status;
  };
  const v = await get<{ file_id: string; size_bytes: number | null }>(`versions?select=file_id,size_bytes&sha256=eq.${sha}&limit=20`);
  if (typeof v === "number") return json(v === 401 ? 401 : 502, { error: "could not look it up" });
  if (!v.length) return json(404, { error: "no such version" });
  // The same bytes can be in several vaults. Archived ones are never read: one that is open has to hold them.
  const files = await get<{ id: string; name: string; vault_id: string }>(`files?select=id,name,vault_id&id=in.(${[...new Set(v.map((x) => x.file_id))].join(",")})`);
  if (typeof files === "number") return json(502, { error: "could not look it up" });
  const vaults = files.length ? await get<{ id: string }>(`vaults?select=id&archived=is.false&id=in.(${[...new Set(files.map((x) => x.vault_id))].join(",")})`) : [];
  if (typeof vaults === "number") return json(502, { error: "could not look it up" });
  const file = files.find((x) => vaults.some((y) => y.id === x.vault_id));
  const row = file && v.find((x) => x.file_id === file.id);
  if (!file || !row) return none("its vault is archived");
  const name = file.name;
  if (!/\.(sldprt|sldasm|slddrw)$/i.test(name)) return none("not a SolidWorks file");
  const drawing = /\.slddrw$/i.test(name);

  const at = `${sha.slice(0, 2)}/${sha}`;
  const kept = await fetch(`${URL_}/storage/v1/object/${BUCKET}/${at}`, { headers: asService });
  if (kept.ok) {
    const png = new Uint8Array(await kept.arrayBuffer());
    return png.length < 67 ? none("it holds no picture") : json(200, { status: "ready", drawing, png: base64(png) });
  }
  await kept.body?.cancel();

  if ((row.size_bytes ?? 0) > MAX_FILE) return none("too large");
  const blob = await fetch(`${URL_}/storage/v1/object/vault-objects/${at}`, { headers: asService });
  if (!blob.ok || !blob.body) return json(502, { error: "could not read the file" });
  // Stored gzipped, except very old uploads.
  const [peek, body] = blob.body.tee();
  const r = peek.getReader();
  const first = (await r.read()).value ?? new Uint8Array();
  void r.cancel();
  const gz = first[0] === 0x1f && first[1] === 0x8b;
  let png: Uint8Array | null;
  try {
    const plain = gz ? body.pipeThrough(new DecompressionStream("gzip") as unknown as ReadableWritablePair<Uint8Array, Uint8Array>) : body;
    const { head, tail } = await headAndTail(plain);
    png = await extractPreview(head, tail);
  } catch {
    return json(502, { error: "could not read the file" });
  }
  // One byte says "looked, and there is none", so the file is not read again.
  await fetch(`${URL_}/storage/v1/object/${BUCKET}/${at}`, {
    method: "POST",
    headers: { ...asService, "Content-Type": "image/png", "Cache-Control": "max-age=31536000", "x-upsert": "true" },
    body: (png ?? new Uint8Array([0])) as BodyInit,
  }).then((x) => x.body?.cancel(), () => {});
  return png ? json(200, { status: "ready", drawing, png: base64(png) }) : none("it holds no picture");
});
