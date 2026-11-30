import { describe, expect, it, vi } from "vitest";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
import { contextOf, inContextOf, serverContext } from "../../../modules/vault/data/useInContext";
import { filesOf } from "../services/inContext";

const f = (id: string, name: string, deleted_at: string | null = null) => ({ id, name, deleted_at }) as never;
const server = (status: string | null, rows: unknown[], error: unknown = null) => ({
  from: (t: string) => ({ select: () => ({ eq: () => (t === "ref_reads" ? { maybeSingle: async () => ({ data: status ? { status } : null, error }) } : Promise.resolve({ data: rows, error: null })) }) }),
}) as never;
const at = (o = {}) => ({ versionId: "v1", path: "/v/Tab.SLDPRT", sha: "ef", changed: false, ...o });

describe("in context", () => {
  it("names assemblies once, reads a version once, and passes a failure on", async () => {
    invoke.mockResolvedValueOnce(["C:\\Users\\x\\Master.SLDASM", "D:/y/master.sldasm", "C:\\x\\Tab-L.SLDPRT"]);
    expect(await inContextOf("/v/Tab.SLDPRT", "AB")).toEqual(["master.sldasm"]);
    expect(await inContextOf("/v/Tab.SLDPRT", "ab")).toEqual(["master.sldasm"]);
    expect(invoke).toHaveBeenCalledTimes(1);
    invoke.mockRejectedValueOnce(new Error("locked"));
    await expect(inContextOf("/v/Other.SLDPRT", "cd")).rejects.toThrow("locked");
  });
  it("needs nothing here when the server has read it", async () => {
    invoke.mockClear();
    const c = server("ok", [{ assembly_name: "Master.SLDASM", assembly_file_id: "a" }]);
    expect(await contextOf(c, at({ path: null }))).toEqual([{ name: "Master.SLDASM", fileId: "a" }]);
    expect(await contextOf(server("ok", []), at())).toEqual([]);
    expect(invoke).not.toHaveBeenCalled();
  });
  it("an unread, unreadable or older server is not an answer: the copy here is", async () => {
    invoke.mockResolvedValue(["C:/x/Local.SLDASM"]);
    for (const c of [server(null, []), server("too_large", []), server(null, [], { code: "42P01" })]) {
      expect(await serverContext(c, "v1")).toBeNull();
      expect(await contextOf(c, at())).toEqual([{ name: "Local.SLDASM", fileId: null }]);
    }
    expect(await contextOf(server("ok", [{ assembly_name: "Old.SLDASM", assembly_file_id: null }]), at({ changed: true }))).toEqual([{ name: "Local.SLDASM", fileId: null }]);
    expect(await contextOf(null, at({ path: null }))).toEqual([]);
  });
  it("is a file of the vault by id, or when one live file has the name", () => {
    const files = [f("a", "Master.SLDASM"), f("b", "Two.SLDASM"), f("c", "two.sldasm"), f("d", "Gone.SLDASM", "2026-01-01")];
    const by = new Map(files.map((x: any) => [x.id, x]));
    const r = (name: string, fileId: string | null = null) => ({ name, fileId });
    expect(filesOf([r("MASTER.sldasm"), r("Two.SLDASM"), r("Gone.SLDASM"), r("None.SLDASM"), r("two.sldasm", "c"), r("Gone.SLDASM", "d")], files, by as never).map((x) => x.id)).toEqual(["a", "c"]);
  });
});
