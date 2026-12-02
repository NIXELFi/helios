import { afterEach, describe, expect, it } from "vitest";
import { guardStrayDrops } from "../strayDrops";

const OWN = "application/x-helios-vault-files";
const over = (types: string[]) => { const e = new Event("dragover", { bubbles: true, cancelable: true }) as Event & { dataTransfer: { types: string[]; dropEffect: string } }; e.dataTransfer = { types, dropEffect: "copy" }; return e; };
let off = () => {};
afterEach(() => off());

describe("a drag over nothing that takes it", () => {
  it("is no navigation, and one of our own is not taken", () => {
    off = guardStrayDrops();
    const own = over(["Files", OWN]);
    document.body.dispatchEvent(own);
    expect(own.defaultPrevented).toBe(true);
    expect(own.dataTransfer.dropEffect).toBe("none");
    const other = over(["Files"]);
    document.body.dispatchEvent(other);
    expect(other.defaultPrevented).toBe(true);
    expect(other.dataTransfer.dropEffect).toBe("copy");
  });
  it("what somebody takes is theirs", () => {
    off = guardStrayDrops();
    const e = over(["Files", OWN]);
    const take = (x: Event) => x.preventDefault();
    document.body.addEventListener("dragover", take);
    document.body.dispatchEvent(e);
    document.body.removeEventListener("dragover", take);
    expect(e.dataTransfer.dropEffect).toBe("copy");
  });
});
