/** A formula edited in the side panel reaches everything drawn from the run. */
import { act, render, screen } from "@testing-library/react";
import { beforeEach, expect, it } from "vitest";
import { logs } from "../../../lib/logs/logs-store";
import type { MathChannel } from "../../../lib/math-channels";
import { colOf, valueAt } from "../compute/column";
import { usePair } from "../model";
import { synth } from "./synthetic";

const math = (expression: string): MathChannel => ({ id: "math.x", display_name: "X", units: "", decimals: 0, color: "#fff", group: "Math", expression });

beforeEach(() => { localStorage.clear(); });

it("draws again when a math channel changes, with no other change", () => {
  const run = synth({ id: "a" });
  logs.store.setState({ sessions: [run], primaryId: null, phase: "ready" });
  logs.setCurrent("a");
  logs.setMath([math("1 + 1")]);
  const Reads = () => {
    const c = colOf(usePair().run!.store, "math.x")!;
    return <p>{`x is ${valueAt(c, 1e6)}`}</p>;
  };
  render(<Reads />);
  screen.getByText("x is 2");
  act(() => logs.setMath([math("1 + 4")]));
  screen.getByText("x is 5");
});
