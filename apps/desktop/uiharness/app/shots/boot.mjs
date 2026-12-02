// Frame strips of the start-up / restore animations (src/boot), for looking at.
//   node uiharness/app/shots/boot.mjs <outDir> [origin] [variants] [looks]
// Node 22+ (global WebSocket), headless Edge or Chrome over raw CDP, no installs.
// Seeks every running animation with the Web Animations API, so frames are exact
// and repeatable instead of whatever a timer happened to catch.
//   variants: comma list (default all)   looks: e.g. next-dark,classic-light (default next-dark)
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const OUT = path.resolve(process.argv[2] ?? "boot-shots");
const ORIGIN = process.argv[3] ?? "http://localhost:1488";
const VARIANTS = (process.argv[4] ?? "mark,sunrise,trace,cascade,settle").split(",");
const LOOKS = (process.argv[5] ?? "next-dark").split(",");
const W = Number(process.env.W ?? 1280), H = Number(process.env.H ?? 800);
const BROWSERS = [
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
];
const exe = process.env.BROWSER ?? BROWSERS.find((p) => fs.existsSync(p));
fs.mkdirSync(OUT, { recursive: true });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "helios-boot-cdp-"));
const port = 9300 + Math.floor(Math.random() * 400);
const proc = spawn(exe, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--mute-audio", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, `--window-size=${W},${H}`, "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function json(p, method = "GET") {
  for (let i = 0; i < 60; i++) {
    try { return await (await fetch(`http://127.0.0.1:${port}${p}`, { method })).json(); } catch { await sleep(250); }
  }
  throw new Error("browser did not start");
}

class Tab {
  static async open() {
    const t = await json("/json/new?about:blank", "PUT");
    const tab = new Tab(t);
    await new Promise((r) => (tab.ws.onopen = r));
    return tab;
  }
  constructor(t) { this.id = t.id; this.ws = new WebSocket(t.webSocketDebuggerUrl); this.n = 0; this.wait = new Map(); this.ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && this.wait.has(d.id)) { this.wait.get(d.id)(d); this.wait.delete(d.id); } }; }
  send(method, params = {}) { const id = ++this.n; this.ws.send(JSON.stringify({ id, method, params })); return new Promise((r) => this.wait.set(id, (d) => (d.error ? r(Promise.reject(new Error(method + ": " + d.error.message))) : r(d.result)))); }
  async eval(expr) { const r = await this.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; }
  async shot(file) { const r = await this.send("Page.captureScreenshot", { format: "png" }); fs.writeFileSync(file, Buffer.from(r.data, "base64")); }
  async close() { this.ws.close(); await json(`/json/close/${this.id}`).catch(() => {}); }
}

// Everything runs in the page: pause every animation that is not in `skip`, seek it.
const SEEK = `(t, mark) => { for (const a of document.getAnimations()) { if (a.__old) continue; a.pause(); a.currentTime = t; } }`;
const MARK_OLD = `() => { for (const a of document.getAnimations()) { a.__old = true; } }`;

const INTRO = [0, 100, 200, 300, 420, 560];
const EXIT = [0, 80, 160, 240, 320, 440];
const BACK = [0, 60, 120, 200, 300];

async function run(tab, variant, look) {
  const [ui, theme] = look.split("-");
  const motion = process.env.MOTION === "reduce" ? "&motion=reduce" : "";
  await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: motion ? "reduce" : "no-preference" }] });
  await tab.send("Page.navigate", { url: `${ORIGIN}/uiharness/app.html?ui=${ui}&module=${ui === "next" ? "today" : "pm"}&theme=${theme}&os=win&bootAnim=${variant}${motion}` });
  // Let the real boot finish: landed, hand-off played, overlay gone.
  for (let i = 0; i < 120; i++) {
    await sleep(250);
    const s = await tab.eval(`({ root: document.querySelector("#root")?.childElementCount ?? 0, boot: document.documentElement.getAttribute("data-boot") })`).catch(() => null);
    if (s && s.root > 0 && !s.boot) break;
  }
  await sleep(1500);
  const dir = path.join(OUT, `${variant}-${look}`);
  fs.mkdirSync(dir, { recursive: true });
  const frames = [];
  const f = async (name) => { const file = path.join(dir, `${String(frames.length).padStart(2, "0")}-${name}.png`); await tab.shot(file); frames.push(file); };

  // Intro, held so the hand-off waits for us.
  await tab.eval(`(${MARK_OLD})(); __heliosBoot.replay(1e9)`);
  await sleep(30);
  for (const t of INTRO) { await tab.eval(`(${SEEK})(${t})`); await sleep(40); await f(`intro-${t}`); }
  // Still loading (the waiting loop is a little way in).
  await tab.eval(`(${SEEK})(2100)`); await sleep(40); await f("waiting");
  // Hand-off from the end of the intro.
  await tab.eval(`(${SEEK})(900)`);
  await tab.eval(`(${MARK_OLD})(); __heliosBoot.exitNow()`);
  await sleep(30);
  for (const t of EXIT) { await tab.eval(`(${SEEK})(${t})`); await sleep(40); await f(`out-${t}`); }
  await tab.eval(`for (const a of document.getAnimations()) a.finish?.call(a)`).catch(() => {});
  await sleep(700);
  await tab.eval(`document.documentElement.removeAttribute("data-boot")`);
  await sleep(200);
  // Back from minimized.
  await tab.eval(`(${MARK_OLD})(); __heliosBoot.away()`);
  await sleep(30);
  await tab.eval(`__heliosBoot.back()`);
  await sleep(60);
  for (const t of BACK) { await tab.eval(`(${SEEK})(${t})`); await sleep(40); await f(`back-${t}`); }
  await tab.eval(`for (const a of document.getAnimations()) { try { a.finish() } catch {} }`).catch(() => {});
  return frames;
}

try {
  await json("/json/version");
  for (const t of await json("/json/list")) if (t.type === "page") await json(`/json/close/${t.id}`).catch(() => {});
  const tab = await Tab.open();
  await tab.send("Page.enable");
  await tab.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  const index = {};
  for (const look of LOOKS) for (const v of VARIANTS) {
    index[`${v}-${look}`] = (await run(tab, v, look)).map((p) => path.relative(OUT, p));
    console.log("done", v, look);
  }
  fs.writeFileSync(path.join(OUT, "frames.json"), JSON.stringify(index, null, 1));
  await tab.close();
} finally {
  proc.kill();
  await sleep(300);
  fs.rmSync(profile, { recursive: true, force: true });
}
