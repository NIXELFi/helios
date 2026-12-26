import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createTestUser,
  resetAuthUsers,
  serviceClient,
  setRole,
  signInAs,
  uniqueEmail,
} from "./setup.js";

async function seedVault(adminId: string): Promise<{ vaultId: string; folderId: string }> {
  const svc = serviceClient();
  const { data: v } = await svc
    .from("vaults")
    .insert({ name: `v-${Date.now()}-${Math.floor(Math.random() * 1e6)}`, created_by: adminId })
    .select().single();
  const { data: folder } = await svc
    .from("folders").insert({ vault_id: v!.id, name: "parts" }).select().single();
  return { vaultId: v!.id, folderId: folder!.id };
}

async function addFile(vaultId: string, folderId: string, name: string): Promise<string> {
  const svc = serviceClient();
  const { data: f } = await svc
    .from("files").insert({ vault_id: vaultId, folder_id: folderId, name }).select().single();
  return f!.id;
}

/** Acquire a lock + check in `fileId`, returning the new version id. */
async function checkIn(client: any, editorId: string, fileId: string, sha: string): Promise<string> {
  await client.from("locks").insert({ file_id: fileId, user_id: editorId });
  const { data, error } = await client.rpc("pdm_check_in", {
    p_file_id: fileId, p_sha256: sha, p_size: 1, p_comment: null,
  });
  if (error) throw new Error(error.message);
  return data.id;
}

describe("pdm.record_refs()", () => {
  beforeEach(async () => { await resetAuthUsers(); });
  afterEach(async () => { await resetAuthUsers(); });

  it("records a resolved child ref pinned to the child's latest version", async () => {
    const admin = await createTestUser(uniqueEmail("admin"));
    await setRole(admin.id, "admin");
    const editor = await createTestUser(uniqueEmail("editor"));
    await setRole(editor.id, "editor");
    const { vaultId, folderId } = await seedVault(admin.id);
    const childId = await addFile(vaultId, folderId, "frame-rail.sldprt");
    const parentId = await addFile(vaultId, folderId, "asm.sldasm");

    const c = await signInAs(editor.email!);
    const childVer = await checkIn(c, editor.id, childId, "c".repeat(64));
    const parentVer = await checkIn(c, editor.id, parentId, "d".repeat(64));

    const { data, error } = await c.rpc("pdm_record_refs", {
      p_parent_version_id: parentVer,
      p_child_hints: ["..\\parts\\frame-rail.sldprt"],
    });
    expect(error).toBeNull();
    expect(data).toBe(1);

    const svc = serviceClient();
    const { data: rows } = await svc.from("refs").select("*").eq("parent_version_id", parentVer);
    expect(rows).toHaveLength(1);
    expect(rows![0].child_file_id).toBe(childId);
    expect(rows![0].child_version_id).toBe(childVer);
  });

  it("keeps an unresolved hint (no matching file) with NULL child ids", async () => {
    const admin = await createTestUser(uniqueEmail("admin"));
    await setRole(admin.id, "admin");
    const editor = await createTestUser(uniqueEmail("editor"));
    await setRole(editor.id, "editor");
    const { vaultId, folderId } = await seedVault(admin.id);
    const parentId = await addFile(vaultId, folderId, "asm.sldasm");

    const c = await signInAs(editor.email!);
    const parentVer = await checkIn(c, editor.id, parentId, "e".repeat(64));

    const { data } = await c.rpc("pdm_record_refs", {
      p_parent_version_id: parentVer,
      p_child_hints: ["..\\parts\\does-not-exist.sldprt"],
    });
    expect(data).toBe(1);

    const svc = serviceClient();
    const { data: rows } = await svc.from("refs").select("*").eq("parent_version_id", parentVer);
    expect(rows).toHaveLength(1);
    expect(rows![0].child_file_id).toBeNull();
    expect(rows![0].child_version_id).toBeNull();
    expect(rows![0].child_path_hint).toMatch(/does-not-exist\.sldprt/);
  });

  it("rejects recording refs for a version the caller did not author", async () => {
    const admin = await createTestUser(uniqueEmail("admin"));
    await setRole(admin.id, "admin");
    const editor = await createTestUser(uniqueEmail("editor"));
    await setRole(editor.id, "editor");
    const other = await createTestUser(uniqueEmail("other"));
    await setRole(other.id, "editor");
    const { vaultId, folderId } = await seedVault(admin.id);
    const parentId = await addFile(vaultId, folderId, "asm.sldasm");

    const c = await signInAs(editor.email!);
    const parentVer = await checkIn(c, editor.id, parentId, "f".repeat(64));

    const oc = await signInAs(other.email!);
    const { error } = await oc.rpc("pdm_record_refs", {
      p_parent_version_id: parentVer, p_child_hints: [],
    });
    expect(error).not.toBeNull();
    expect(error!.message).toMatch(/not authorized/i);
  });

  it("ignores a soft-deleted same-named file when resolving (v4.4.6)", async () => {
    // A previously-deleted file with the same basename must NOT make the live
    // name look ambiguous: the ref should still resolve to the single LIVE file.
    const admin = await createTestUser(uniqueEmail("admin"));
    await setRole(admin.id, "admin");
    const editor = await createTestUser(uniqueEmail("editor"));
    await setRole(editor.id, "editor");
    const { vaultId, folderId } = await seedVault(admin.id);

    // Tombstone an old same-named child in a SEPARATE folder (the unique
    // (folder_id, name) index covers tombstones, so the live copy lives in its
    // own folder), then add the live one. Resolution is vault-scoped by basename.
    const svc = serviceClient();
    const { data: oldFolder } = await svc
      .from("folders").insert({ vault_id: vaultId, name: "old-parts" }).select().single();
    const deadId = await addFile(vaultId, oldFolder!.id, "frame-rail.sldprt");
    await svc.from("files").update({ deleted_at: new Date().toISOString(), deleted_by: admin.id }).eq("id", deadId);
    const liveId = await addFile(vaultId, folderId, "frame-rail.sldprt");
    const parentId = await addFile(vaultId, folderId, "asm.sldasm");

    const c = await signInAs(editor.email!);
    const liveVer = await checkIn(c, editor.id, liveId, "1".repeat(64));
    const parentVer = await checkIn(c, editor.id, parentId, "2".repeat(64));

    const { data, error } = await c.rpc("pdm_record_refs", {
      p_parent_version_id: parentVer,
      p_child_hints: ["..\\parts\\frame-rail.sldprt"],
    });
    expect(error).toBeNull();
    expect(data).toBe(1);

    const { data: rows } = await svc.from("refs").select("*").eq("parent_version_id", parentVer);
    expect(rows).toHaveLength(1);
    expect(rows![0].child_file_id).toBe(liveId);
    expect(rows![0].child_version_id).toBe(liveVer);
  });

  it("is idempotent — re-recording replaces, does not duplicate", async () => {
    const admin = await createTestUser(uniqueEmail("admin"));
    await setRole(admin.id, "admin");
    const editor = await createTestUser(uniqueEmail("editor"));
    await setRole(editor.id, "editor");
    const { vaultId, folderId } = await seedVault(admin.id);
    const parentId = await addFile(vaultId, folderId, "asm.sldasm");

    const c = await signInAs(editor.email!);
    const parentVer = await checkIn(c, editor.id, parentId, "0".repeat(64));

    await c.rpc("pdm_record_refs", { p_parent_version_id: parentVer, p_child_hints: ["a.sldprt"] });
    await c.rpc("pdm_record_refs", { p_parent_version_id: parentVer, p_child_hints: ["a.sldprt", "b.sldprt"] });

    const svc = serviceClient();
    const { data: rows } = await svc.from("refs").select("*").eq("parent_version_id", parentVer);
    expect(rows).toHaveLength(2);
  });
});

describe("how many of each (20261222000400)", () => {
  beforeEach(async () => { await resetAuthUsers(); });
  afterEach(async () => { await resetAuthUsers(); });

  async function assembly() {
    const admin = await createTestUser(uniqueEmail("admin"));
    await setRole(admin.id, "admin");
    const editor = await createTestUser(uniqueEmail("editor"));
    await setRole(editor.id, "editor");
    const { vaultId, folderId } = await seedVault(admin.id);
    const childId = await addFile(vaultId, folderId, "bolt.sldprt");
    const parentId = await addFile(vaultId, folderId, "asm.sldasm");
    const c = await signInAs(editor.email!);
    await checkIn(c, editor.id, childId, "a".repeat(64));
    const ver = await checkIn(c, editor.id, parentId, "b".repeat(64));
    const counts = async (v = ver) => {
      const { data } = await serviceClient().from("refs").select("child_path_hint,quantity,child_file_id").eq("parent_version_id", v).order("child_path_hint");
      return data!;
    };
    const v2 = (p_children: object[]) => c.rpc("pdm_record_refs_v2", { p_parent_version_id: ver, p_children });
    return { c, editor, childId, parentId, ver, counts, v2 };
  }
  const COUNTED = { counted: true, virtual_parts: 1 };

  it("v2 writes the counts, 0 and unknown kept apart", async () => {
    const { v2, counts, childId } = await assembly();
    const { data, error } = await v2([{ name: "bolt.sldprt", quantity: 4 }, { name: "cover.sldprt", quantity: 0 }, { name: "plug.sldprt", quantity: null }, COUNTED]);
    expect(error).toBeNull();
    expect(data).toBe(3);
    expect(await counts()).toEqual([
      { child_path_hint: "bolt.sldprt", quantity: 4, child_file_id: childId },
      { child_path_hint: "cover.sldprt", quantity: 0, child_file_id: null },
      { child_path_hint: "plug.sldprt", quantity: null, child_file_id: null },
    ]);
  });

  it("the old RPC and a server read without counts keep what is known", async () => {
    const { c, ver, v2, counts } = await assembly();
    await v2([{ name: "bolt.sldprt", quantity: 4 }, COUNTED]);
    await c.rpc("pdm_record_refs", { p_parent_version_id: ver, p_child_hints: ["bolt.sldprt"] });
    expect((await counts())[0].quantity).toBe(4);
    const { error } = await serviceClient().rpc("store_refs", { p_version_id: ver, p_status: "ok", p_contains: [{ name: "bolt.sldprt", id: null }], p_context: [] });
    expect(error).toBeNull();
    expect((await counts())[0].quantity).toBe(4);
  });

  it("a failed recount leaves the reading alone, and restore_version copies the counts", async () => {
    const { c, editor, parentId, ver, counts } = await assembly();
    const svc = serviceClient();
    await svc.rpc("store_refs", { p_version_id: ver, p_status: "ok", p_contains: [{ name: "bolt.sldprt", id: null, quantity: 3 }, COUNTED], p_context: [] });
    await svc.rpc("store_refs", { p_version_id: ver, p_status: "failed", p_contains: [], p_context: [] });
    const { data: read } = await svc.from("ref_reads").select("status,tries,virtual_parts").eq("version_id", ver).single();
    expect(read).toEqual({ status: "ok", tries: 2, virtual_parts: 1 });
    await checkIn(c, editor.id, parentId, "c".repeat(64));
    await c.from("locks").insert({ file_id: parentId, user_id: editor.id });
    const { data: back, error } = await c.rpc("pdm_restore_version", { p_file_id: parentId, p_version_id: ver });
    expect(error).toBeNull();
    expect((await counts((back as any).id))[0].quantity).toBe(3);
  });

  it("refuses somebody who did not check it in", async () => {
    const { ver } = await assembly();
    const other = await createTestUser(uniqueEmail("other"));
    await setRole(other.id, "editor");
    const oc = await signInAs(other.email!);
    const { error } = await oc.rpc("pdm_record_refs_v2", { p_parent_version_id: ver, p_children: [] });
    expect(error?.message).toMatch(/not authorized/i);
  });
});
