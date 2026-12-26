/**
 * The references inside a SolidWorks file saved by 2015 or later. Port of
 * crates/pdm-sw-parser/src/refs.rs; the two are held together by a test over the
 * same built files, and were compared over 2,489 real ones. No dependencies.
 */

const MARKER = [0x14, 0x00, 0x06, 0x00, 0x08, 0x00];
const HEADER = 26;
const HEADER2 = "Header2";
const TREE = "swXmlContents/COMPINSTANCETREE";
const LIST = "moExtObjectList_c";
const MAX_STREAM = 16 * 1024 * 1024;
const MAX_TREE = 64 * 1024 * 1024;
const MAX_CANDIDATES = 4096;
const MAX_REFS = 20_000;

let table: Uint32Array | null = null;
function crc32(b: Uint8Array): number {
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = table[(c ^ b[i]!) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Inflates to exactly `size` bytes, or null. */
async function inflate(packed: Uint8Array, size: number, crc: number): Promise<Uint8Array | null> {
  const wrapped = new Uint8Array(packed.length + 18);
  wrapped.set([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 255]);
  wrapped.set(packed, 10);
  const foot = new DataView(wrapped.buffer, packed.length + 10);
  foot.setUint32(0, crc, true);
  foot.setUint32(4, size, true);
  const ds = new DecompressionStream("gzip");
  const w = ds.writable.getWriter();
  w.write(wrapped as BufferSource).then(() => w.close()).catch(() => {});
  const parts: Uint8Array[] = [];
  let n = 0;
  const r = ds.readable.getReader() as ReadableStreamDefaultReader<Uint8Array>;
  try {
    for (;;) {
      const { done, value } = await r.read();
      if (done) break;
      n += value.length;
      if (n > size) {
        await r.cancel().catch(() => {});
        return null;
      }
      parts.push(value);
    }
  } catch {
    return null;
  }
  if (n !== size) return null;
  const out = new Uint8Array(size);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** The current content of a stream: saved in place, a file grows, and the last good record counts. */
async function stream(file: Uint8Array, name: string, max: number): Promise<Uint8Array | null> {
  if (file.length < 8) return null;
  const key = file[7]! & 7;
  const needle = [...new TextEncoder().encode(name)].map((b) => ((b >> key) | (b << (8 - key))) & 255);
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  let tried = 0;
  scan: for (let at = file.lastIndexOf(needle[0]!); at >= HEADER && tried < MAX_CANDIDATES; at = file.lastIndexOf(needle[0]!, at - 1)) {
    for (let i = 1; i < needle.length; i++) if (file[at + i] !== needle[i]) continue scan;
    tried++;
    const h = at - HEADER;
    for (let i = 0; i < MARKER.length; i++) if (file[h + i] !== MARKER[i]) continue scan;
    if (view.getUint32(h + 22, true) !== needle.length) continue;
    const crc = view.getUint32(h + 10, true);
    const csize = view.getUint32(h + 14, true);
    const size = view.getUint32(h + 18, true);
    const from = at + needle.length;
    if (csize === 0 || size === 0 || size > max || from + csize > file.length) continue;
    const out = await inflate(file.subarray(from, from + csize), size, crc);
    if (out && crc32(out) === crc) return out;
  }
  return null;
}

const baseOf = (p: string): string => p.split(/[\\/]/).pop() ?? p;
function stem(p: string): string | null {
  const m = /^(.*)\.(sldprt|sldasm|slddrw)$/is.exec(baseOf(p));
  return m ? m[1]! : null;
}

function strings(b: Uint8Array, from: number): string[] {
  const out: string[] = [];
  const dec = new TextDecoder("utf-16le");
  let i = from;
  while (i + 4 <= b.length && out.length < MAX_REFS * 8) {
    if (b[i] !== 0xff || b[i + 1] !== 0xfe || b[i + 2] !== 0xff) {
      i++;
      continue;
    }
    let n = b[i + 3]!;
    let at = i + 4;
    if (n === 0xff) {
      if (i + 6 > b.length) break;
      n = b[i + 4]! | (b[i + 5]! << 8);
      at = i + 6;
    }
    if (at + n * 2 <= b.length) {
      out.push(dec.decode(b.subarray(at, at + n * 2)));
      i = at + n * 2;
    } else i++;
  }
  return out;
}

/**
 * One referenced file. `quantity`: how many of it stand, not suppressed, directly in
 * the assembly in the configuration it was saved in. 0: only suppressed there, or only
 * in another configuration. Null: not known.
 */
export interface Counted { path: string; quantity: number | null }
/** `virtualParts`: components that live inside the assembly and are no file. Null: not known. */
export interface Counts { refs: Counted[]; virtualParts: number | null }

function unique(refs: Counted[]): Counted[] {
  const seen = new Set<string>();
  return refs.filter((r) => {
    const k = baseOf(r.path).toLowerCase();
    if (k.includes("^") || seen.has(k)) return false;
    seen.add(k);
    return true;
  }).slice(0, MAX_REFS);
}

function listed(h: Uint8Array): Counted[] {
  const needle = new TextEncoder().encode(LIST);
  let at = -1;
  scan: for (let i = h.indexOf(needle[0]!); i >= 0; i = h.indexOf(needle[0]!, i + 1)) {
    for (let k = 1; k < needle.length; k++) if (h[i + k] !== needle[k]) continue scan;
    at = i;
    break;
  }
  if (at < 0) return [];
  const all = strings(h, at + needle.length);
  const found: number[] = [];
  for (let i = 0; i + 1 < all.length; i++) {
    const s = stem(all[i]!);
    if (s && s.toLowerCase() === all[i + 1]!.toLowerCase()) found.push(i);
  }
  if (found.length && all.length - (found[found.length - 1]! + 2) <= 5) found.pop();
  return unique(found.map((i) => ({ path: all[i]!, quantity: null })));
}

function attr(tag: string, key: string): string | null {
  const m = new RegExp(`[\\s:]${key}="([^"]*)"`).exec(tag);
  return m ? m[1]!.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&amp;/g, "&") : null;
}

function components(xml: Uint8Array): Counts {
  const text = xml[0] === 0xff && xml[1] === 0xfe ? new TextDecoder("utf-16le").decode(xml.subarray(2)) : new TextDecoder().decode(xml);
  const file = new Map<string, string>();
  const model = new Map<string, { file: string; refs: { to: string; live: boolean; virtual: boolean }[] }>();
  const roots: { of: string; recent: boolean }[] = [];
  let cur: string | null = null;
  for (const m of text.matchAll(/<(?:\w+:)?(swFile|swModel|swReference|swConfiguration)[\s/][^>]*/g)) {
    const tag = m[0];
    if (m[1] === "swFile") {
      const id = attr(tag, "id");
      const p = attr(tag, "swPath") || attr(tag, "swName");
      if (id && p !== null) file.set(id, p);
    } else if (m[1] === "swModel") {
      cur = attr(tag, "id");
      if (cur !== null) model.set(cur, { file: attr(tag, "swFileRef") ?? "", refs: [] });
    } else if (m[1] === "swReference") {
      const r = attr(tag, "swModelRef");
      if (cur !== null && r !== null) model.get(cur)!.refs.push({ to: r, live: attr(tag, "swSuppressed") !== "YES", virtual: attr(tag, "swIsVirtualComponent") === "YES" });
    } else {
      const r = attr(tag, "swModelRef");
      if (r !== null) roots.push({ of: r, recent: attr(tag, "swMostRecentConfiguration") === "YES" });
    }
  }
  const pathOf = (to: string) => file.get(model.get(to)?.file ?? "");
  // The configuration it was saved in. More than one and none marked: not guessed.
  const marked = roots.filter((r) => r.recent);
  const now = marked.length === 1 ? marked[0] : roots.length === 1 ? roots[0] : undefined;
  const shown = now && model.get(now.of);
  const count = new Map<string, number>();
  let virtualParts = 0;
  for (const c of shown?.refs ?? []) {
    if (!c.live) continue;
    const p = pathOf(c.to);
    const base = baseOf(p ?? "").toLowerCase();
    if (base.includes("^") || (c.virtual && !p)) virtualParts++;
    else if (base) count.set(base, (count.get(base) ?? 0) + 1);
  }
  const out: Counted[] = [];
  for (const r of roots) for (const c of model.get(r.of)?.refs ?? []) {
    const p = pathOf(c.to);
    if (p && stem(p) !== null) out.push({ path: p, quantity: shown ? (count.get(baseOf(p).toLowerCase()) ?? 0) : null });
  }
  return { refs: unique(out), virtualParts: shown ? virtualParts : null };
}

/** Paths as stored in the file. Null: no readable header, so nothing is known. */
export async function parseRefs(file: Uint8Array): Promise<string[] | null> {
  return (await parseRefCounts(file))?.refs.map((r) => r.path) ?? null;
}

/** The same, with how many of each there are. */
export async function parseRefCounts(file: Uint8Array): Promise<Counts | null> {
  const h = await stream(file, HEADER2, MAX_STREAM);
  if (!h) return null;
  const tree = await stream(file, TREE, MAX_TREE);
  return tree ? components(tree) : { refs: listed(h), virtualParts: null };
}

export interface VaultName { id: string; name: string; /** Folders from the top, lower case. */ dir: string[] }

/** How many folders, from the file upward, the stored path and the vault agree on. */
const agree = (a: string[], b: string[]): number => {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
};

/** The vault file a stored path means: the only one of that name, or the one whose folders match best. A tie is nobody. */
export function resolve(path: string, byName: ReadonlyMap<string, VaultName[]>): string | null {
  const parts = path.split(/[\\/]/);
  const list = byName.get((parts.pop() ?? "").toLowerCase()) ?? [];
  if (list.length === 1) return list[0]!.id;
  const dir = parts.map((x) => x.toLowerCase());
  const scored = list.map((f) => ({ f, n: agree(dir, f.dir) })).sort((a, b) => b.n - a.n);
  return scored.length && scored[0]!.n > 0 && scored[0]!.n > (scored[1]?.n ?? -1) ? scored[0]!.f.id : null;
}

export interface NamedRef { name: string; id: string | null; quantity?: number | null }

/**
 * What one version says. `contains`: what it is made of. `context`: for a part,
 * the assemblies it was modelled in, which it names but is not made of.
 * Names only: the stored paths are somebody's own folders.
 */
export function sortRefs(fileName: string, paths: readonly (string | Counted)[], byName: ReadonlyMap<string, VaultName[]>): { contains: NamedRef[]; context: NamedRef[] } {
  const part = /\.sldprt$/i.test(fileName);
  const out = { contains: [] as NamedRef[], context: [] as NamedRef[] };
  for (const x of paths) {
    const p = typeof x === "string" ? x : x.path;
    const name = baseOf(p);
    if (name.toLowerCase() === fileName.toLowerCase()) continue;
    (part && /\.sldasm$/i.test(name) ? out.context : out.contains).push({ name, id: resolve(p, byName), ...(typeof x === "string" ? {} : { quantity: x.quantity }) });
  }
  return out;
}
