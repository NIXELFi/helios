import { readStored } from "../../kit/store";
import { nav } from "../../shell/nav";
import { ROOT, placeKey } from "../place";
import { anyBusy } from "./jobs";
import { makeStore, syncStore, vaultStore } from "./store";

/**
 * Something moves files now: a check in, out or get the person asked for, or a
 * sync pass. Switching the vault from outside it waits for this; the Vault's own
 * menu refuses on the first part as it always did.
 */
export const vaultBusy = (): boolean => anyBusy() || syncStore.get()?.status.busy === true;

/**
 * The Vault is on screen with something open in it: a line (a check in note, a
 * name), a plan, a question. Switching vaults would draw it again under the
 * person's hands, so a switch from outside waits for it to close.
 */
export const heldStore = makeStore(false);
export const setVaultHeld = (on: boolean): void => heldStore.set(on);
export const vaultHeld = (): boolean => heldStore.get();
/**
 * What holds: a line, plan or question open in the Vault. On screen or not: a
 * hidden Vault stays mounted, and a switch would draw it again with the line gone.
 */
export const holdsFor = (o: { line: unknown; ask: unknown; plan: unknown }): boolean => !!(o.line || o.ask || o.plan);

/**
 * Opens another vault, from outside the Vault, where it was left on this
 * computer, as picking it in the Vault's own menu does. Answers the sentence to
 * show when it cannot now, else null. `force`: the person asked, so something
 * open in the Vault does not hold it; a transfer still does.
 */
export function switchVaultTo(id: string, o: { force?: boolean } = {}): string | null {
  const v = vaultStore.get();
  if (!v) return "The vault is not open.";
  if (v.vaultId === id) return null;
  if (vaultBusy()) return "Something is still being sent or got. Wait for it, or stop it.";
  if (!o.force && vaultHeld()) return "Something is open in the Vault. Close it first.";
  const no = v.setVault(id);
  if (no) return no;
  const p = readStored<unknown>(placeKey(id), null) ?? ROOT;
  // On screen it is a step of its own, so Back returns to where the person was.
  if (nav.current()?.module === "vault") nav.go("vault", p);
  else nav.settle("vault", p);
  return null;
}
