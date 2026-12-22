import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@helios/auth";
import { RECEIPT_MAX_BYTES, attachReceiptsOrUndo, uploadReceipts, withdrawReimbursement, type ReimbursementWithReceipts } from "../api";

const log: string[] = [];
/** What fails: an upload of this file, the row of this file, the withdrawal, a removal. */
let bad: { upload?: string; row?: string; lost?: string; rpc?: string; remove?: string } = {};
let rows: string[] = [];
const nameOf = (path: string) => path.replace(/^\d+\/[0-9a-f]+-/, "");
const client = {
  storage: { from: () => ({
    upload: async (path: string) => { const f = nameOf(path); log.push(`upload ${f}`); return { error: bad.upload === f ? { message: "storage is busy" } : null }; },
    remove: async (paths: string[]) => { log.push(`remove ${paths.map(nameOf).join()}`); if (bad.remove === "throw") throw new Error("offline"); return { error: bad.remove ? { message: bad.remove } : null }; },
  }) },
  schema: () => ({
    rpc: async (name: string) => { log.push(name); return { data: null, error: bad.rpc ? { message: bad.rpc } : null }; },
    from: () => ({
      insert: async (r: { object_path: string; file_name: string }) => {
        if (bad.row === r.file_name) return { data: null, error: { message: "not allowed" } };
        log.push(`row ${r.file_name}`); rows.push(r.object_path);
        return { data: null, error: bad.lost === r.file_name ? { message: "TypeError: Failed to fetch" } : null };
      },
      select: () => ({ eq: async (k: string, v: unknown) => ({ data: rows.filter((p) => (k === "object_path" ? p === v : p.startsWith(`${String(v)}/`))).map((object_path) => ({ object_path })), error: null }) }),
    }),
  }),
} as unknown as SupabaseClient;
const file = (name: string, type = "image/png", size = 3) => { const f = new File(["abc"], name, { type }); Object.defineProperty(f, "size", { value: size }); return f; };
beforeEach(() => { log.length = 0; bad = {}; rows = []; });

describe("withdrawing", () => {
  const r = { id: 7, reimbursement_receipts: [{ object_path: "7/ab-one.png" }] } as unknown as ReimbursementWithReceipts;
  it("a refusal leaves the receipts", async () => {
    bad.rpc = "only your own request, before an exec has looked at it";
    await expect(withdrawReimbursement(client, r)).rejects.toThrow(/before an exec/);
    expect(log).toEqual(["withdraw_reimbursement"]);
  });
  it("the files go after the request, and one that stays is no failure", async () => {
    await withdrawReimbursement(client, r);
    expect(log).toEqual(["withdraw_reimbursement", "remove one.png"]);
    for (const how of ["no", "throw"]) { bad.remove = how; await expect(withdrawReimbursement(client, r)).resolves.toBeUndefined(); }
  });
});

describe("sending several receipts", () => {
  it("looks at all of them before the first goes", async () => {
    await expect(uploadReceipts(client, 7, [file("a.png"), file("b.txt", "text/plain")])).rejects.toThrow(/b\.txt/);
    await expect(uploadReceipts(client, 7, [file("a.png"), file("c.png", "image/png", RECEIPT_MAX_BYTES + 1)])).rejects.toThrow(/c\.png is over/);
    expect(log).toEqual([]);
  });
  it("after a failure only the rest is sent again", async () => {
    let picked = [file("a.png"), file("b.png"), file("c.png")];
    const send = () => uploadReceipts(client, 7, picked, (f) => { picked = picked.filter((x) => x !== f); });
    bad.upload = "b.png";
    await expect(send()).rejects.toThrow("b.png: storage is busy");
    expect(picked.map((f) => f.name)).toEqual(["b.png", "c.png"]);
    bad = {};
    await send();
    expect(rows.map(nameOf)).toEqual(["a.png", "b.png", "c.png"]);
    expect(picked).toEqual([]);
  });
  it("a file whose row was refused is taken back; one whose answer was lost is looked for", async () => {
    bad.row = "a.png";
    await expect(uploadReceipts(client, 7, [file("a.png")])).rejects.toThrow(/not allowed/);
    expect(log).toEqual(["upload a.png", "remove a.png"]);
    log.length = 0; bad = { lost: "a.png" };
    await uploadReceipts(client, 7, [file("a.png")]);
    expect(log).toEqual(["upload a.png", "row a.png"]);
  });
  it("a new request still undoes all of it", async () => {
    bad.upload = "b.png";
    await expect(attachReceiptsOrUndo(client, 7, [file("a.png"), file("b.png")], false)).rejects.toThrow("b.png: storage is busy. Nothing was sent; try again.");
    expect(log).toEqual(["upload a.png", "row a.png", "upload b.png", "remove a.png", "withdraw_reimbursement"]);
  });
});
