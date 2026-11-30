import { afterEach, describe, expect, it } from "vitest";
import { ignoreGameKey } from "../lib/gameKeys";

function press(key: string, target: HTMLElement = document.body, init: KeyboardEventInit = {}): boolean {
  let said: boolean | null = null;
  const on = (e: KeyboardEvent) => {
    said = ignoreGameKey(e);
  };
  window.addEventListener("keydown", on);
  target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));
  window.removeEventListener("keydown", on);
  return said!;
}
const add = (html: string): HTMLElement => {
  document.body.innerHTML = html;
  return document.body.querySelector("[data-x]") as HTMLElement;
};
afterEach(() => {
  document.body.innerHTML = "";
});

describe("ignoreGameKey", () => {
  it("lets a plain key through", () => {
    expect(press("h")).toBe(false);
    expect(press("ArrowLeft")).toBe(false);
  });
  it("ignores typing, menus and dialogs", () => {
    expect(press("h", add("<input data-x>"))).toBe(true);
    expect(press("h", add("<textarea data-x></textarea>"))).toBe(true);
    expect(press("h", add("<div role=menu><button data-x>a</button></div>"))).toBe(true);
    add("<div role=dialog aria-modal=true>x</div>");
    expect(press("h")).toBe(true);
  });
  it("ignores commands", () => {
    expect(press("s", document.body, { metaKey: true })).toBe(true);
    expect(press("s", document.body, { ctrlKey: true })).toBe(true);
  });
  it("new look: leaves Enter and Space to a button outside the game, not to one inside", () => {
    const root = "<div class=nx-gm-root></div>";
    expect(press("Enter", add(root + "<button data-x>Back</button>"))).toBe(true);
    expect(press(" ", add(root + "<button data-x>Back</button>"))).toBe(true);
    expect(press("ArrowUp", add(root + "<button data-x>Back</button>"))).toBe(false);
    expect(press("Enter", add(root + "<div class=games-screen><button data-x>Deal</button></div>"))).toBe(false);
  });
  it("classic: the game has Enter and Space whatever button holds the focus", () => {
    expect(press("Enter", add("<button data-x>Back</button>"))).toBe(false);
    expect(press(" ", add("<button data-x>Back</button>"))).toBe(false);
  });
});
