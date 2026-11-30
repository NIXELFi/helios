import { expect, it } from "vitest";
import { untitled } from "../untitled";

it("a first heading that repeats the title is not drawn twice", () => {
  expect(untitled("# Upright design\n\nWall 3 mm.", "Upright design")).toBe("Wall 3 mm.");
  expect(untitled("\n# **Upright** Design #\ntext", "Upright design")).toBe("text");
});
it("any other first heading stays", () => {
  for (const b of ["# Loads\ntext", "## Upright design\ntext", "text\n# Upright design"]) expect(untitled(b, "Upright design")).toBe(b);
});
