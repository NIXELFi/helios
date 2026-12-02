import type { Preset } from "../../../modules/cfd/lib/presets";
const NOTE: Record<string, string> = {
  none: "The file exactly as it is.",
  "option-b": "The team's checked set. It replaces seven physics values of the file for every run.",
  "option-b-two-zone": "Option B with two zone burning. Closer on long 4-1 exhausts like SDM25.",
  "option-b-weno5": "Option B with a finer pipe solver. About 60 percent slower, little difference on this engine.",
};
export const runPrefsNote = (p: Preset): string => NOTE[p.id] ?? p.tagline;
