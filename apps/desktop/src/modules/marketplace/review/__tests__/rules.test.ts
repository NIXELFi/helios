import { describe, expect, it } from "vitest";
import type { PreflightReport } from "../../publish/preflight";
import { approveBlocked } from "../rules";

const rep = (codes: string[]): PreflightReport => ({ ok: codes.length === 0, errors: codes.map((code) => ({ level: "error", code, title: "", detail: "", helpTopic: "review" })), warnings: [], passed: [], raw: { scan: [], manifestErrors: [], manifestWarnings: [], at: "" } });

describe("approving", () => {
  it("waits for a scan", () => expect(approveBlocked(null, "fine")).toMatch(/Scan/));
  it("is never possible over drift, whatever is written", () => expect(approveBlocked(rep(["manifest-drift"]), "trust me")).toMatch(/cannot be approved/));
  it("needs a written reason over other problems", () => {
    expect(approveBlocked(rep(["forbidden-api"]), "  ")).toMatch(/write a note/);
    expect(approveBlocked(rep(["forbidden-api"]), "false positive")).toBeNull();
  });
  it("is open when clean", () => expect(approveBlocked(rep([]), "")).toBeNull());
});
