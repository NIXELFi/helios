import { beforeEach, expect, test, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Sidebar } from "@pm/components/Sidebar";
import { PmRouterProvider } from "@pm/lib/router";
import { usePmStore } from "@pm/lib/pmStore";
import { askBefore } from "@pm/lib/ask";

vi.mock("../../../org/data/useOrgData", () => ({
  useMyCapabilities: () => ({ can: () => false, canAnywhere: () => false }),
}));
vi.mock("@pm/lib/ask", () => ({ askBefore: vi.fn(async () => true) }));

const team = (id: string, name: string) => ({ id, name, code: id, slug: id, color: "#fff" });
const deleteSubteam = vi.fn();

beforeEach(() => {
  deleteSubteam.mockClear();
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  usePmStore.setState({
    projects: [{ id: "p", name: "SDM27", description: null }] as never,
    activeProjectId: "p",
    projectRoles: { p: "admin" },
    subteams: [team("ae", "Aero"), team("br", "Brakes"), team("ch", "Chassis")] as never,
    deleteSubteam,
  });
});

test("an admin can remove a subteam in a webview that has no prompt panel", async () => {
  const prompt = vi.fn(() => null); // what WKWebView answers
  window.prompt = prompt;
  render(<PmRouterProvider initialPath="/table"><Sidebar /></PmRouterProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Remove Aero" }));
  fireEvent.change(screen.getByLabelText("Move its tasks to"), { target: { value: "ch" } });
  expect(deleteSubteam).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  await waitFor(() => expect(deleteSubteam).toHaveBeenCalledWith("ae", "ch"));
  expect(askBefore).toHaveBeenCalledWith(expect.stringContaining("Chassis"), "Remove");
  expect(prompt).not.toHaveBeenCalled();
});
