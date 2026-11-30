import { afterEach, describe, expect, it } from "vitest";
import { hudStore, publishHud, skinOf } from "../../../modules/games/lib/skin";
import { registerSkins } from "../skins";

const IDS = ["snake", "breakout", "flappy", "tetris"];
afterEach(() => { document.body.innerHTML = ""; publishHud([]); });

describe("skins", () => {
  it("are drawn in the new look and never in classic", () => {
    registerSkins();
    document.body.innerHTML = `<div class="games-root"><canvas id="c"></canvas></div><div class="games-root nx-gm-root"><canvas id="n"></canvas></div>`;
    const at = (id: string) => document.getElementById(id) as HTMLCanvasElement;
    for (const id of IDS) {
      expect(skinOf(at("c"), id)).toBeNull();
      expect(skinOf(at("n"), id)).toBeTypeOf("function");
    }
    expect(skinOf(null, "snake")).toBeNull();
    expect(skinOf(at("n"), "blackjack")).toBeNull();
  });
  it("tells the numbers over the board only when they change", () => {
    let n = 0;
    const off = hudStore.sub(() => n++);
    publishHud([{ label: "Score", value: 1 }]);
    publishHud([{ label: "Score", value: 1 }]);
    publishHud([{ label: "Score", value: 2 }]);
    off();
    expect(n).toBe(2);
  });
});
