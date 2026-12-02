import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bootSplash } from "../../../vite-plugins/bootSplash";
import { BOOT_ANIM_KEY, BOOT_VARIANTS, DEFAULT_BOOT_VARIANT, bootVariant } from "../variants";
import { bootReady, chooseVariant, installBootMotion, replayBoot, setBootStage } from "../handoff";

const html = document.documentElement;
type Hooks = { away: () => void; back: () => void; exitNow: () => void };
const hooks = () => (window as unknown as { __heliosBoot: Hooks }).__heliosBoot;

function transform(src: string): string {
  const h = bootSplash().transformIndexHtml as { handler: (html: string) => string };
  return h.handler(src);
}

describe("variants", () => {
  it("falls back to the default for an unknown id", () => {
    expect(bootVariant("nope").id).toBe(DEFAULT_BOOT_VARIANT);
    expect(bootVariant(null).id).toBe(DEFAULT_BOOT_VARIANT);
    expect(bootVariant("trace").id).toBe("trace");
  });

  it("keeps every cold start inside the budget when the app is quick", () => {
    for (const v of BOOT_VARIANTS) expect(v.minIntro + v.exitMs).toBeLessThanOrEqual(1000);
  });
});

describe("bootSplash plugin", () => {
  it("inlines the overlay, its style and a script that knows the ids", () => {
    const out = transform("<head><!-- helios:boot-head --></head><body><!-- helios:boot-body --><div id=\"root\"></div></body>");
    expect(out).not.toContain("helios:boot-");
    expect(out).toContain('<div id="helios-boot"');
    expect(out).toContain("<style>");
    expect(out).toContain(JSON.stringify(BOOT_VARIANTS.map((v) => v.id)));
    expect(out).toContain(`if (ids.indexOf(a) < 0) a = ${JSON.stringify(DEFAULT_BOOT_VARIANT)}`);
    expect(out).not.toContain("__BOOT_");
    // The overlay comes before #root, so the app's own layers sit above it in
    // nothing but z-index.
    expect(out.indexOf("helios-boot")).toBeLessThan(out.indexOf('id="root"'));
  });

  it("gets out of the way when boot throws before the app is ready", () => {
    const out = transform("<head><!-- helios:boot-head --></head>");
    const js = out.slice(out.indexOf("<script>") + 8, out.indexOf("</script>"));
    new Function(js)();
    expect(html.getAttribute("data-boot")).toBe("in");
    window.dispatchEvent(new Event("error"));
    expect(html.hasAttribute("data-boot")).toBe(false);
  });

  it("never lets the overlay take input over the title bar", () => {
    const out = transform("<head><!-- helios:boot-head --></head>");
    const css = out.slice(out.indexOf("<style>"), out.indexOf("</style>"));
    expect(css).not.toMatch(/pointer-events:\s*auto/);
    // The restore never transforms or blurs #root itself.
    const back = css.slice(css.indexOf("back from minimized"), css.indexOf("---------- keyframes"));
    for (const rule of back.match(/#root\s*\{[^}]*\}/g) ?? []) expect(rule).toMatch(/hb-fade-back/);
  });

  it("leaves pages without the markers alone", () => {
    expect(transform("<head></head><body></body>")).toBe("<head></head><body></body>");
  });

  it("runs the boot script: picks the stored variant and the coming look", () => {
    const out = transform("<head><!-- helios:boot-head --></head>");
    const js = out.slice(out.indexOf("<script>") + 8, out.indexOf("</script>"));
    localStorage.setItem(BOOT_ANIM_KEY, "sunrise");
    localStorage.setItem("helios:prefs", JSON.stringify({ ui: "next" }));
    const invoke = vi.fn(() => Promise.resolve());
    (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = { invoke };
    try {
      new Function(js)();
      expect(html.getAttribute("data-boot-anim")).toBe("sunrise");
      expect(html.getAttribute("data-boot-ui")).toBe("next");
      expect(html.getAttribute("data-boot")).toBe("in");
      expect(invoke).toHaveBeenCalledWith("boot_show", { light: false, next: true });
      localStorage.setItem(BOOT_ANIM_KEY, "bogus");
      new Function(js)();
      expect(html.getAttribute("data-boot-anim")).toBe(DEFAULT_BOOT_VARIANT);
    } finally {
      delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
      localStorage.clear();
    }
  });
});

describe("hand-off", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => setTimeout(() => cb(0), 16));
    document.body.innerHTML = '<div id="helios-boot"><div class="hb-mark"></div><span class="hb-stage"></span></div><div id="root"></div>';
    html.setAttribute("data-boot-anim", "settle");
    installBootMotion();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    for (const a of ["data-boot", "data-boot-anim", "data-boot-away"]) html.removeAttribute(a);
    localStorage.clear();
  });

  it("waits out the intro, hands off, then clears", () => {
    replayBoot();
    expect(html.getAttribute("data-boot")).toBe("in");
    bootReady();
    vi.advanceTimersByTime(100);
    expect(html.getAttribute("data-boot")).toBe("in"); // settle's intro runs 320 ms
    vi.advanceTimersByTime(400);
    expect(html.getAttribute("data-boot")).toBe("out");
    vi.advanceTimersByTime(bootVariant("settle").exitMs + 100);
    expect(html.hasAttribute("data-boot")).toBe(false);
  });

  it("ignores ready when nothing is booting", () => {
    bootReady();
    vi.advanceTimersByTime(2000);
    expect(html.hasAttribute("data-boot")).toBe(false);
  });

  it("holds a slow replay in the waiting state", () => {
    replayBoot(2000);
    vi.advanceTimersByTime(1500);
    expect(html.getAttribute("data-boot")).toBe("in");
    vi.advanceTimersByTime(1000);
    expect(html.getAttribute("data-boot")).toBe("out");
  });

  it("feeds the stage line", () => {
    setBootStage("Signing in…");
    expect(document.querySelector(".hb-stage")?.textContent).toBe("Signing in…");
  });

  it("stores the chosen variant for the next start", () => {
    chooseVariant("trace");
    expect(localStorage.getItem(BOOT_ANIM_KEY)).toBe("trace");
    expect(html.getAttribute("data-boot-anim")).toBe("trace");
    chooseVariant("nope");
    expect(html.getAttribute("data-boot-anim")).toBe(DEFAULT_BOOT_VARIANT);
  });

  it("holds the restore pose while away and plays it on return", () => {
    hooks().away();
    expect(html.getAttribute("data-boot")).toBe("back");
    expect(html.hasAttribute("data-boot-away")).toBe(true);
    expect(document.getElementById("helios-back")).not.toBeNull();
    hooks().back();
    vi.advanceTimersByTime(20);
    expect(html.hasAttribute("data-boot-away")).toBe(false);
    expect(html.getAttribute("data-boot")).toBe("back");
    vi.advanceTimersByTime(1000);
    expect(html.hasAttribute("data-boot")).toBe(false);
  });

  it("never plays the restore over the start-up overlay", () => {
    replayBoot();
    hooks().away();
    expect(html.getAttribute("data-boot")).toBe("in");
    expect(html.hasAttribute("data-boot-away")).toBe(false);
  });
});
