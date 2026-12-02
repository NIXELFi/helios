import { describe, expect, it } from "vitest";
import { plainNotes } from "../UpdateModal";

describe("plainNotes", () => {
  it("turns the changelog section into plain lines", () => {
    const md = "### Added\n- Drag **files** into `SOLIDWORKS`.\n- See [the guide](https://x).\n\n---\n### Fixed\n- A bug.";
    expect(plainNotes(md)).toBe("ADDED\n• Drag files into SOLIDWORKS.\n• See the guide.\n\nFIXED\n• A bug.");
  });

  it("is empty for no notes", () => {
    expect(plainNotes(null)).toBe("");
    expect(plainNotes("  \n")).toBe("");
  });
});
