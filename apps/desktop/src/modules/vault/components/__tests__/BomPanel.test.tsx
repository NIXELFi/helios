import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { BomPanel } from "../BomPanel";

afterEach(cleanup);
const show = (quantity: number | null, own: number | null = null) => {
  const graph = { files: new Map([["top", { name: "Top.SLDASM", massGrams: own }], ["a", { name: "a.SLDPRT", massGrams: 100 }]]), refs: new Map([["top", [{ childFileId: "a", childPathHint: "a.SLDPRT", quantity }]]]) };
  return render(<BomPanel fileId={"top" as never} fileName="Top.SLDASM" graph={graph} onClose={() => {}} />).container;
};

it("counts pieces and mass", () => {
  const c = show(4);
  expect(c.textContent).toContain("4 instances");
  expect(c.textContent).toContain("Total mass: 400 g");
});
it("says at least where nobody counted, or what the assembly says of itself", () => {
  const c = show(null);
  expect(c.textContent).toContain("at least 1 instances");
  expect(c.textContent).toContain("Total mass: at least 100 g");
  fireEvent.click(screen.getByText("Structure"));
  expect(c.textContent).toContain("\u22651");
  cleanup();
  expect(show(null, 450).textContent).toContain("Total mass: 450 g");
});
it("leaves out what is suppressed, and says so when that is all", () => {
  expect(show(0).textContent).toContain("All parts in it are suppressed");
});
