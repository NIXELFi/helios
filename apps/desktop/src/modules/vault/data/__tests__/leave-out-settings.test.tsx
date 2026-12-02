import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SupabaseAuthProvider } from "@helios/auth";
import { useActiveVault } from "../useActiveVault";
import { useTeamLeaveOut } from "../useLeaveOut";
import { leaveOutTest, NO_LEAVE_OUT } from "../leave-out";
import { LeaveOutSettings as Classic } from "../../components/LeaveOutSettings";
import { LeaveOutSettings as Next } from "../../../../next/vault/LeaveOutSettings";

import { NxScope } from "../../../../next/kit/scope";
const FOLDERS = [{ id: "f1", vault_id: "v1", parent_id: null, name: "Testing" }];
/** One vault row that keeps what is written to it, like the server does. */
function server() {
  const row: any = { id: "v1", name: "V", created_at: "x", created_by: "u", leave_out: {} };
    const user = { id: "u" };
  const sess = { user, access_token: "t" };
  const q = (rows: () => any[]): any => {
    let from = 0;
    const p: any = { then: (a: any, b: any) => Promise.resolve({ data: structuredClone(from > 0 ? [] : rows()), error: null, count: rows().length }).then(a, b) };
    for (const m of ["eq", "is", "order", "limit", "in", "select", "gt", "not"]) p[m] = () => p;
    p.range = (a: number) => { from = a; return p; };
    return p;
  };
  const client: any = {
    auth: { getSession: async () => ({ data: { session: sess } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
    rpc: async () => ({ data: true, error: null }),
    channel: () => { const c: any = { on: () => c, subscribe: () => c, unsubscribe() {} }; return c; }, removeChannel() {},
    from: (t: string) => ({
      select: () => q(() => (t === "vaults" ? [row] : t === "folders" ? FOLDERS : [])),
      update: (p: any) => { Object.assign(row, p); return q(() => [row]); },
    }),
  };
  return { client, row };
}
function Host({ UI }: { UI: any }) {
  const { activeVault } = useActiveVault();
  const { team } = useTeamLeaveOut(activeVault);
  const t = leaveOutTest(team, NO_LEAVE_OUT, FOLDERS as any);
  return <>{activeVault && <UI vault={activeVault} admin />}<output data-testid="t">{JSON.stringify([t?.({ name: "a.sldprt", folder_id: "f1" }) ?? null, t?.({ name: "x.CSV", folder_id: null }) ?? null])}</output></>;
}
beforeEach(() => { localStorage.clear(); });
describe.each([["classic", Classic], ["next", Next]])("%s", (name, UI) => {
  it("saves a format for everyone, and it survives a new start", async () => {
    const s = server();
    const ui = () => render(<SupabaseAuthProvider client={s.client}><NxScope><Host UI={UI} /></NxScope></SupabaseAuthProvider>);
    const first = ui();
    const box = await screen.findByLabelText(/Formats? to leave out, For everyone/);
    fireEvent.change(box, { target: { value: "csv" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(s.row.leave_out).toEqual({});
    fireEvent.click(await screen.findByRole("button", { name: "Leave out" }));
    await waitFor(() => expect(s.row.leave_out).toEqual({ folders: [], exts: ["csv"] }));
    await waitFor(() => expect(screen.getByTestId("t").textContent).toContain('"by":"team","kind":"ext"'));
    first.unmount();
    ui();
    await waitFor(() => expect(screen.getByTestId("t").textContent).toContain('"by":"team","kind":"ext"'));
    expect(localStorage.getItem("helios.vault.leaveOut")).toBeNull();
  });
  it("names a folder rule by its folder", async () => {
    const s = server();
    s.row.leave_out = { folders: ["f1"], exts: [] };
    render(<SupabaseAuthProvider client={s.client}><NxScope><Host UI={UI} /></NxScope></SupabaseAuthProvider>);
    await screen.findByRole("button", { name: "Stop leaving out Testing" });
  });
  if (name === "classic") it("saves a folder for everyone", async () => {
    const s = server();
    render(<SupabaseAuthProvider client={s.client}><NxScope><Host UI={UI} /></NxScope></SupabaseAuthProvider>);
    const sel = await screen.findByLabelText("Folder to leave out, For everyone");
    await waitFor(() => expect(sel.querySelectorAll("option").length).toBe(2));
    fireEvent.change(sel, { target: { value: "f1" } });
    fireEvent.click(await screen.findByRole("button", { name: "Leave out" }));
    await waitFor(() => expect(s.row.leave_out).toEqual({ folders: ["f1"], exts: [] }));
    await waitFor(() => expect(screen.getByTestId("t").textContent).toContain('"kind":"folder"'));
  });
});
