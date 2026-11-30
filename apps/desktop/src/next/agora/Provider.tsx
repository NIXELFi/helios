import { Suspense, lazy } from "react";
import { useCommands, useShell, type ProviderProps } from "../shell";

// The frame loads this file. The reads and the polling come with Runtime.
const Runtime = lazy(() => import("./Runtime"));

/** Before Agora was opened once its places are not there to be found. What a role may not see says so when it opens. */
function ColdCommands() {
  const { open } = useShell();
  useCommands(() => [
    { id: "agora-new", module: "agora", title: "Request a part...", also: "buy order purchase", run: () => open("agora", { new: true }) },
    { id: "agora-requests", module: "agora", title: "Your requests", also: "purchases parts asked", run: () => open("agora", { at: "requests" }) },
    { id: "agora-all", module: "agora", title: "All parts", also: "sheet", run: () => open("agora", { at: "all" }) },
    { id: "agora-votes", module: "agora", title: "Votes", also: "approve approvals ballot", run: () => open("agora", { at: "votes" }) },
    { id: "agora-order", module: "agora", title: "To order", run: () => open("agora", { at: "order" }) },
    { id: "agora-orders", module: "agora", title: "Orders", also: "tracking deliveries on the way", run: () => open("agora", { at: "orders" }) },
    { id: "agora-budgets", module: "agora", title: "Budgets", run: () => open("agora", { at: "budgets" }) },
    { id: "agora-paid", module: "agora", title: "Ask to be paid back...", also: "reimbursement receipt", run: () => open("agora", { at: "paid", form: true }) },
    { id: "agora-news", module: "agora", title: "Agora news", run: () => open("agora", { at: "news" }) },
    { id: "agora-season", module: "agora", title: "Season", also: "books finance money", run: () => open("agora", { at: "season" }) },
    { id: "agora-ledger", module: "agora", title: "Ledger", also: "books finance transactions", run: () => open("agora", { at: "ledger" }) },
    { id: "agora-reimburse", module: "agora", title: "Reimbursements", also: "books finance", run: () => open("agora", { at: "reimburse" }) },
    { id: "agora-loose", module: "agora", title: "Loose ends", also: "books finance", run: () => open("agora", { at: "loose" }) },
    { id: "agora-balances", module: "agora", title: "Balances", also: "books finance accounts", run: () => open("agora", { at: "balances" }) },
    { id: "agora-whatif", module: "agora", title: "What if", also: "books finance plan", run: () => open("agora", { at: "whatif" }) },
    { id: "agora-files", module: "agora", title: "Bring in files", also: "books finance statement import csv", run: () => open("agora", { at: "files" }) },
  ], [open]);
  return null;
}

/** One purchasing load and one finance load for the window, from the first visit on. */
export function AgoraProvider({ enabled, visited, active, children }: ProviderProps) {
  return (
    <>
      {children}
      {enabled && !visited.has("agora") && <ColdCommands />}
      {enabled && visited.has("agora") && (
        <Suspense fallback={null}>
          <Runtime onScreen={active === "agora"} today={active === "today"} />
        </Suspense>
      )}
    </>
  );
}
