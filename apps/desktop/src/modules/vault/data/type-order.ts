// The order a list has when nobody chose one: by type. Both looks.

import { extOf } from "./leave-out";

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
type Named = { name: string; id: string };
export const byName = (a: Named, b: Named): number => collator.compare(a.name, b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Assemblies, then the parts they are made of, then drawings, then CAD of other
 *  programs. Everything else after them, format by format. */
const KIND: Record<string, number> = {
  sldasm: 0, asmdot: 0, sldprt: 1, prtdot: 1, slddrw: 2, drwdot: 2,
  step: 3, stp: 3, iges: 3, igs: 3, x_t: 3, x_b: 3, sat: 3, "3mf": 3, stl: 3, dxf: 3, dwg: 3,
};
const OTHER = 4;
export const kindRank = (name: string): number => KIND[extOf(name) ?? ""] ?? OTHER;
export const byType = (a: Named, b: Named): number => {
  const k = kindRank(a.name) - kindRank(b.name);
  if (k) return k;
  return (kindRank(a.name) >= OTHER ? collator.compare(extOf(a.name) ?? "", extOf(b.name) ?? "") : 0) || byName(a, b);
};
