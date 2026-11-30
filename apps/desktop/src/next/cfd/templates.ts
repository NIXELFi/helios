import { TEMPLATES as SHIPPED } from "../../modules/cfd/editor/templates/templates";
const NAME: Record<string, string> = { sdm26: "SDM26", sdm25: "SDM25", blank: "Blank" };
export const TEMPLATES = SHIPPED.map((t) => ({ id: t.id, name: NAME[t.id] ?? t.name, raw: t.raw, file: t.id === "blank" ? "new_design" : `${t.id}_new` }));
