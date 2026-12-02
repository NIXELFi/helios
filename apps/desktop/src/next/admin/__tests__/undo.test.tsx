import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Person } from "../../../modules/org/data/useOrgData";
import { AdminContext, type AdminData } from "../data";
import { GrantLine, RevokeLine } from "../GrantLine";
import { toAdminPeople, type Step } from "../model";
import { CHANGED, NOT_LOOKED, putFieldsBack, putRolesBack, scopeRoles, type UndoEnd } from "../undo";

const rk = (role: string, sub: string | null, program: "ic" | "ev" | null = null) => ({ role, label: role, tag: null, scope: (sub ? "subteam" : "org") as "org" | "subteam", subteam_id: sub, program });
const P = (id: string, roles: Person["roles"]): Person => ({ user_id: id, email: `${id}@x`, display_name: id, signup_subteam: null, roles });
const ROLE = (key: string) => ({ id: key, key, label: key, tag: null, scope: "subteam" as const, is_system: false, sort_order: 1, capabilities: [] });

/** The server, with the one rank per subteam rule of pm.grant_role. */
let db: Person[];
let sent: (Step & { who: string })[];
let down = false;
const of = (id: string) => db.find((p) => p.user_id === id)!;
const io = {
  people: async () => { if (down) throw new Error("Failed to fetch"); return db.map((p) => ({ ...p, roles: p.roles.map((r) => ({ ...r })) })); },
  step: async (who: string, st: Step): Promise<string | null> => {
    sent.push({ ...st, who });
    const p = of(who);
    if (st.do === "grant") p.roles = [...p.roles.filter((r) => st.subteamId === null || r.subteam_id !== st.subteamId), rk(st.role, st.subteamId)];
    else if (st.do === "revoke") p.roles = p.roles.filter((r) => !(r.role === st.role && r.subteam_id === st.subteamId));
    return null;
  },
};
let undo: (() => Promise<UndoEnd>) | null;
const admin = (): AdminData => ({
  me: "me", people: toAdminPeople(db, [], null), roles: [ROLE("lead"), ROLE("engineer")], capByKey: new Map(), caps: [], subteams: [{ id: "s", name: "Suspension", code: "SUS", color: null }], subteamById: new Map(), subteamName: () => "Suspension",
  grants: { orgGranter: true, grantableSubteams: [{ id: "s", name: "Suspension", code: "SUS", color: null }], inScope: () => true, subteamsFor: () => [{ id: "s", name: "Suspension", code: "SUS", color: null }], rolesFor: () => [ROLE("lead"), ROLE("engineer")] },
  refresh: () => {}, note: { show: () => {}, note: null, clear: () => {} }, io,
  runSteps: async (who: string, steps: readonly Step[]) => { for (const s of steps) { const e = await io.step(who, s); if (e) return e; } return null; },
  sayUndo: (_: string, u?: () => Promise<UndoEnd>) => { undo = u ?? null; },
  mut: { revokeRole: async (who: string, role: string, subteamId: string | null) => { await io.step(who, { do: "revoke", role, subteamId }); return { ok: true, error: null }; } },
} as unknown as AdminData);
const show = (node: React.ReactNode) => render(<AdminContext.Provider value={admin()}>{node}</AdminContext.Provider>);
const commit = async () => { await act(async () => { fireEvent.click(document.querySelector("[data-commit]")!); await new Promise((r) => setTimeout(r, 0)); }); };
const person = (id: string) => toAdminPeople([of(id)], [], null)[0]!;

beforeEach(() => { db = [P("hana", [rk("engineer", "s")]), P("theo", [])]; sent = []; undo = null; down = false; });
afterEach(cleanup);

describe("Undo of a role change", () => {
  it("a revoke, then somebody else's grant: sends nothing", async () => {
    show(<RevokeLine person={person("hana")} role={of("hana").roles[0]!} onClose={() => {}} />);
    await commit();
    expect(of("hana").roles).toEqual([]);
    of("hana").roles = [rk("lead", "s")];
    sent = [];
    expect(await undo!()).toBe(CHANGED);
    expect(sent).toEqual([]);
    expect(scopeRoles(of("hana"), "s")).toEqual(["lead:"]);
  });
  it("a revoke nobody touched since is put back", async () => {
    show(<RevokeLine person={person("hana")} role={of("hana").roles[0]!} onClose={() => {}} />);
    await commit();
    expect(await undo!()).toBeNull();
    expect(scopeRoles(of("hana"), "s")).toEqual(["engineer:"]);
  });
  it("a grant that replaced a rank does not give it back once all access was taken away", async () => {
    of("hana").roles = [rk("lead", "s", "ev")];
    show(<GrantLine person={person("hana")} defaults={{ role: "engineer", subteamId: "s" }} commit="Give it" onClose={() => {}} />);
    await commit();
    expect(scopeRoles(of("hana"), "s")).toEqual(["engineer:"]);
    of("hana").roles = [];
    sent = [];
    expect(await undo!()).toBe(CHANGED);
    expect(sent).toEqual([]);
  });
  it("sends nothing when it cannot look", async () => {
    show(<RevokeLine person={person("hana")} role={of("hana").roles[0]!} onClose={() => {}} />);
    await commit();
    down = true; sent = [];
    expect(await undo!()).toBe(NOT_LOOKED);
    expect(sent).toEqual([]);
  });
  it("does not change a rank that moved since the list was read", async () => {
    show(<RevokeLine person={person("hana")} role={of("hana").roles[0]!} onClose={() => {}} />);
    of("hana").roles = [rk("lead", "s")];
    await commit();
    expect(sent).toEqual([]);
    expect(screen.getByText(/changed just now/)).toBeTruthy();
  });
  it("many: the ones that moved are left alone and named, the rest go back", async () => {
    db = [P("a", [rk("engineer", "s")]), P("b", [rk("lead", "s")])];
    const job = (id: string) => ({ userId: id, name: id, stood: [{ subteamId: "s", roles: ["engineer:"] }], steps: [{ do: "revoke" as const, role: "engineer", subteamId: "s" }] });
    expect(await putRolesBack(io, [job("a"), job("b")], "each")).toEqual({ part: "1 put back. b was left alone: their roles changed since." });
    expect(sent).toHaveLength(1);
    sent = [];
    expect(await putRolesBack(io, [job("a"), job("b")])).toBe(CHANGED);
    expect(sent).toEqual([]);
  });
  it("a refusal half way is not called nothing", async () => {
    db = [P("a", [rk("engineer", "s")])];
    const step = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce("Not yours.");
    expect(await putRolesBack({ ...io, step }, [{ userId: "a", name: "a", stood: [{ subteamId: "s", roles: ["engineer:"] }], steps: [{ do: "grant", role: "lead", subteamId: "s" }, { do: "program", role: "lead", subteamId: "s", program: "ev" }] }])).toEqual({ part: "Only part of it was put back. Not yours." });
  });
});

describe("Undo of a field", () => {
  const go = (now: Record<string, unknown> | null, write = vi.fn(async (_: Record<string, unknown>) => null as string | null)) => putFieldsBack(async () => now, { status: "fixed", note: "x" }, { status: "new", note: null }, write).then((r) => [r, write.mock.calls.map((c) => c[0])]);
  it("puts back what still stands and says what did not", async () => {
    expect(await go({ status: "fixed", note: "x" })).toEqual([null, [{ status: "new", note: null }]]);
    expect(await go({ status: "triaged", note: "x" })).toEqual([{ part: "Put back, but not the status: it was changed since." }, [{ note: null }]]);
    expect(await go({ status: "triaged", note: "y" })).toEqual(["It was changed since, so nothing was put back.", []]);
    expect(await go(null)).toEqual(["It is gone.", []]);
    expect(await putFieldsBack(async () => { throw new Error("x"); }, { a: 1 }, { a: 2 }, async () => null)).toBe(NOT_LOOKED);
  });
});
