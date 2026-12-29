import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BUNDLED_PLUGINS } from "../bundled";

const PUBLIC = path.resolve(__dirname, "../../../../public");

describe("add-ons that come with Helios", () => {
  // The classic look shows the version written in bundled.ts, the new look and the
  // add-on itself the one in the manifest.
  it.each(BUNDLED_PLUGINS.map((b) => [b.name, b] as const))("%s says one version everywhere", (_name, b) => {
    const manifest = JSON.parse(readFileSync(path.join(PUBLIC, b.baseUrl, "manifest.json"), "utf8"));
    expect(manifest.id).toBe(b.id);
    expect(b.version).toBe(manifest.version);
  });
});
