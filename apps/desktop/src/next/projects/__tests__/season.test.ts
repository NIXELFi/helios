import { describe, expect, it } from "vitest";
import type { TaskRow } from "@helios/pm-ui";
import { placeNames, type Spot } from "../model/season";
import { sharedText } from "../model/tasks";

const measure = (t: string) => t.length * 6.6;
const spots: Spot[] = [["Chassis design freeze", "Nov 17", 5, true], ["Powertrain first fire", "Dec 8", 107, false], ["Critical design review", "Dec 15", 140, false], ["Rolling chassis", "Jan 2", 224, false], ["First drive", "Feb 9", 405, false], ["Michigan IC", "May 12", 843, false]]
  .map(([name, date, x, past], i) => ({ id: String(i), name, date, x, past }) as Spot);

describe("names on the season stage", () => {
  for (const width of [870, 700]) it(`names every milestone at ${width} and none touch`, () => {
    const at = placeNames(spots.map((s) => ({ ...s, x: (s.x / 870) * width })), width, measure, [(60 / 870) * width, (60 / 870) * width + 38]);
    expect(at.map((n) => n.id)).toEqual(spots.map((s) => s.id));
    for (const row of ["up", "down"] as const) {
      const xs = at.filter((n) => n.row === row).sort((a, b) => a.left - b.left);
      xs.forEach((n, i) => {
        const end = n.left + measure(n.label + (n.date ? ` ${n.date}` : ""));
        expect(n.left).toBeGreaterThanOrEqual(0);
        expect(end).toBeLessThanOrEqual(width + 0.01);
        if (xs[i + 1]) expect(end + 9.9).toBeLessThanOrEqual(xs[i + 1]!.left);
      });
    }
    expect(new Set(at.map((n) => n.row)).size).toBe(2);
  });
  it("has nothing to say without milestones", () => expect(placeNames([], 800, measure, [0, 38])).toEqual([]));
});

describe("tasks shared with a subteam", () => {
  const t = (p: Partial<TaskRow>) => ({ id: "x", status: "not_started", subteam_id: "ch", subteam: { id: "ch", name: "Chassis", code: "CH" }, subteams: [{ id: "ch" }, { id: "su" }], ...p }) as unknown as TaskRow;
  it("names whose they are, and only the open ones", () => {
    expect(sharedText([t({}), t({}), t({ status: "done" })], "su")).toBe("2 shared by Chassis");
    expect(sharedText([t({}), t({ subteam_id: "ae", subteam: { id: "ae", name: "Aero", code: "AE" } as never, subteams: [{ id: "ae" }, { id: "su" }] as never })], "su")).toBe("2 shared by other subteams");
    expect(sharedText([t({})], "ch")).toBe("");
    expect(sharedText([t({})], null)).toBe("");
  });
});
