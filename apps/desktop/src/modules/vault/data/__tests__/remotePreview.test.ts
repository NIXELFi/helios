import { describe, expect, it, vi } from "vitest";
vi.mock("@helios/auth", () => ({ useSupabaseClient: () => null }));
import { remotePreviewOf } from "../remotePreview";

const client = (data: unknown) => ({ functions: { invoke: vi.fn(async () => ({ data, error: null })) } }) as never;

describe("what the server says about a picture", () => {
  it("there is none: kept for good", async () => {
    expect(await remotePreviewOf(client({ status: "none", why: "it holds no picture" })).cut("a")).toEqual({ png: null, drawing: false });
  });
  it("too large today, or an archived vault: not kept", async () => {
    for (const why of ["too large", "its vault is archived"]) expect(await remotePreviewOf(client({ status: "none", why })).cut("a")).toBeNull();
  });
  it("many at once: an archived one is not in the answer", async () => {
    const got = await remotePreviewOf(client({ pictures: [{ sha256: "a", status: "none", why: "its vault is archived" }, { sha256: "b", status: "ready", png: "QUJD" }, { sha256: "c", status: "todo" }] })).kept(["a", "b", "c"]);
    expect([...got!.keys()]).toEqual(["b"]);
  });
});
