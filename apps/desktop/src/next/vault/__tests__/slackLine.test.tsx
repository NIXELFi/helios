import { beforeEach, expect, test, vi } from "vitest";
import { Profiler } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import type { Vault } from "../../../modules/vault/data/types";

const rpc = vi.fn();
let client = { rpc };
let vault = { id: "v27", name: "SDM27", spotlight_file_id: "asm27" } as unknown as Vault;
vi.mock("@helios/auth", () => ({ useSupabaseClient: () => client }));
vi.mock("../../../modules/vault/data/useActiveVault", () => ({ useActiveVault: () => ({ activeVault: vault, activeVaultId: vault.id, vaults: [vault] }) }));
vi.mock("../../../modules/vault/data/useVaultFolder", () => ({ useVaultFolder: () => ({ root: null, setRoot: () => {}, clear: () => {} }), sanitizeVaultName: (n: string) => n }));
vi.mock("../../../modules/vault/data/useVaultRole", () => ({ useIsVaultAdmin: () => true }));
vi.mock("../../../modules/vault/data/useSetVaultArchived", () => ({ useSetVaultArchived: () => ({ run: () => Promise.resolve(true), saving: false, error: null }) }));
vi.mock("../services", () => ({ useVaultServices: () => ({ files: [{ id: "asm27", name: "Master.SLDASM" }, { id: "sub27", name: "Front.SLDASM" }] }) }));
vi.mock("../ReadRefs", () => ({ ReadRefs: () => null }));
vi.mock("../SyncSwitch", () => ({ SyncSwitch: () => null }));
vi.mock("../LeaveOutSettings", () => ({ LeaveOutSettings: () => null }));

import { NxScope } from "../../kit";
import { VaultSettings } from "../VaultSettings";

const page = () => <NxScope><VaultSettings /></NxScope>;
const box = () => screen.findByRole("checkbox", { name: "Send it" });
const on = (e: HTMLElement) => (e as HTMLInputElement).checked || e.getAttribute("aria-checked") === "true";
beforeEach(() => {
  rpc.mockReset();
  rpc.mockImplementation(async (name: string) => ({ data: name === "assembly_alert_get" ? [{ enabled: false, file_id: null, file_name: null, has_webhook: false }] : null, error: null }));
});

test("a tick made the moment the Slack form appears is saved", async () => {
  let ticked = false;
  // Told of the form as it is put on screen, before React runs its effects.
  const tick = () => {
    const b = screen.queryByRole("checkbox", { name: "Send it" });
    if (!b || ticked) return;
    ticked = true;
    b.click();
  };
  render(<Profiler id="form" onRender={tick}>{page()}</Profiler>);
  await screen.findByRole("button", { name: "Assembly, Master.SLDASM" });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText("Saved.");
  expect(rpc.mock.calls.find(([n]) => n === "assembly_alert_set")![1]).toMatchObject({ p_enabled: true, p_file_id: "asm27" });
});
test("unsaved edits stay when the spotlight changes or the settings are read again", async () => {
  const { rerender } = render(page());
  fireEvent.click(await box());
  vault = { ...vault, spotlight_file_id: "sub27" } as Vault;
  rerender(page());
  expect(screen.getByRole("button", { name: "Assembly, Front.SLDASM" })).toBeTruthy();
  expect(on(await box())).toBe(true);
  client = { rpc };
  rerender(page());
  expect(on(await box())).toBe(true);
  expect(rpc).toHaveBeenCalledTimes(2);
});
