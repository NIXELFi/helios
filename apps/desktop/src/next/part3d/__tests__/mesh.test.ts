import { describe, expect, it } from "vitest";
import { hasShape, meshNote, parseModel, parseReply } from "../mesh";
import { samplePoints } from "../renderer";
import { buffer, reply } from "./fixture";

const SHA = "ab".repeat(32);

describe("HM3D", () => {
  it("reads a reply", () => {
    const r = parseReply(reply(SHA))!;
    expect(r.sha256).toBe(SHA);
    expect(r.model.meshes[0]).toMatchObject({ vertexCount: 4, opaque: 6, sharp: 4, instances: 2, wide: 2 });
    expect(hasShape(r.model)).toBe(true);
    expect(parseReply(reply("0".repeat(64)))!.sha256).toBeNull();
    expect(parseReply(new ArrayBuffer(0))).toBeNull();
    expect(parseReply(null)).toBeNull();
  });

  it("refuses anything that points outside", () => {
    expect(() => parseModel(new Uint8Array(4))).toThrow();
    expect(() => parseModel(buffer({}, 8))).toThrow(/outside/);
    const t = (i: number, v: unknown) => {
      const row: unknown[] = [0, 4, 160, 6, 0, 172, 4, 0, 2, 64, 2, [0, 0, 0], [1, 1, 1]];
      row[i] = v;
      return buffer({ meshes: [row] });
    };
    expect(() => parseModel(t(1, 4))).not.toThrow();
    for (const [i, v] of [[0, 1 << 30], [1, -1], [2, 161], [3, 1e12], [8, 3], [9, 65], [10, 1e9], [11, [0, 0]], [12, [1, null, 1]]] as const) expect(() => parseModel(t(i, v))).toThrow();
    const v2 = buffer();
    v2[4] = 2;
    expect(() => parseModel(v2)).toThrow(/version/);
  });

  it("says in facts what is not there", () => {
    const m = (o: Record<string, unknown>) => parseModel(buffer(o));
    expect(meshNote(m({}))).toBeNull();
    expect(meshNote(m({ missing: 12 }))).toBe("12 parts not shown.");
    expect(meshNote(m({ missing: 1, dropped: 40 }))).toBe("1 part not shown, 40 tiny parts left out.");
    expect(meshNote(m({ status: "empty", meshes: [], triangles: 0 }))).toBe("Sketches only, nothing to show.");
    expect(meshNote(null, "nostream")).toMatch(/Open and save it in SolidWorks/);
    expect(meshNote(null, "loading")).toBeNull();
  });

  it("samples points for framing, without what is parked far away", () => {
    const all = samplePoints(parseModel(buffer()));
    const xs = [...all].filter((_, i) => i % 3 === 0);
    expect(Math.max(...xs)).toBeCloseTo(0.6, 5);
    const near = samplePoints(parseModel(buffer({ focus: [-0.01, -0.01, -0.01, 0.2, 0.3, 0.4] })));
    expect(Math.max(...[...near].filter((_, i) => i % 3 === 0))).toBeCloseTo(0.1, 5);
  });
});
