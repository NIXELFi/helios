// The edge function vault-preview cuts pictures out of SolidWorks bytes. Built here from scratch: no real part is in the repository.
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { crc32, extractPreview, headAndTail, pngOk } from "../../../../infra/pdm-supabase/supabase/functions/vault-preview/preview";

const u32 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
function png(w = 40, h = 30): Uint8Array {
  const be = (n: number) => [...u32(n)].reverse();
  return Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...be(13), 0x49, 0x48, 0x44, 0x52, ...be(w), ...be(h), 8, 6, 0, 0, 0, ...Array.from({ length: 80 }, (_, i) => i)]);
}
function record(p: Uint8Array, key: number, o: { crc?: number; usize?: number } = {}): number[] {
  const packed = deflateRawSync(p);
  const name = [...new TextEncoder().encode("PreviewPNG")].map((b) => ((b >> key) | (b << (8 - key))) & 255);
  return [0x14, 0, 6, 0, 8, 0, 1, 2, 3, 4, ...u32(o.crc ?? crc32(p)), ...u32(packed.length), ...u32(o.usize ?? p.length), ...u32(10), ...name, ...packed];
}
const HEAD = (key: number) => [1, 2, 3, 4, 5, 6, 7, key];
const run = async (bytes: number[], chunk = 7, keep?: number) => {
  const all = Uint8Array.from(bytes);
  const body = new ReadableStream<Uint8Array>({ start(c) { for (let i = 0; i < all.length; i += chunk) c.enqueue(all.slice(i, i + chunk)); c.close(); } });
  const { head, tail, length } = await headAndTail(body, keep);
  expect(length).toBe(all.length);
  return extractPreview(head, tail);
};

describe("vault-preview", () => {
  it("finds the picture, whatever the key and the chunks", async () => {
    for (const key of [0, 3, 4, 7]) expect(await run([...HEAD(key), ...Array(500).fill(9), ...record(png(), key), ...Array(90).fill(1)], 11)).toEqual(png());
  });
  it("keeps only the end of a long file", async () => {
    expect(await run([...HEAD(4), ...Array(5000).fill(9), ...record(png(), 4)], 64, 800)).toEqual(png());
  });
  it("is not taken in by decoys, a wrong checksum, or a lying size", async () => {
    const noise = Uint8Array.from({ length: 200 }, (_, i) => (i * 37) & 255);
    expect(await run([...HEAD(4), ...record(png(), 4), ...record(noise, 4), ...record(png(), 4, { crc: 5 }), ...record(png(), 4, { usize: 70 })])).toEqual(png());
    expect(await run([...HEAD(4), ...record(png(), 4, { crc: 5 })])).toBeNull();
    expect(await run([...HEAD(4), ...record(png(9000, 10), 4)])).toBeNull();
  });
  it("old containers, empty files and cut files have none", async () => {
    expect(await run([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...record(png(), 0)])).toBeNull();
    expect(await run([])).toBeNull();
    expect(await run([...HEAD(4), ...record(png(), 4).slice(0, -4)])).toBeNull();
    expect(pngOk(new Uint8Array(3))).toBe(false);
  });
});
