/** The details of a channel, from one run to the next. */
import { render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { ui, pairOf } from "../model";
import { Panel } from "../Panel";
import { synth } from "./synthetic";

afterEach(() => { document.body.innerHTML = ""; });

it("says so when the chosen channel is not in the next run, and shows it again after", () => {
  const withOil = synth({ id: "a", extra: () => ({ "oil.p": 4 }), extraMeta: { "oil.p": { units: "bar" } } });
  const without = synth({ id: "b" });
  const of = (id: string) => <Panel pair={pairOf([withOil, without], id, { main: null, ref: null, overlays: [] }, true)} />;
  ui.setState({ panelTab: "channel", channelId: "oil.p", pane: null });
  const { rerender } = render(of("a"));
  expect(screen.getByText("Mean")).toBeTruthy();
  rerender(of("b"));
  expect(screen.getByText("Not in this run.")).toBeTruthy();
  rerender(of("a"));
  expect(screen.getByText("Mean")).toBeTruthy();
});
