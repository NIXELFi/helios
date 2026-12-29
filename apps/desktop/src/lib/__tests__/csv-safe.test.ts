import { expect, it } from "vitest";
import { noFormula } from "../csv-safe";
import { csvField } from "../../modules/pm/lib/taskHistoryCsv";

it.each(["=HYPERLINK(\"x\")", "+1+cmd", "-2+3", "@SUM(A1)", "\t=1", "\r=1"])("%j becomes text", (s) => {
  expect(noFormula(s)).toBe(`'${s}`);
  expect(csvField(s).replace(/^"/, "").startsWith("'")).toBe(true);
});
it.each(["-4.2", "+7", "-1.5e-3", "-.5", "-", "+", "Brake pedal", "", "a=b"])("%j stays as it is", (s) => expect(noFormula(s)).toBe(s));
