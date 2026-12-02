import { describe, expect, it } from "vitest";
import { grantOptions, type Person, type RoleWithCaps, type Subteam } from "../../../modules/org/data/useOrgData";
import {
  NO_DRAFTS, capGroups, capLabel, checkSave, dropRole, effectiveCaps, hasCap, listText, matchPerson, plain, replacedBy, roleChanges, say, toAdminPeople, toggleCap, undoGrant, undoRevoke, wall, whyLocked, whyNotNewRole,
} from "../model";
import { readPlace } from "../place";

const SUS: Subteam = { id: "s", name: "Suspension", code: "SUS", color: null };
const BRK: Subteam = { id: "b", name: "Brakes", code: "BRK", color: null };
const role = (key: string, scope: "org" | "subteam", capabilities: string[], extra: Partial<RoleWithCaps> = {}): RoleWithCaps => ({ id: key, key, label: key[0]!.toUpperCase() + key.slice(1), tag: null, scope, is_system: false, sort_order: 10, capabilities, ...extra });
const ROLES = [role("owner", "org", ["org.grant_roles", "pm.view"], { is_system: true, sort_order: 0 }), role("lead", "subteam", ["pm.view", "pm.edit"], { sort_order: 20 }), role("engineer", "subteam", ["pm.view"], { sort_order: 30 })];
const p = (id: string, name: string | null, sub: string | null, roles: Person["roles"] = []): Person => ({ user_id: id, email: `${id}@x.edu`, display_name: name, signup_subteam: sub, roles });
const rk = (r: string, sub: string | null, program: "ic" | "ev" | null = null) => ({ role: r, label: r, tag: null, scope: (sub ? "subteam" : "org") as "org" | "subteam", subteam_id: sub, program });
const all = () => true;

describe("words", () => {
  it("has no long dashes, curly quotes or arrows left", () => {
    expect(plain("tasks \u2014 reassign \u201cthem\u201d first\u2026 a \u2192 b")).toBe('tasks, reassign "them" first... a to b');
  });
  it("says a network failure as one, and the server's sentence as a sentence", () => {
    expect(say(new TypeError("Failed to fetch"))).toBe("The server cannot be reached.");
    expect(say("cannot remove the last owner")).toBe("Cannot remove the last owner.");
    expect(say(null)).toMatch(/did not say why/);
  });
  it("lists words", () => {
    expect(listText([])).toBe("");
    expect(listText(["Edit tasks"])).toBe("edit tasks");
    expect(listText(["A b", "C d", "E f"], 2)).toBe("A b, C d and 1 more");
  });
});

describe("people", () => {
  const people = toAdminPeople([p("1", "Maya", "Suspension", [rk("lead", "s")]), p("2", null, " brakes "), p("3", "Boss", "Brakes", [rk("owner", null)]), p("4", "Two", null, [rk("engineer", "s"), rk("engineer", "b")]), p("5", "Adrift", null, [rk("owner", null)])], [SUS, BRK], null);
  it("names someone without a name by email, and knows who waits", () => {
    expect(people[1]!.name).toBe("2");
    expect(people[1]!.waiting).toBe(true);
    expect(people[1]!.home).toBe("b");
  });
  it("puts people where they hold a rank, whole team roles in their signup subteam, the rest apart", () => {
    const w = wall(people, [SUS, BRK], ROLES);
    expect(w.map((t) => [t.title, t.people.map((x) => x.name)])).toEqual([["Suspension", ["Maya", "Two"]], ["Brakes", ["Boss", "Two"]], ["No subteam", ["Adrift"]]]);
  });
  it("finds by role and subteam", () => {
    expect(matchPerson(people[0]!, "suspension", () => "Suspension")).toBe(true);
    expect(matchPerson(people[0]!, "brak", () => "Suspension")).toBe(false);
  });
});

describe("undo", () => {
  it("of a first grant takes it back", () => {
    expect(undoGrant("engineer", "s", null)).toEqual([{ do: "revoke", role: "engineer", subteamId: "s" }]);
  });
  it("of a grant that replaced a rank gives the old rank and its car back", () => {
    const person = p("1", "A", null, [rk("lead", "s", "ev")]);
    expect(undoGrant("engineer", "s", replacedBy(person, "s"))).toEqual([{ do: "grant", role: "lead", subteamId: "s" }, { do: "program", role: "lead", subteamId: "s", program: "ev" }]);
    expect(replacedBy(person, null)).toBeNull();
    expect(replacedBy(person, "b")).toBeNull();
  });
  it("of a revoke grants it again with its car", () => {
    expect(undoRevoke(rk("lead", "s", "ic"))).toHaveLength(2);
    expect(undoRevoke(rk("owner", null))).toEqual([{ do: "grant", role: "owner", subteamId: null }]);
  });
});

describe("capabilities", () => {
  it("groups by the part of Helios, an unknown part last under its own name", () => {
    const c = (key: string, label: string) => ({ key, label, description: null, scope: "org" as const });
    const g = capGroups([c("zed.x", "Zed thing"), c("finance.view", "Finance: view"), c("vault.edit", "Vault: edit"), c("purchasing.view", "Purchasing: view")]);
    expect(g.map((x) => x.title)).toEqual(["Vault", "Agora", "Zed"]);
    expect(g[1]!.caps).toHaveLength(2);
    expect(capLabel(g[0]!.caps[0]!, "Vault")).toBe("Edit");
  });
  it("whole team wins over one subteam", () => {
    const e = effectiveCaps([rk("lead", "s"), rk("owner", null)], ROLES);
    expect(e.get("pm.view")).toBe("team");
    expect(e.get("pm.edit")).toEqual(["s"]);
  });
});

describe("role edits", () => {
  const lead = ROLES[1]!;
  it("a second press undoes the first and leaves nothing to save", () => {
    let d = toggleCap(NO_DRAFTS, lead, "pm.x");
    expect(hasCap(d, lead, "pm.x")).toBe(true);
    expect(roleChanges(d, ROLES)[0]).toMatchObject({ add: ["pm.x"], remove: [], next: ["pm.view", "pm.edit", "pm.x"] });
    d = toggleCap(d, lead, "pm.x");
    expect(d).toEqual({ want: {}, base: {} });
  });
  it("is checked against the server's set at the moment of saving", () => {
    const d = toggleCap(NO_DRAFTS, lead, "pm.view");
    const [c] = roleChanges(d, ROLES);
    expect(checkSave(c!, d.base.lead!, ROLES, all)).toMatchObject({ ok: true, caps: ["pm.edit"] });
    expect(checkSave(c!, d.base.lead!, [role("lead", "subteam", ["pm.view", "pm.edit", "new"])], all)).toMatchObject({ ok: false });
    expect(checkSave(c!, d.base.lead!, [], all)).toMatchObject({ ok: false });
    // Never sends a smaller set than was shown because the saver lacks a capability.
    expect(checkSave(c!, d.base.lead!, ROLES, (k) => k !== "pm.edit")).toMatchObject({ ok: false });
  });
  it("keeps marks on a refetch, and drops one role's without touching another's", () => {
    let d = toggleCap(NO_DRAFTS, lead, "pm.x");
    d = toggleCap(d, ROLES[2]!, "pm.x");
    expect(hasCap(d, role("lead", "subteam", ["pm.view", "other"]), "pm.x")).toBe(true);
    d = dropRole(d, "lead");
    expect(Object.keys(d.base)).toEqual(["engineer"]);
  });
  it("locks what cannot be changed, with the reason", () => {
    expect(whyLocked(ROLES[0]!, true, all)).toMatch(/protected/);
    expect(whyLocked(lead, false, all)).toMatch(/manages roles/);
    expect(whyLocked(lead, true, (k) => k !== "pm.edit")).toMatch(/a thing you cannot/);
    expect(whyLocked(lead, true, all)).toBeNull();
  });
  it("never makes a new role over one that exists", () => {
    expect(whyNotNewRole("  LEAD ", ROLES)).toBe("There is a role called Lead.");
    expect(whyNotNewRole("!!", ROLES)).toBe("Give it a name.");
    expect(whyNotNewRole("Shop hand", ROLES)).toBeNull();
  });
});

describe("grantOptions", () => {
  it("a lead offers only subteam roles, where they may give, holding no more than they do", () => {
    const can = (k: string, s?: string | null) => s === "s" && ["pm.grant_subteam_roles", "pm.view"].includes(k);
    const g = grantOptions(ROLES, [SUS, BRK], can);
    expect(g.grantableSubteams.map((x) => x.id)).toEqual(["s"]);
    expect(g.rolesFor(null).map((r) => r.key)).toEqual(["engineer"]);
    expect(g.rolesFor("b")).toEqual([]);
  });
  it("owner needs the right to manage owners", () => {
    const can = (k: string) => k !== "org.manage_admins";
    expect(grantOptions(ROLES, [SUS], can).rolesFor(null).map((r) => r.key)).toEqual(["lead", "engineer"]);
    expect(grantOptions(ROLES, [SUS], all).rolesFor(null).map((r) => r.key)).toEqual(["owner", "lead", "engineer"]);
  });
});

it("a place from anywhere is safe", () => {
  expect(readPlace(null)).toEqual({ view: "people" });
  expect(readPlace({ view: "nope" })).toEqual({ view: "people" });
  expect(readPlace({ view: "access", role: "lead" })).toEqual({ view: "access", role: "lead" });
});
