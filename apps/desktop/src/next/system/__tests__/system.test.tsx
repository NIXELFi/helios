import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => true), isTauri: () => false }));
vi.mock("@tauri-apps/api/path", () => ({ appLocalDataDir: vi.fn(async () => "/x") }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/plugin-notification", () => ({ isPermissionGranted: vi.fn(async () => true), requestPermission: vi.fn(), sendNotification: vi.fn() }));
vi.mock("../../../shell/report/useSubmitReport", () => ({ REPORT_BUCKET: "b", useSubmitReport: () => submitState }));
const submitState = { submit: vi.fn(async () => true), submitting: false, error: null as string | null };
const shellCtx = { openHelp: vi.fn() };
vi.mock("../../shell", async () => {
  const busy = await vi.importActual<object>("../../../shell/busy");
  return { ...busy, useShell: () => shellCtx, placeLabel: (x: string) => x };
});

import { NxScope } from "../../kit";
import { __resetBusy, busyReasons, registerBusy } from "../../../shell/busy";
import { usePrefs, DEFAULT_PREFS } from "../../../lib/prefs";
import type { ShellServices } from "../../shell";
import { clock, quietParts, toHhmm, toMinutes } from "../settings/QuietDay";
import { KEY_GROUPS, isRange } from "../settings/keyRows";
import { VIEW_IDS, VIEW_WORD } from "../../projects/place";
import { capsOf } from "../settings/Shortcuts";
import { paneOf } from "../settings/SettingsPanel";
import { authWords, dayText, noteLines, plainManual, releaseDay, updateLine } from "../words";
import { keepDraft, readDraft, titleFrom } from "../report/draft";
import { learnTeams, teamCode } from "../teams";
import { noteToSend } from "../Waiting";
import { UpdateCard } from "../UpdateCard";
import { ReportPanel } from "../report/ReportPanel";
import { ChangePassword } from "../auth/ChangePassword";

const update = { version: "6.8.0", currentVersion: "6.7.2", notes: "## Fixed\n- One \u2014 two", date: "2026-11-21 12:00:00.000 +00:00:00", _handle: {} as never };
const services = (p: Partial<ShellServices> = {}): ShellServices =>
  ({
    active: "vault", appVersion: "6.7.2", logsPlaying: false, user: { id: "u", email: "m@x.edu", user_metadata: {} }, userLabel: "Maya Okafor", userSubteamLabel: "Suspension",
    installAttempted: false, setInstallAttempted: vi.fn(), autoInstallIn: null, failedAttempts: 0, deferUsedFor: null, availableVersion: "6.8.0", deferAutoUpdate: vi.fn(), installUpdate: vi.fn(),
    updater: { state: { kind: "available", update }, recheck: vi.fn(), installAndRelaunch: vi.fn(), backgroundCheck: vi.fn() },
    setAuthModalOpen: vi.fn(), setReportKind: vi.fn(), reportKind: "bug", client: null, prefs: DEFAULT_PREFS, ...p,
  }) as unknown as ShellServices;
const show = (el: JSX.Element) => render(<NxScope>{el}</NxScope>);

beforeEach(() => {
  usePrefs.setState({ prefs: DEFAULT_PREFS });
  keepDraft(null, null);
  keepDraft(null, "u");
  __resetBusy();
  submitState.submit.mockClear();
  submitState.error = null;
});
afterEach(() => vi.useRealTimers());

describe("words", () => {
  it("sign-in trouble says what to do and keeps the server's words otherwise", () => {
    expect(authWords("Invalid login credentials").text).toBe("That email and password do not match.");
    expect(authWords("TypeError: Failed to fetch").away).toBe(true);
    expect(authWords("Something new").text).toBe("Something new");
  });
  it("updater lines and notes", () => {
    expect(updateLine({ kind: "available", update }, "6.7.2")).toBe("Helios 6.8.0 is ready. You have 6.7.2.");
    expect(updateLine({ kind: "downloading", update, downloaded: 1, total: null }, "")).toBe("Getting Helios 6.8.0.");
    expect(noteLines(update.notes)).toEqual([{ head: true, text: "Fixed" }, { head: false, text: "One, two" }]);
    expect(noteLines(null)).toEqual([]);
    expect(releaseDay(update.date)?.getDate()).toBe(21);
    expect(releaseDay("soon")).toBeNull();
    const now = new Date(2026, 10, 21, 15);
    expect(dayText(releaseDay(update.date)!, now)).toBe("Today");
  });
  it("the manual in words, code untouched", () => {
    expect(plainManual("Press **\u2318K** \u2192 go \u2014 now\n```\na \u2014 b\n```")).toBe("Press **Cmd K**, then go, now\n```\na \u2014 b\n```");
  });
});

describe("quiet hours", () => {
  it("goes round midnight", () => {
    expect(quietParts("22:00", "07:00")).toEqual([[0, 420], [1320, 1440]]);
    expect(quietParts("01:00", "02:30")).toEqual([[60, 150]]);
    expect(quietParts("05:00", "05:00")).toEqual([]);
  });
  it("reads and writes the stored form", () => {
    expect(toHhmm(toMinutes("07:45"))).toBe("07:45");
    expect(toHhmm(-15)).toBe("23:45");
    expect(toHhmm(1440)).toBe("00:00");
    expect(clock("00:00")).toBe("12 AM");
    expect(clock("13:30")).toBe("1:30 PM");
  });
});

describe("settings", () => {
  it("every asked tab has a pane, and every shortcut has caps", () => {
    expect((["general", "notifications", "data", "shortcuts", "about"] as const).map(paneOf)).toEqual(["general", "notifications", "computer", "shortcuts", "updates"]);
    for (const g of KEY_GROUPS) for (const r of g.rows) expect(capsOf(r).size, r.act).toBeGreaterThan(0);
    const layouts = KEY_GROUPS.find((g) => g.title === "Logs")!.rows.find((r) => r.act === "Layouts")!;
    expect(isRange(layouts)).toBe(true);
    expect([...capsOf(layouts)].filter((c) => /\d/.test(c))).toHaveLength(9);
  });
  it("Projects view keys name the views in the order the keys open them", () => {
    const views = KEY_GROUPS.find((g) => g.title === "Projects")!.rows.find((r) => r.chords[0] === "Mod+1")!;
    expect(views.act.split(", ")).toEqual(VIEW_IDS.map((v) => VIEW_WORD[v]));
    expect(views.act.startsWith("Dashboard, Table, Board, Calendar")).toBe(true);
    expect(views.chords).toEqual(["Mod+1", `Mod+${VIEW_IDS.length}`]);
  });
});

describe("teams", () => {
  it("knows the usual names and learns the rest, and never guesses", () => {
    expect(teamCode("suspension")).toBe("SUS");
    expect(teamCode("Robotics")).toBeNull();
    learnTeams([{ name: "Robotics", code: "ROB" }]);
    expect(teamCode("Robotics")).toBe("ROB");
    expect(noteToSend("Theo", "t@x.edu", "Suspension")).toContain("as Theo (t@x.edu) for Suspension");
    expect(noteToSend("Theo", null, null)).toContain("under Admin, People");
    expect(noteToSend("Theo", null, null)).not.toContain("Tools");
  });
});

describe("report", () => {
  it("makes a title from the first line", () => {
    expect(titleFrom("Short\nmore")).toBe("Short");
    expect(titleFrom("x".repeat(200)).length).toBeLessThanOrEqual(83);
  });
  it("keeps the words when closed, holds the restart, and sends what it shows", async () => {
    const onClose = vi.fn();
    const s = services();
    const first = show(<ReportPanel s={s} onClose={onClose} />);
    const box = await screen.findByLabelText("What happened?");
    fireEvent.change(box, { target: { value: "The list jumps\nevery time" } });
    expect(busyReasons()).toEqual(["A report is half written"]);
    first.unmount();
    expect(readDraft("bug", "u").text).toContain("The list jumps");
    expect(readDraft("bug", "other").text).toBe("");
    show(<ReportPanel s={s} onClose={onClose} />);
    expect(((await screen.findByLabelText("What happened?")) as HTMLTextAreaElement).value).toContain("every time");
    await act(async () => fireEvent.click(screen.getByText("Send report")));
    expect(submitState.submit).toHaveBeenCalledTimes(1);
    const [draft, diag] = submitState.submit.mock.calls[0] as unknown as [{ title: string; details: string; severity: string }, { module: string }];
    expect(draft).toMatchObject({ title: "The list jumps", details: "The list jumps\nevery time", severity: "annoying" });
    expect(diag.module).toBe("vault");
    expect(await screen.findByText("Sent")).toBeTruthy();
    expect(busyReasons()).toEqual([]);
  });
  it("signed out it says so before anything is typed and never sends", async () => {
    show(<ReportPanel s={services({ user: null })} onClose={vi.fn()} />);
    expect(await screen.findByText(/Sign in first, or copy this/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("What happened?"), { target: { value: "x" } });
    fireEvent.click(screen.getByText("Send report"));
    expect(submitState.submit).not.toHaveBeenCalled();
  });
});

describe("update card", () => {
  it("counts down, waits, fails and installs without taking the keyboard", async () => {
    const s = services({ autoInstallIn: 12 });
    const r = show(<UpdateCard s={s} onClose={vi.fn()} />);
    expect(await screen.findByText("Restarts in 12 s")).toBeTruthy();
    expect(document.activeElement).toBe(document.body);
    fireEvent.click(screen.getByText("In 30 minutes"));
    expect(s.deferAutoUpdate).toHaveBeenCalled();
    fireEvent.click(screen.getByText("Restart now"));
    expect(s.installUpdate).toHaveBeenCalled();
    r.unmount();
    const p = services({ logsPlaying: true });
    show(<UpdateCard s={p} onClose={vi.fn()} />);
    expect(await screen.findByText("Waits for: Logs is playing")).toBeTruthy();
    fireEvent.click(screen.getByText("Restart to update"));
    expect(p.installUpdate).not.toHaveBeenCalled();
  });
  it("hiding a countdown puts it off, and it stays when it was put off already", async () => {
    const onClose = vi.fn();
    const s = services({ autoInstallIn: 12 });
    const r = show(<UpdateCard s={s} onClose={onClose} />);
    fireEvent.click(await screen.findByLabelText("Hide"));
    expect(s.deferAutoUpdate).toHaveBeenCalledTimes(1);
    r.unmount();
    const t = services({ autoInstallIn: 12, deferUsedFor: "6.8.0" });
    show(<UpdateCard s={t} onClose={onClose} />);
    expect(screen.queryByLabelText("Hide")).toBeNull();
    fireEvent.keyDown(await screen.findByLabelText("Helios update"), { key: "Escape" });
    expect(t.deferAutoUpdate).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
  it("asks before it drops what is not finished", async () => {
    registerBusy("x", "Two files are going up");
    const s = services();
    show(<UpdateCard s={s} onClose={vi.fn()} />);
    fireEvent.click(await screen.findByText("Restart to update"));
    expect(s.installUpdate).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "Restart" }));
    expect(s.installUpdate).toHaveBeenCalledWith(["Two files are going up"]);
  });
  it("downloaded and waiting, it says for what", async () => {
    registerBusy("x", "Two files are going up");
    const s = services();
    (s.updater as { state: unknown }).state = { kind: "downloading", update, downloaded: 1, total: 1, waiting: true };
    show(<UpdateCard s={s} onClose={vi.fn()} />);
    expect(await screen.findByText("Restarts after: Two files are going up")).toBeTruthy();
    expect(screen.getByText("Restart now")).toBeTruthy();
  });
  it("keeps saying why a failed install failed, and cannot be hidden while it installs", async () => {
    const s = services({ installAttempted: true });
    (s.updater as { state: unknown }).state = { kind: "offline", error: "signature" };
    const r = show(<UpdateCard s={s} onClose={vi.fn()} />);
    expect(await screen.findByText("The update did not install")).toBeTruthy();
    expect(screen.getByText("signature")).toBeTruthy();
    r.unmount();
    const m = services();
    (m.updater as { state: unknown }).state = { kind: "installing", update };
    show(<UpdateCard s={m} onClose={vi.fn()} />);
    expect(await screen.findByText("Installing Helios 6.8.0")).toBeTruthy();
    expect(screen.queryByLabelText("Hide")).toBeNull();
  });
});

describe("change password", () => {
  it("checks here first, then asks the server once", async () => {
    const updateUser = vi.fn(async () => ({ error: null }));
    show(<ChangePassword s={services({ client: { auth: { updateUser } } as never })} onClose={vi.fn()} />);
    const a = await screen.findByLabelText("New password");
    fireEvent.change(a, { target: { value: "short" } });
    fireEvent.click(screen.getByRole("button", { name: "Change password" }));
    expect(await screen.findByText("Twelve characters or more.")).toBeTruthy();
    expect(updateUser).not.toHaveBeenCalled();
    fireEvent.change(a, { target: { value: "a long password" } });
    fireEvent.change(screen.getByLabelText("Again"), { target: { value: "a long password" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Change password" })));
    await waitFor(() => expect(updateUser).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Password changed")).toBeTruthy();
  });
});
