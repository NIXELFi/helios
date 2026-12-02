import { readStored } from "../../kit/store";
import { nav } from "../../shell/nav";
import { ROOT, placeKey } from "../place";
import { anyBusy } from "./jobs";
import { syncStore, vaultStore } from "./store";

/**
 * Something moves files now: a check in, out or get the person asked for, or a
 * sync pass. Switching the vault from outside it waits for this; the Vault's own
 * menu refuses on the first part as it always did.
 */
export const vaultBusy = (): boolean => anyBusy() || syncStore.get()?.status.busy === true;

/**
 * Opens another vault, from outside the Vault, where it was left on this
 * computer, as picking it in the Vault's own menu does. Answers the sentence to
 * show when it cannot now (something is being sent), else null.
 */
export function switchVaultTo(id: string): string | null {
  const v = vaultStore.get();
  if (!v) return "The vault is not open.";
  if (v.vaultId === id) return null;
  if (vaultBusy()) return "Something is still being sent or got. Wait for it, or stop it.";
  const no = v.setVault(id);
  if (no) return no;
  const p = readStored<unknown>(placeKey(id), null) ?? ROOT;
  if (nav.current()?.module === "vault") nav.go("vault", p, { replace: true });
  else nav.settle("vault", p);
  return null;
}
