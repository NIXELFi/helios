import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const car = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock("../../../../lib/car-pictures", () => ({ carAtCheckIn: car.run }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async () => ({ refs: [], virtualParts: 0 }) }));
const client = { rpc: vi.fn(async () => ({ data: null, error: null })) };
vi.mock("@helios/auth", () => ({ useSupabaseClient: () => client }));
import { useRecordRefs } from "../useRecordRefs";

describe("a car's picture at check-in", () => {
  it("comes after everything else, is not waited for, and its failure goes nowhere", async () => {
    let end!: () => void;
    car.run.mockImplementationOnce(() => new Promise<void>((_, no) => { end = () => no(new Error("down")); }));
    const { result } = renderHook(() => useRecordRefs());
    await expect(result.current.run("ver" as never, "/h/NOW/One.SLDASM", "One.SLDASM")).resolves.toBeUndefined();
    await vi.waitFor(() => expect(car.run).toHaveBeenCalledWith(client, "ver", "/h/NOW/One.SLDASM", "One.SLDASM"));
    expect(client.rpc).toHaveBeenCalledTimes(1);
    end();
    // The next one still gets its turn.
    car.run.mockResolvedValueOnce(undefined);
    await result.current.run("ver2" as never, "/h/NOW/Two.SLDASM", "Two.SLDASM");
    await vi.waitFor(() => expect(car.run).toHaveBeenCalledTimes(2));
  });
  it("is not asked for a file that is no model", async () => {
    car.run.mockClear();
    const { result } = renderHook(() => useRecordRefs());
    await result.current.run("ver" as never, "/h/a.xlsx", "a.xlsx");
    await new Promise((r) => setTimeout(r, 10));
    expect(car.run).not.toHaveBeenCalled();
  });
});
