// Inlined into <head> by vite-plugins/bootSplash.ts, right after the theme
// script, so it runs before first paint. Plain ES5: no bundle, no imports.
// Tells the CSS which look is coming, starts the overlay, and asks
// Rust to show the (initially hidden) window now that the first frame is set.
(function () {
  var d = document.documentElement;
  var q;
  try { q = new URLSearchParams(location.search); } catch (e) { q = { get: function () { return null; } }; }
  var prefs = {};
  try { prefs = JSON.parse(localStorage.getItem("helios:prefs") || "{}") || {}; } catch (e) {}
  // Mirrors uiOf() in src/lib/prefs.ts: a blob from before UI_ROUND (1)
  // moves to the new look once; after that a classic choice is kept.
  var round = typeof prefs.uiRound === "number" ? prefs.uiRound : 0;
  var ui = q.get("ui") || (round >= 1 && prefs.ui === "classic" ? "classic" : "next");
  // Left by the animation preview (removed once settle was chosen).
  try { localStorage.removeItem("helios:bootAnim"); } catch (e) {}
  d.setAttribute("data-boot-ui", ui === "next" ? "next" : "classic");
  d.setAttribute("data-boot", "in");
  // The app never reported ready (a crash before the frame mounted, a
  // script that failed to load): get out of the way so whatever did render,
  // an error included, can be seen.
  function bail() {
    if (d.getAttribute("data-boot") === "in") d.removeAttribute("data-boot");
  }
  setTimeout(bail, 9000);
  window.addEventListener("error", bail);
  window.addEventListener("unhandledrejection", bail);
  // Once the hand-off has happened, later errors are none of the boot's business.
  new MutationObserver(function (_, mo) {
    if (d.getAttribute("data-boot") !== "in") {
      window.removeEventListener("error", bail);
      window.removeEventListener("unhandledrejection", bail);
      mo.disconnect();
    }
  }).observe(d, { attributes: true, attributeFilter: ["data-boot"] });
  // Windows starts the window hidden (tauri.windows.conf.json) so its first
  // visible frame is this one, in the right theme, and the open animation
  // plays on it. Rust ignores this for --hidden autostart and after the first
  // show, and shows the window anyway after a few seconds if this never runs.
  try {
    var T = window.__TAURI_INTERNALS__;
    if (T && T.invoke) {
      var p = T.invoke("boot_show", { light: d.getAttribute("data-theme") === "light", next: ui === "next" });
      if (p && p.catch) p.catch(function () {});
    }
  } catch (e) {}
})();
