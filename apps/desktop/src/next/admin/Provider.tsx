import { useCommands, useShell, type ProviderProps } from "../shell";

/** Before Admin was opened once its places are not there to be found. Only for who sees Admin in the sidebar. */
function ColdCommands() {
  const { s, open } = useShell();
  const on = s.orgEnabled;
  useCommands(() => (on ? [
    { id: "admin.people", title: "Show the team", also: "people roles access let in", module: "org", run: () => open("org", { view: "people" }) },
    { id: "admin.subteams", title: "Subteams", also: "leads cars builds", module: "org", run: () => open("org", { view: "subteams" }) },
    { id: "admin.access", title: "Who can do what", also: "roles permissions capabilities", module: "org", run: () => open("org", { view: "access" }) },
    { id: "admin.pulse", title: "Pulse", also: "numbers activity health", module: "org", run: () => open("org", { view: "pulse" }) },
    { id: "admin.reports", title: "Reports from the team", also: "bugs problems", module: "org", run: () => open("org", { view: "reports" }) },
  ] : []), [open, on]);
  return null;
}

export function AdminProvider({ enabled, visited, children }: ProviderProps) {
  return (
    <>
      {children}
      {enabled && !visited.has("org") && <ColdCommands />}
    </>
  );
}
