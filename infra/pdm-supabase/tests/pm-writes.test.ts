import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { anonClient, createTestUser, resetAuthUsers, serviceClient, setRole, signInAs, uniqueEmail } from "./setup.js";

/**
 * 20261229000000: who may write what in PM. People whose access comes only from
 * Org & Access, or only from a vault role, used to be refused. The people and the
 * answers are in pm-writes.fixture.json; pm-writes.harness.mjs asks the same without
 * a Supabase stack.
 */
interface Person {
  name: string;
  /** The tables they may insert into, update and delete from. */
  writes: string[];
  comments: boolean;
  org?: string;
  /** The Org & Access role is for one subteam. */
  subteam?: boolean;
  vault?: "admin" | "editor" | "viewer";
  legacy?: string;
  legacyElsewhere?: string;
  anon?: boolean;
}
const PEOPLE = JSON.parse(readFileSync(new URL("./pm-writes.fixture.json", import.meta.url), "utf8")) as Person[];

const pm = () => serviceClient().schema("pm");
type Answer = { data: unknown; error: { message: string } | null };
const must = ({ data, error }: Answer): string => {
  if (error) throw new Error(error.message);
  return (data as { id: string }).id;
};
/** Rows changed; 0 when it was refused by permission. Anything else is a broken test. */
const did = async (q: PromiseLike<Answer>): Promise<number> => {
  const { data, error } = await q;
  if (!error) return (data as unknown[]).length;
  if (/row-level security|permission denied/.test(error.message)) return 0;
  throw new Error(error.message);
};

describe("who may write what in PM", () => {
  let car: string, otherCar: string, team: string, task: string, page: string, author: string;
  /** table: [a row to insert, what an update sets] */
  let rows: Record<string, [Record<string, unknown>, Record<string, unknown>]>;

  beforeAll(async () => {
    await resetAuthUsers();
    const project = async (code: string) =>
      must(await pm().from("projects").upsert({ name: code, car_year: 2027, car_code: code }, { onConflict: "car_code" }).select("id").single());
    car = await project("TSTW1");
    otherCar = await project("TSTW2");
    team = must(await pm().from("subteams").upsert({ name: "Writes test", code: "TSTW", slug: "tstw" }, { onConflict: "code" }).select("id").single());
    task = must(await pm().from("tasks").insert({ project_id: car, subteam_id: team, title: "A task" }).select("id").single());
    page = must(await pm().from("pages").insert({ project_id: car, title: "A page", order_key: "a" }).select("id").single());
    author = (await createTestUser(uniqueEmail("author"))).id;
    rows = {
      milestones: [{ project_id: car, name: "x", target_date: "2027-05-01", type: "gate" }, { name: "y" }],
      pages: [{ project_id: car, title: "x", order_key: "b" }, { title: "y" }],
      blocks: [{ page_id: page, order_key: "x", type: "text" }, { order_key: "y" }],
      vendors: [{ project_id: car, name: "x", category: "machining" }, { name: "y" }],
      calendar_events: [{ project_id: car, title: "x", date: "2027-05-01" }, { title: "y" }],
    };
  });
  afterAll(async () => {
    // Everything above hangs off the projects.
    await pm().from("projects").delete().in("id", [car, otherCar]);
    await pm().from("subteams").delete().eq("id", team);
    await resetAuthUsers();
  });

  const join = async (user: string, project: string, role: string) => {
    const { error } = await pm().from("team_memberships").insert({ user_id: user, project_id: project, team_role: role });
    if (error) throw error;
  };

  async function signIn(p: Person): Promise<{ uid: string | null; as: ReturnType<SupabaseClient<any, any, any>["schema"]> }> {
    if (p.anon) return { uid: null, as: anonClient().schema("pm") };
    const email = uniqueEmail("writes");
    const uid = (await createTestUser(email)).id;
    if (p.org) {
      const role = must(await pm().from("roles").select("id").eq("key", p.org).single());
      const { error } = await pm().from("role_memberships").insert({ user_id: uid, role_id: role, subteam_id: p.subteam ? team : null });
      if (error) throw error;
    }
    if (p.vault) await setRole(uid, p.vault);
    if (p.legacy) await join(uid, car, p.legacy);
    if (p.legacyElsewhere) await join(uid, otherCar, p.legacyElsewhere);
    return { uid, as: (await signInAs(email)).schema("pm") };
  }

  it.each(PEOPLE.map((p) => [p.name, p] as const))("%s", async (_name, p) => {
    const { uid, as } = await signIn(p);

    const got: Record<string, number[]> = {}, want: Record<string, number[]> = {};
    for (const [table, [row, change]] of Object.entries(rows)) {
      const id = must(await pm().from(table).insert(row).select("id").single());
      got[table] = [
        await did(as.from(table).insert(row).select("id")),
        await did(as.from(table).update(change).eq("id", id).select("id")),
        await did(as.from(table).delete().eq("id", id).select("id")),
      ];
      want[table] = p.writes.includes(table) ? [1, 1, 1] : [0, 0, 0];
    }
    expect(got, "rows inserted, updated, deleted").toEqual(want);

    const comment = (by: string) => ({ task_id: task, author_id: by, body: "x" });
    const yes = p.comments ? 1 : 0;
    expect(await did(as.from("task_comments").insert(comment(uid ?? author)).select("id")), "comments").toBe(yes);
    expect(await did(as.from("task_comments").insert(comment(author)).select("id")), "comments as somebody else").toBe(0);
    const theirs = must(await pm().from("task_comments").insert(comment(author)).select("id").single());
    expect(await did(as.from("task_comments").update({ body: "y" }).eq("id", theirs).select("id")), "changes another's comment").toBe(0);
    expect(await did(as.from("task_comments").delete().eq("id", theirs).select("id")), "deletes another's comment").toBe(0);
    if (uid) {
      expect(await did(as.from("task_comments").update({ body: "y" }).eq("author_id", uid).select("id")), "changes their own").toBe(yes);
      expect(await did(as.from("task_comments").delete().eq("author_id", uid).select("id")), "deletes their own").toBe(yes);
    }
  });

  it("an engineer of one project does not move a page to another", async () => {
    const { as } = await signIn({ name: "", writes: [], comments: true, legacy: "engineer" });
    const { error } = await as.from("pages").update({ project_id: otherCar }).eq("id", page);
    expect(error?.message).toMatch(/row-level security/);
  });
});
