/**
 * Vault. Place type (`open("vault", place)`), see place.ts:
 *   { kind: "file", fileId, vaultId?, then?: "checkin" | "checkout" | "versions" }
 *   { kind: "folder", folderId: string | null, file? }
 *   { kind: "yours" | "newer" | "differs" | "recent" | "deleted" | "everyone" | "about" | "settings" }
 * What it knows, for everyone: `next/vault/services`.
 */
import { lazy } from "react";
import type { NextModule } from "../shell/registry";
import { HugeFile } from "./HugeFile";
import { VaultServicesProvider } from "./Provider";

export const module: NextModule = {
  id: "vault",
  component: lazy(() => import("./View").then((m) => ({ default: m.View }))),
  Provider: VaultServicesProvider,
  rank: 10,
  // Not lazy: with no host mounted the guard would let a huge file through.
  slots: { hugeFile: HugeFile },
};
