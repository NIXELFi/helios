// The edge function vault-refs reads references out of SolidWorks bytes. Built here from scratch: no real part is in the repository.
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { crc32 } from "../../../../infra/pdm-supabase/supabase/functions/vault-preview/preview";
import { parseRefs, resolve, sortRefs, type VaultName } from "../../../../infra/pdm-supabase/supabase/functions/vault-refs/refs";

const u32 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
const s = (t: string): number[] => [0xff, 0xfe, 0xff, ...(t.length < 255 ? [t.length] : [0xff, t.length & 255, t.length >> 8]), ...[...t].flatMap((c) => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8])];
const rec = (p: string, tail: string[]) => [...s(p), ...s(p.split("\\").pop()!.replace(/\.[^.]+$/, "")), 1, 2, 3, ...tail.flatMap(s)];
const REF = ["", "", "", ""];
const ME = ["", "", "", "Default"];
const ascii = (t: string) => [...new TextEncoder().encode(t)];
function put(name: string, body: number[], key: number): number[] {
  const b = Uint8Array.from(body);
  const z = deflateRawSync(b);
  return [0x14, 0, 6, 0, 8, 0, 0, 0, 0, 0, ...u32(crc32(b)), ...u32(z.length), ...u32(b.length), ...u32(name.length), ...ascii(name).map((x) => ((x >> key) | (x << (8 - key))) & 255), ...z];
}
const file = (list: number[] | null, key = 4, tree?: string) => Uint8Array.from([0, 0, 0, 0, 0, 0, 0, key, ...Array(40).fill(9), ...put("Header2", [...ascii("moHeader_c"), ...s("someone"), ...(list ? [...ascii("moExtObjectList_c"), 1, 0, ...list] : [])], key), ...(tree ? put("swXmlContents/COMPINSTANCETREE", ascii(tree), key) : [])]);

describe("vault-refs", () => {
  it("reads a part, a renamed part, a drawing, and an assembly by its tree", async () => {
    for (const key of [0, 4, 7]) expect(await parseRefs(file([...rec("G:\\a\\Master.SLDASM", REF), ...rec("G:\\old.SLDPRT", ME)], key))).toEqual(["G:\\a\\Master.SLDASM"]);
    expect(await parseRefs(file([...rec("G:\\a\\Bracket.SLDPRT", REF), ...Array(6).fill("").flatMap(s)]))).toEqual(["G:\\a\\Bracket.SLDPRT"]);
    const xml = '<d:swFile id="f1" swPath="C:\\a\\Corner.SLDASM"/><d:swFile id="f2" swPath="C:\\a\\Nut (A &amp; S).SLDPRT"/><d:swFile id="f3" swPath="C:\\t\\V^Corner.SLDPRT"/><d:swFile id="f4" swPath="C:\\a\\Deep.SLDPRT"/><d:swModel id="m1" swFileRef="f1"><d:swReference swModelRef="m2"/><d:swReference swModelRef="m2"/><d:swReference swModelRef="m3"/></d:swModel><d:swModel id="m2" swFileRef="f2"><d:swReference swModelRef="m4"/></d:swModel><d:swModel id="m3" swFileRef="f3"/><d:swModel id="m4" swFileRef="f4"/><d:swConfiguration swName="Default" swModelRef="m1"/>';
    expect(await parseRefs(file([...rec("G:\\a\\Gone.SLDPRT", REF), ...rec("G:\\a\\Corner.SLDASM", ME)], 4, xml))).toEqual(["C:\\a\\Nut (A & S).SLDPRT"]);
  });
  it("no list is none; not readable is not none", async () => {
    expect(await parseRefs(file(null))).toEqual([]);
    expect(await parseRefs(new Uint8Array())).toBeNull();
    expect(await parseRefs(file(null).slice(0, -6))).toBeNull();
  });
  const by = (l: VaultName[]) => { const m = new Map<string, VaultName[]>(); for (const f of l) m.set(f.name.toLowerCase(), [...(m.get(f.name.toLowerCase()) ?? []), f]); return m; };
  const names = by([{ id: "a", name: "Hub.SLDPRT", dir: ["suspension", "front"] }, { id: "b", name: "hub.sldprt", dir: ["suspension", "rear"] }, { id: "c", name: "Master.SLDASM", dir: [] }, { id: "d", name: "Same.SLDPRT", dir: ["x"] }, { id: "e", name: "Same.SLDPRT", dir: ["y"] }]);
  it("tells two files of one name apart by their folders, and does not guess", () => {
    expect(resolve("G:\\SDM-27\\Suspension\\Rear\\Hub.SLDPRT", names)).toBe("b");
    expect(resolve("C:\\elsewhere\\MASTER.sldasm", names)).toBe("c");
    expect(resolve("C:\\z\\Same.SLDPRT", names)).toBeNull();
    expect(resolve("C:\\z\\None.SLDPRT", names)).toBeNull();
  });
  it("keeps what a part is made of apart from where it was modelled, and no folders", () => {
    expect(sortRefs("Tab.SLDPRT", ["C:\\Users\\someone\\Master.SLDASM", "C:\\Users\\someone\\front\\Hub.SLDPRT", "C:\\q\\Tab.SLDPRT"], names)).toEqual({ contains: [{ name: "Hub.SLDPRT", id: "a" }], context: [{ name: "Master.SLDASM", id: "c" }] });
    expect(sortRefs("Top.SLDASM", ["C:\\Master.SLDASM"], names).contains).toEqual([{ name: "Master.SLDASM", id: "c" }]);
  });
});
