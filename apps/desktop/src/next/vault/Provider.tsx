import { Component, Suspense, lazy, type ReactNode } from "react";
import { writeStored } from "../kit/store";
import { useCommands } from "../shell/commands";
import { useShell } from "../shell/context";
import type { ProviderProps } from "../shell/registry";
import { recordLastError } from "../../lib/breadcrumbs";
import { engineDead } from "./engineDead";

const Engine = lazy(() => import("./services/Engine").then((m) => ({ default: m.Engine })));

/** The engine draws nothing. If it fails the views still say so, and the rest of Helios is fine. */
class Guard extends Component<{ children: ReactNode }, { dead: boolean }> {
  override state = { dead: false };
  static getDerivedStateFromError() {
    return { dead: true };
  }
  override componentDidCatch(error: Error) {
    console.error("next [vault services]", error);
    recordLastError({ label: "Vault services", message: error.message || String(error) });
    engineDead.set({ message: error.message || String(error), again: () => this.setState({ dead: false }) });
  }
  override render() {
    return this.state.dead ? null : this.props.children;
  }
}

/** The sidebar's places and the ways to look, before the Vault was opened. Afterwards it says itself what it can do. */
function ColdCommands() {
  const { open } = useShell();
  useCommands(() => [
    { id: "vault.yours", module: "vault", title: "What I have checked out", also: "yours checkouts", run: () => open("vault", { kind: "yours" }) },
    { id: "vault.differs", module: "vault", title: "Needs attention in the vault", also: "differs conflict edited loose", run: () => open("vault", { kind: "differs" }) },
    { id: "vault.newer", module: "vault", title: "Updates available in the vault", also: "newer get update behind", run: () => open("vault", { kind: "newer" }) },
    { id: "vault.everyone", module: "vault", title: "Who has what checked out", also: "locks checkouts everyone", run: () => open("vault", { kind: "everyone" }) },
    { id: "vault.recent", module: "vault", title: "Changed lately", also: "recent new versions", run: () => open("vault", { kind: "recent" }) },
    { id: "vault.deleted", module: "vault", title: "Deleted files", also: "recycle bin trash restore", run: () => open("vault", { kind: "deleted" }) },
    { id: "vault.about", module: "vault", title: "About the vault", also: "mass insights numbers bom", run: () => open("vault", { kind: "about" }) },
    { id: "vault.settings", module: "vault", title: "Vault settings", also: "folder sync slack archive add-in", run: () => open("vault", { kind: "settings" }) },
    ...([["list", "List"], ["gallery", "Gallery"], ["assembly", "Assembly"]] as const).map(([id, title]) => ({
      id: `view:vault:${id}`, module: "vault" as const, title, also: "view show as", fact: "View of Vault", quiet: true,
      // The view reads it when it is drawn.
      run: () => { writeStored("helios.next.vault.view", id); open("vault"); },
    })),
  ], [open]);
  return null;
}

/** Always in the tree; renders children at once. The engine is a sibling, so nothing below ever remounts. */
export function VaultServicesProvider({ enabled, visited, active, children }: ProviderProps) {
  return (
    <>
      {children}
      {enabled && !visited.has("vault") && <ColdCommands />}
      {enabled && (
        <Guard>
          <Suspense fallback={null}>
            <Engine visited={visited} active={active} />
          </Suspense>
        </Guard>
      )}
    </>
  );
}
