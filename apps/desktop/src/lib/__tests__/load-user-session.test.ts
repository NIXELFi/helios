import { expect, test, vi } from "vitest";

const fs = vi.hoisted(() => ({ readFile: vi.fn(async () => new Uint8Array()), stat: vi.fn(async () => ({ size: 1 })) }));
vi.mock("@tauri-apps/plugin-fs", () => fs);
vi.mock("@tauri-apps/api/path", () => ({ resolveResource: async (p: string) => p }));
const head = '"Format","MoTeC CSV File"\n"Venue","North Lot"\n"Time","Ground Speed"\n"s","km/h"\n0,36\n';
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async () => {
    const json = new TextEncoder().encode(JSON.stringify({ rate_groups: [], warnings: [], duration_us: 0, head }));
    const out = new Uint8Array(4 + json.length);
    new DataView(out.buffer).setUint32(0, json.length, true);
    out.set(json, 4);
    return out.buffer;
  },
}));
import { loadUserSession } from "../load-user-session";

test("what the file says about itself comes with the load, without reading the file again", async () => {
  const s = await loadUserSession("/logs/run.csv", "#fff");
  expect(s.facts?.venue).toBe("North Lot");
  expect(fs.readFile).not.toHaveBeenCalled();
});
