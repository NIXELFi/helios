import { describe, expect, it } from "vitest";
import { swChanges, swKey } from "../services/swChanges";

const file = (id: string, name: string) => ({ id, name, folder_id: null, vault_id: "v" }) as never;
const st = (who: string) => ({ who, lock: who === "other" ? { user_id: "x", acquired_at: "" } : null }) as never;
const files = [file("p", "Upright.SLDPRT"), file("a", "Corner.SLDASM"), file("m", "Master.SLDASM"), file("q", "Hub.SLDPRT")];
const states = new Map([["p", st("me")], ["a", st("nobody")], ["m", st("other")], ["q", st("asking")]]);
const doc = (path: string, o = {}) => ({ path, dirty: true, readOnly: true, visible: false, ...o });
const run = (docs: ReturnType<typeof doc>[], root: string | null = "C:/Helios/SDM27") => swChanges(docs, files, [], root, states as never);

describe("swChanges", () => {
  it("names assemblies SolidWorks changed behind the part, somebody else's first", () => {
    const c = run([doc("C:\\Helios\\SDM27\\corner.sldasm"), doc("C:\\Helios\\SDM27\\Master.SLDASM", { visible: true }), doc("C:\\Helios\\SDM27\\Upright.SLDPRT")]);
    expect(c.map((x) => [x.file.id, x.st.who, x.open])).toEqual([["m", "other", true], ["a", "nobody", false]]);
  });
  it("says nothing about saved, mine, unknown, or outside the vault", () => {
    expect(run([doc("C:/Helios/SDM27/Corner.SLDASM", { dirty: false }), doc("C:/Helios/SDM27/Hub.SLDPRT"), doc("C:/Other/Corner.SLDASM"), doc("C:/Helios/SDM27 old/Corner.SLDASM")])).toEqual([]);
    expect(run([doc("C:/Helios/SDM27/Corner.SLDASM")], null)).toEqual([]);
  });
  it("the same set is not news, a new holder is", () => {
    const a = run([doc("C:/Helios/SDM27/Corner.SLDASM")]);
    expect(swKey(a)).toBe(swKey(run([doc("C:/Helios/SDM27/CORNER.SLDASM")])));
    expect(swKey([{ ...a[0]!, st: st("other") }])).not.toBe(swKey(a));
  });
});
