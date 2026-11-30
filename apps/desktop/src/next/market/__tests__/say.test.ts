import { expect, it } from "vitest";
import { say } from "../model";

it("never prints a program's own error", () => {
  expect(say(new TypeError("Cannot read properties of null (reading 'texts')"))).not.toMatch(/properties|null|texts/);
  expect(say(new Error("editor role required"))).toBe("Editor role required.");
});
