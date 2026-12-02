import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const h = vi.hoisted(() => ({ client: {} as unknown, menu: [] as unknown[] }));
vi.mock("@helios/auth", () => ({ useSupabaseClient: () => h.client, useUser: () => ({ id: "me" }) }));
vi.mock("../../kit", async (real) => ({ ...(await real<object>()), openContextMenu: (e: Event, items: unknown[]) => { e.preventDefault(); h.menu = items; } }));

import { NxScope } from "../../kit";
import { usePmStore } from "../../../modules/pm/lib/pmStore";
import { TodayHead } from "../Countdown";
import { CountdownBook, isMissingTable } from "../data/countdown";
import { countdownProblem, countdownWords, whyNotCountdown } from "../model/countdown";

const NOW = new Date(2026, 11, 2, 9, 30);

describe("the words", () => {
  const c = (date: string) => ({ label: " Michigan ", date });
  it("counts calendar days, one day, and the day itself", () => {
    expect(countdownWords(c("2027-01-13"), NOW)).toEqual({ line: "42 days to Michigan", day: "Wednesday, January 13, 2027", days: 42 });
    expect(countdownWords(c("2026-12-03"), NOW)?.line).toBe("1 day to Michigan");
    expect(countdownWords(c("2026-12-02"), NOW)?.line).toBe("Today: Michigan");
    expect(countdownWords(c("2026-12-25"), NOW)?.day).toBe("Friday, December 25");
    // Late in the evening is still the same calendar day.
    expect(countdownWords(c("2026-12-03"), new Date(2026, 11, 2, 23, 59))?.days).toBe(1);
    expect(countdownWords(c("2027-12-02"), NOW)?.line).toBe("365 days to Michigan");
  });
  it("says nothing once the day has passed, or when there is none", () => {
    expect(countdownWords(c("2026-12-01"), NOW)).toBeNull();
    expect(countdownWords(null, NOW)).toBeNull();
    expect(countdownWords(c("soon"), NOW)).toBeNull();
  });
  it("only admins of the car set it", () => {
    expect(whyNotCountdown("admin")).toBeNull();
    for (const r of ["lead", "engineer", "viewer", null] as const) expect(whyNotCountdown(r)).toBe("Admins of the car set the countdown.");
    expect(whyNotCountdown(null, false)).toBe("Checking what you can do.");
  });
  it("the form refuses what the server would", () => {
    expect(countdownProblem("", "2027-01-01", NOW)).toBe("Say what it counts to.");
    expect(countdownProblem("Michigan", null, NOW)).toBe("Give it a day.");
    expect(countdownProblem("Michigan", "2026-12-01", NOW)).toBe("That day has passed.");
    expect(countdownProblem("x".repeat(61), "2027-01-01", NOW)).toMatch(/At most 60/);
    expect(countdownProblem("Michigan", "2026-12-02", NOW)).toBeNull();
  });
});

/* ---------- a server, faked ---------- */

type Res = { data: unknown; error: { code?: string; message?: string } | null };
function server(read: () => Res, write: () => Res = () => ({ data: [{}], error: null })) {
  const calls = { reads: 0, upserts: [] as unknown[], deletes: 0 };
  const table = {
    select: () => { calls.reads += 1; return Promise.resolve(read()); },
    upsert: (row: unknown) => { calls.upserts.push(row); return { select: () => Promise.resolve(write()) }; },
    delete: () => ({ eq: () => ({ select: () => { calls.deletes += 1; return Promise.resolve(write()); } }) }),
  };
  return { client: { schema: () => ({ from: () => table }) }, calls };
}
const MISSING = { code: "PGRST205", message: "Could not find the table 'pm.project_countdowns' in the schema cache" };
const ROW = { project_id: "car", label: "Michigan", target_date: "2027-01-13", set_by: "u", updated_at: "2026-12-01T00:00:00Z" };

describe("the book", () => {
  it("a server without the table: unsupported, quiet, and never asked again", async () => {
    const s = server(() => ({ data: null, error: MISSING }));
    const book = new CountdownBook(s.client);
    const warn = vi.spyOn(console, "error");
    await book.refresh();
    expect(book.get().supported).toBe(false);
    await book.refresh();
    expect(s.calls.reads).toBe(1);
    expect(warn).not.toHaveBeenCalled();
    expect(isMissingTable({ code: "42P01" })).toBe(true);
    expect(isMissingTable({ code: "42501", message: "permission denied" })).toBe(false);
  });
  it("a passing failure keeps what was shown", async () => {
    let fail = false;
    const s = server(() => (fail ? { data: null, error: { code: "08006", message: "down" } } : { data: [ROW], error: null }));
    const book = new CountdownBook(s.client);
    await book.refresh();
    fail = true;
    await book.refresh();
    expect(book.get().supported).toBe(true);
    expect(book.get().byProject.get("car")?.label).toBe("Michigan");
  });
  it("a write RLS refused, seen as no row back, says who may", async () => {
    const s = server(() => ({ data: [], error: null }), () => ({ data: [], error: null }));
    const book = new CountdownBook(s.client);
    expect(await book.remove("car")).toBe("Only admins of the car set the countdown.");
    const s2 = server(() => ({ data: [], error: null }), () => ({ data: null, error: { code: "42501", message: "new row violates row-level security policy" } }));
    expect(await new CountdownBook(s2.client).put("car", "Michigan", "2027-01-13")).toBe("Only admins of the car set the countdown.");
  });
});

/* ---------- on Today ---------- */

const pm = (role: "admin" | "lead" | null) =>
  usePmStore.setState({
    hydrated: true,
    activeProjectId: "car",
    projects: [{ id: "car", name: "SDM27" }] as never,
    projectRoles: role ? { car: role } : {},
    milestones: [
      { id: "m1", project_id: "car", name: "FSAE Michigan", target_date: "2027-05-13", type: "competition" },
      { id: "m0", project_id: "car", name: "Design review", target_date: "2026-11-01", type: "review" },
    ] as never,
  });
const show = (s: ReturnType<typeof server>) => {
  h.client = s.client;
  return render(<NxScope><TodayHead now={NOW} /></NxScope>);
};
const byT = (t: string) => document.querySelector<HTMLElement>(`[data-t="${t}"]`)!;
const item = (label: string) => (h.menu as { label: string; why?: string | null; run: () => void }[]).find((i) => i.label === label);

beforeEach(() => { h.menu = []; });
afterEach(cleanup);

describe("under the date", () => {
  it("shows the car's countdown to everyone, and a non-admin's menu says why", async () => {
    pm("lead");
    show(server(() => ({ data: [ROW], error: null })));
    expect(await screen.findByText("42 days to Michigan")).toBeTruthy();
    expect(screen.getByText("Wednesday, January 13, 2027")).toBeTruthy();
    expect(screen.queryByText("Add a countdown...")).toBeNull();
    fireEvent.contextMenu(byT("today-head"));
    expect(item("Change countdown...")?.why).toBe("Admins of the car set the countdown.");
    expect(item("Remove countdown...")?.why).toBe("Admins of the car set the countdown.");
  });
  it("no countdown: nothing for a non-admin, a quiet Add for an admin", async () => {
    pm("lead");
    const s = server(() => ({ data: [], error: null }));
    show(s);
    await waitFor(() => expect(s.calls.reads).toBe(1));
    expect(screen.queryByText("Add a countdown...")).toBeNull();
    cleanup();
    pm("admin");
    show(server(() => ({ data: [], error: null })));
    expect(await screen.findByText("Add a countdown...")).toBeTruthy();
    fireEvent.contextMenu(byT("today-head"));
    expect(item("Set countdown...")?.why).toBeNull();
  });
  it("without the table: the date alone, no menu, no Add, no error", async () => {
    pm("admin");
    const s = server(() => ({ data: null, error: MISSING }));
    const { container } = show(s);
    await waitFor(() => expect(s.calls.reads).toBe(1));
    expect(screen.getByText("Wednesday, December 2")).toBeTruthy();
    expect(screen.queryByText("Add a countdown...")).toBeNull();
    expect(container.querySelector("[role=alert]")).toBeNull();
    fireEvent.contextMenu(byT("today-head"));
    expect(h.menu).toEqual([]);
  });
  it("an admin sets it from a milestone, and the line says who sees it", async () => {
    pm("admin");
    const s = server(() => ({ data: [], error: null }), () => ({ data: [ROW], error: null }));
    show(s);
    fireEvent.click(await screen.findByText("Add a countdown..."));
    expect(screen.getByText(/Everyone on SDM27 sees it/)).toBeTruthy();
    const save = byT("today-countdown-save");
    expect(save.getAttribute("aria-disabled")).toBe("true");
    // The milestone picker offers only days still ahead.
    fireEvent.click(screen.getByRole("button", { name: /^Milestone,/ }));
    await act(async () => {});
    const pick = await screen.findByText(/FSAE Michigan/);
    expect(screen.queryByText(/Design review/)).toBeNull();
    fireEvent.click(pick);
    expect((screen.getByLabelText("Counts to") as HTMLInputElement).value).toBe("FSAE Michigan");
    fireEvent.click(byT("today-countdown-save"));
    await waitFor(() => expect(s.calls.upserts).toEqual([{ project_id: "car", label: "FSAE Michigan", target_date: "2027-05-13" }]));
  });
});
