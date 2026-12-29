import { renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { usePmStore } from "@pm/lib/pmStore";
import { useCanEditMilestones } from "../useCanEditMilestones";

const caps = vi.hoisted(() => ({ held: [] as string[] }));
vi.mock("../../../org/data/useOrgData", () => ({ useMyCapabilities: () => ({ canAnywhere: (c: string) => caps.held.includes(c) }) }));

const before = usePmStore.getState();
afterEach(() => usePmStore.setState({ projectRoles: before.projectRoles, activeProjectId: before.activeProjectId }));

it.each([
  ["admin", [], true], ["lead", [], true], ["engineer", ["pm.grant_subteam_roles"], true],
  ["engineer", ["pm.edit_tasks"], false], ["viewer", [], false], [null, [], false],
] as const)("%s holding %j: %s", (role, held, may) => {
  caps.held = [...held];
  usePmStore.setState({ activeProjectId: "p", projectRoles: role ? { p: role } : {} });
  expect(renderHook(() => useCanEditMilestones()).result.current).toBe(may);
});
