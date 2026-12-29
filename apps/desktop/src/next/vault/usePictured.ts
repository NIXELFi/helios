import { usePartPreview } from "../../modules/vault/data/usePartPreview";
import type { VaultFile } from "../../modules/vault/data/types";
import type { VaultServices } from "./services/store";

/** At most this many are asked about; the rest say nothing. */
export const ASKED = 14;

/** Is there a picture of any of these on this computer? Null while it is not known. A wall of file icons says nothing, so it is not drawn. */
export function useAnyPicture(v: VaultServices, files: readonly VaultFile[]): boolean | null {
  let any = false;
  let waiting = false;
  // A fixed number of hooks, whatever the list is.
  for (let i = 0; i < ASKED; i++) {
    const f = files[i];
    const l = f ? v.states.get(f.id)?.local : null;
    // eslint-disable-next-line react-hooks/rules-of-hooks
    const s = usePartPreview(f ? (l?.absolutePath ?? null) : null, f ? (l?.sha256 ?? f.latest?.sha256 ?? null) : null, { size: "thumb", name: f?.name ?? "none.txt", enabled: !!f });
    if (!f) continue;
    if (s.status === "ready") any = true;
    else if (s.status === "loading") waiting = true;
  }
  return any ? true : waiting ? null : false;
}
