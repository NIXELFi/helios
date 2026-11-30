import { renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { useSticky } from "../sticky";

it("does not swap the thing under the hand when a list moves", () => {
  const { result, rerender } = renderHook(({ s, ids }: { s: string | null; ids: string[] }) => useSticky(s, ids), { initialProps: { s: null as string | null, ids: ["a", "b"] } });
  expect(result.current).toBe("a");
  rerender({ s: null, ids: ["b", "a"] });
  expect(result.current).toBe("a");
  rerender({ s: "b", ids: ["b", "a"] });
  expect(result.current).toBe("b");
  rerender({ s: "gone", ids: ["a"] });
  expect(result.current).toBe("a");
  rerender({ s: null, ids: [] });
  expect(result.current).toBeNull();
});
