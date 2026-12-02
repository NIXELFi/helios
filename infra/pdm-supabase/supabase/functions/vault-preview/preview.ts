/**
 * Cuts the picture SolidWorks saved inside a part, assembly or drawing out of
 * its bytes. Port of crates/pdm-sw-parser/src/preview.rs for the 2015 and later
 * format; older (OLE) files answer null. No dependencies: runs in Deno and Node.
 */

export const TAIL_BYTES = 24 * 1024 * 1024;
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const MARKER = [0x14, 0x00, 0x06, 0x00, 0x08, 0x00];
const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const HEADER = 26;
const NAME = new TextEncoder().encode("PreviewPNG");
const MAX_PNG = 8 * 1024 * 1024;
const MAX_EDGE = 2048;
const MAX_CANDIDATES = 256;

/** Cuts a stream to its first 8 bytes and its last `keep`, however long it is. */
export async function headAndTail(body: ReadableStream<Uint8Array>, keep = TAIL_BYTES): Promise<{ head: Uint8Array; tail: Uint8Array; length: number }> {
  const head = new Uint8Array(8);
  let length = 0;
  const parts: Uint8Array[] = [];
  let held = 0;
  const reader = body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (length < 8) head.set(value.subarray(0, 8 - length), length);
    length += value.length;
    parts.push(value);
    held += value.length;
    while (parts.length > 1 && held - parts[0]!.length >= keep) held -= parts.shift()!.length;
  }
  const all = new Uint8Array(held);
  let o = 0;
  for (const p of parts) {
    all.set(p, o);
    o += p.length;
  }
  return { head, tail: held > keep ? all.subarray(held - keep) : all, length };
}

const starts = (b: Uint8Array, at: number, want: ArrayLike<number>) => {
  if (at < 0 || at + want.length > b.length) return false;
  for (let i = 0; i < want.length; i++) if (b[at + i] !== want[i]) return false;
  return true;
};

let table: Uint32Array | null = null;
export function crc32(b: Uint8Array): number {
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

/** Inflates to exactly `size` bytes, or null. Never holds more than one byte over. */
async function inflate(packed: Uint8Array, size: number, crc: number): Promise<Uint8Array | null> {
  // As a gzip member, which every runtime can read (raw deflate is newer).
  const wrapped = new Uint8Array(packed.length + 18);
  wrapped.set([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 255]);
  wrapped.set(packed, 10);
  const foot = new DataView(wrapped.buffer, packed.length + 10);
  foot.setUint32(0, crc, true);
  foot.setUint32(4, size, true);
  const ds = new DecompressionStream("gzip");
  const w = ds.writable.getWriter();
  // A decoy fails on either side; both are the same answer.
  w.write(wrapped as BufferSource).then(() => w.close()).catch(() => {});
  const out = new Uint8Array(size);
  let n = 0;
  const r = ds.readable.getReader() as ReadableStreamDefaultReader<Uint8Array>;
  try {
    for (;;) {
      const { done, value } = await r.read();
      if (done) break;
      if (n + value.length > size || (n === 0 && value.length >= 8 && !starts(value, 0, PNG_MAGIC))) {
        await r.cancel().catch(() => {});
        return null;
      }
      out.set(value, n);
      n += value.length;
    }
  } catch {
    return null;
  }
  return n === size ? out : null;
}

export function pngOk(png: Uint8Array): boolean {
  if (png.length < 67 || png.length > MAX_PNG || !starts(png, 0, PNG_MAGIC) || !starts(png, 12, [0x49, 0x48, 0x44, 0x52])) return false;
  const d = new DataView(png.buffer, png.byteOffset);
  const w = d.getUint32(16);
  const h = d.getUint32(20);
  return w >= 1 && w <= MAX_EDGE && h >= 1 && h <= MAX_EDGE;
}

/** The PNG, or null when there is none to be found in these bytes. */
export async function extractPreview(head: Uint8Array, tail: Uint8Array): Promise<Uint8Array | null> {
  if (starts(head, 0, OLE)) return null;
  const key = head[7]! & 7;
  const needle = NAME.map((b) => ((b >> key) | (b << (8 - key))) & 255);
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  let tried = 0;
  // From the end: SolidWorks writes the picture after the geometry.
  for (let at = tail.lastIndexOf(needle[0]!); at >= HEADER && tried < MAX_CANDIDATES; at = tail.lastIndexOf(needle[0]!, at - 1)) {
    if (!starts(tail, at, needle)) continue;
    const h = at - HEADER;
    if (!starts(tail, h, MARKER) || view.getUint32(h + 22, true) !== NAME.length) continue;
    const crc = view.getUint32(h + 10, true);
    const csize = view.getUint32(h + 14, true);
    const usize = view.getUint32(h + 18, true);
    const from = at + needle.length;
    if (csize === 0 || usize < 67 || usize > MAX_PNG || from + csize > tail.length) continue;
    tried++;
    const png = await inflate(tail.subarray(from, from + csize), usize, crc);
    if (png && crc32(png) === crc && pngOk(png)) return png;
  }
  return null;
}
