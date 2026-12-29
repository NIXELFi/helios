import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { ModulePicker } from "../src/shell/ModulePicker";

const baseProps = {
  appVersion: "3.7.0",
  updaterState: { kind: "up_to_date" as const, current: "3.7.0" },
  onUpdaterClick: () => {},
  userLabel: null as string | null,
  userSubteam: null as string | null,
  userRole: null as string | null,
  onOpenAuth: () => {},
  onSignOut: () => {},
  onDisconnect: () => {},
  onChangePassword: () => {},
  onOpenSettings: () => {},
  onOpenReport: () => {},
  canViewReports: false,
  onOpenReports: () => {},
  vaultEnabled: true,
  pmEnabled: true,
  gamesEnabled: true,
};

describe("<ModulePicker>", () => {
  it("renders Logs (active) and Vault entries, no CFD entry, no NEW badges", () => {
    render(<ModulePicker {...baseProps} active="logs" onSelect={() => {}} />);
    expect(screen.getByRole("button", { name: /logs/i })).toBeInTheDocument();
    const vaultBtn = screen.getByRole("button", { name: /vault/i });
    expect(vaultBtn).toBeInTheDocument();
    // CFD moved into the Marketplace (as a Built-in app) — no longer a sidebar entry.
    expect(screen.queryByRole("button", { name: /cfd/i })).not.toBeInTheDocument();
    // The NEW badges were dropped from the rail (PM / Games / Admin).
    expect(vaultBtn).not.toHaveTextContent(/new/i);
    expect(screen.queryByText("NEW")).not.toBeInTheDocument();
  });

  it("highlights the active module via aria-current", () => {
    render(<ModulePicker {...baseProps} active="vault" onSelect={() => {}} />);
    const vaultBtn = screen.getByRole("button", { name: /vault/i });
    expect(vaultBtn).toHaveAttribute("aria-current", "page");
    const logsBtn = screen.getByRole("button", { name: /logs/i });
    expect(logsBtn).not.toHaveAttribute("aria-current", "page");
  });

  it("calls onSelect when an entry is clicked", () => {
    const onSelect = vi.fn();
    render(<ModulePicker {...baseProps} active="logs" onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: /vault/i }));
    expect(onSelect).toHaveBeenCalledWith("vault");
  });

  // The brand header is platform-dependent (on Windows the custom TitleBar owns
  // the logo + wordmark, so the rail skips it) — pin IS_WINDOWS per case instead
  // of inheriting whatever OS the test host reports through the jsdom UA.
  it("renders the HELIOS wordmark and app version in the sidebar header (non-Windows)", async () => {
    vi.resetModules();
    vi.doMock("../src/lib/platform", async (importOriginal) => ({
      ...(await importOriginal<typeof import("../src/lib/platform")>()),
      IS_WINDOWS: false,
    }));
    const { ModulePicker: PinnedPicker } = await import("../src/shell/ModulePicker");
    render(<PinnedPicker {...baseProps} active="logs" onSelect={() => {}} />);
    expect(screen.getByText("HELIOS")).toBeInTheDocument();
    // Version appears in two spots — the sidebar header subtitle ("v3.7.0") and
    // the UpdatesPill ("✓ v3.7.0"). Exact-match the persistent subtitle label.
    expect(screen.getByText("v3.7.0")).toBeInTheDocument();
    vi.doUnmock("../src/lib/platform");
  });

  it("skips the sidebar wordmark on Windows — the custom TitleBar carries the brand", async () => {
    vi.resetModules();
    vi.doMock("../src/lib/platform", async (importOriginal) => ({
      ...(await importOriginal<typeof import("../src/lib/platform")>()),
      IS_WINDOWS: true,
    }));
    const { ModulePicker: PinnedPicker } = await import("../src/shell/ModulePicker");
    render(<PinnedPicker {...baseProps} active="logs" onSelect={() => {}} />);
    expect(screen.queryByText("HELIOS")).not.toBeInTheDocument();
    // The UpdatesPill at the rail's foot still shows the version.
    expect(screen.getByText(/v3\.7\.0/)).toBeInTheDocument();
    vi.doUnmock("../src/lib/platform");
  });

  it("invokes onUpdaterClick when the updates pill is clicked", () => {
    const onUpdaterClick = vi.fn();
    render(
      <ModulePicker
        {...baseProps}
        active="logs"
        onSelect={() => {}}
        onUpdaterClick={onUpdaterClick}
      />,
    );
    // The UpdatesPill's accessible name now mirrors its state (S9 aria-label),
    // so target it by the up-to-date description rather than the version glyph.
    fireEvent.click(screen.getByRole("button", { name: /latest version/i }));
    expect(onUpdaterClick).toHaveBeenCalled();
  });

  it("shows a Sign in pill that calls onOpenAuth when logged out", () => {
    const onOpenAuth = vi.fn();
    render(
      <ModulePicker {...baseProps} active="logs" onSelect={() => {}} userLabel={null} onOpenAuth={onOpenAuth} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^sign in$/i }));
    expect(onOpenAuth).toHaveBeenCalled();
  });

  it("shows the user label + a dropdown with Sign out / Disconnect when logged in", () => {
    const onSignOut = vi.fn();
    const onDisconnect = vi.fn();
    render(
      <ModulePicker
        {...baseProps}
        active="logs"
        onSelect={() => {}}
        userLabel="Nick M."
        onSignOut={onSignOut}
        onDisconnect={onDisconnect}
      />,
    );
    const pill = screen.getByRole("button", { name: /nick m\./i });
    fireEvent.click(pill);
    fireEvent.click(screen.getByRole("menuitem", { name: /sign out/i }));
    expect(onSignOut).toHaveBeenCalled();
    fireEvent.click(pill);
    fireEvent.click(screen.getByRole("menuitem", { name: /disconnect/i }));
    expect(onDisconnect).toHaveBeenCalled();
  });

  it("shows the user's subteam and role under their name in the pill", () => {
    render(
      <ModulePicker
        {...baseProps}
        active="logs"
        onSelect={() => {}}
        userLabel="Nick Murray"
        userSubteam="Engine"
        userRole="owner"
      />,
    );
    expect(screen.getByText("Engine")).toBeInTheDocument();
    expect(screen.getByText("owner")).toBeInTheDocument();
  });

  it("greys out the Vault button when vaultEnabled is false and still fires onSelect (Shell routes to auth)", () => {
    const onSelect = vi.fn();
    render(
      <ModulePicker {...baseProps} active="logs" onSelect={onSelect} vaultEnabled={false} />,
    );
    const vaultBtn = screen.getByRole("button", { name: /vault/i });
    expect(vaultBtn).toHaveAttribute("aria-disabled", "true");
    // aria-current is never set on a disabled entry.
    expect(vaultBtn).not.toHaveAttribute("aria-current", "page");
    // Click still fires onSelect — the Shell turns this into "open auth modal".
    fireEvent.click(vaultBtn);
    expect(onSelect).toHaveBeenCalledWith("vault");
  });

  it("greys out the Games button when gamesEnabled is false and still fires onSelect (Shell routes to auth)", () => {
    const onSelect = vi.fn();
    render(
      <ModulePicker {...baseProps} active="logs" onSelect={onSelect} gamesEnabled={false} />,
    );
    const gamesBtn = screen.getByRole("button", { name: /games/i });
    expect(gamesBtn).toHaveAttribute("aria-disabled", "true");
    // aria-current is never set on a disabled entry.
    expect(gamesBtn).not.toHaveAttribute("aria-current", "page");
    // Click still fires onSelect — the Shell turns this into "open auth modal".
    fireEvent.click(gamesBtn);
    expect(onSelect).toHaveBeenCalledWith("games");
  });

  // S9: the disabled-but-clickable Vault entry must show a real hover cue
  // (it opens sign-in) — not a no-op hover equal to its base border, and not
  // the default cursor that implies "dead".
  it("the disabled Vault entry advertises it is still clickable (S9)", () => {
    render(
      <ModulePicker {...baseProps} active="logs" onSelect={() => {}} vaultEnabled={false} />,
    );
    const vaultBtn = screen.getByRole("button", { name: /vault/i });
    // A real hover cue in the ghost-row style: text brightens to gold on hover.
    expect(vaultBtn.className).toMatch(/hover:text-asu-gold/);
    // Clickable affordance, not the dead default cursor.
    expect(vaultBtn.className).toMatch(/cursor-pointer/);
  });

  // S9: while the real version is still loading ("dev") the subtitle stays
  // empty rather than leaking a bare "vdev".
  it("hides the version instead of showing 'vdev' while loading (S9)", () => {
    render(<ModulePicker {...baseProps} active="logs" onSelect={() => {}} appVersion="dev" />);
    expect(screen.queryByText(/vdev/i)).not.toBeInTheDocument();
  });

  it("the version subtitle truncates a real version (S9)", async () => {
    // The header subtitle only exists off-Windows (see the brand-header tests
    // above) — pin the platform so this passes on a Windows test host too.
    vi.resetModules();
    vi.doMock("../src/lib/platform", async (importOriginal) => ({
      ...(await importOriginal<typeof import("../src/lib/platform")>()),
      IS_WINDOWS: false,
    }));
    const { ModulePicker: PinnedPicker } = await import("../src/shell/ModulePicker");
    render(<PinnedPicker {...baseProps} active="logs" onSelect={() => {}} appVersion="3.7.0" />);
    const line = screen.getByText("v3.7.0");
    expect(line.className).toMatch(/truncate/);
    vi.doUnmock("../src/lib/platform");
  });

  // S9: arrow keys move focus between menu items (roving focus) and Escape
  // restores focus to the trigger.
  it("supports arrow-key navigation in the account menu and restores focus on close (S9)", () => {
    render(
      <ModulePicker {...baseProps} active="logs" onSelect={() => {}} userLabel="Nick M." />,
    );
    const pill = screen.getByRole("button", { name: /nick m\./i });
    fireEvent.click(pill);
    const items = screen.getAllByRole("menuitem");
    // First item is focused on open.
    expect(items[0]).toHaveFocus();
    // ArrowDown moves to the next item.
    fireEvent.keyDown(items[0]!, { key: "ArrowDown" });
    expect(items[1]).toHaveFocus();
    // ArrowUp from the first wraps to the last.
    fireEvent.keyDown(items[1]!, { key: "ArrowUp" });
    expect(items[0]).toHaveFocus();
    fireEvent.keyDown(items[0]!, { key: "ArrowUp" });
    expect(items[items.length - 1]).toHaveFocus();
    // Escape closes and restores focus to the trigger.
    fireEvent.keyDown(items[items.length - 1]!, { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(pill).toHaveFocus();
  });

  // USERPILL-TAB: Tab must close the open account menu (it was previously left
  // orphaned/open behind the newly-focused control).
  it("closes the account menu on Tab so it isn't left orphaned (USERPILL-TAB)", () => {
    render(
      <ModulePicker {...baseProps} active="logs" onSelect={() => {}} userLabel="Nick M." />,
    );
    fireEvent.click(screen.getByRole("button", { name: /nick m\./i }));
    expect(screen.getByRole("menu")).toBeInTheDocument();
    const items = screen.getAllByRole("menuitem");
    // Tab from a menu item closes the menu (default Tab navigation proceeds).
    fireEvent.keyDown(items[0]!, { key: "Tab" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  // USERPILL-TAB: focus leaving the whole pill+menu closes it too (trigger
  // blur / tab-away), not just an explicit Tab keypress inside the menu.
  it("closes the account menu when focus leaves the component (blur)", () => {
    render(
      <>
        <ModulePicker {...baseProps} active="logs" onSelect={() => {}} userLabel="Nick M." />
        <button type="button">outside</button>
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: /nick m\./i }));
    expect(screen.getByRole("menu")).toBeInTheDocument();
    // Blur out of the menu to an element outside the component.
    const outside = screen.getByRole("button", { name: /outside/i });
    fireEvent.blur(screen.getAllByRole("menuitem")[0]!, { relatedTarget: outside });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  // VAULT-GATE-LOADING: while auth is still resolving, Vault must NOT present
  // the disabled "Sign in to use Vault" state (it would flash for a returning
  // signed-in user).
  it("does not show the disabled Vault state while auth is loading (VAULT-GATE-LOADING)", () => {
    render(
      <ModulePicker
        {...baseProps}
        active="logs"
        onSelect={() => {}}
        vaultEnabled={false}
        authLoading
      />,
    );
    const vaultBtn = screen.getByRole("button", { name: /vault/i });
    // Not marked disabled, and no "Sign in to use Vault" title flash.
    expect(vaultBtn).not.toHaveAttribute("aria-disabled", "true");
    expect(vaultBtn).not.toHaveAttribute("title", "Sign in to use Vault");
  });
});
