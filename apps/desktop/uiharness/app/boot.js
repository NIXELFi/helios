import "./clock.js";
import { opt } from "./query.js";
import { installDigest } from "./content.js";
import { installRealtime } from "./realtime.js";
import { installNet, URLB, session } from "./net.js";
import { installNative, cfdStudies } from "./native.js";
import { projects, ME } from "./seed/org.js";
import { VAULT, ROOT } from "./seed/vault.js";
import { RUNS } from "./seed/logs.js";
import "./control.js";
if (opt.os === "win") { Object.defineProperty(navigator, "userAgent", { get: () => "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/142 Safari/537.36 Edg/142" }); Object.defineProperty(navigator, "platform", { get: () => "Win32" }); }
else if (!/Mac/.test(navigator.platform)) Object.defineProperty(navigator, "platform", { get: () => "MacIntel" });
if (opt.motion === "reduce") { const mm = window.matchMedia.bind(window); window.matchMedia = (q) => (/prefers-reduced-motion/.test(q) ? { ...mm(q), matches: /reduce\)/.test(q), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} } : mm(q)); }
const ls = (k, v) => localStorage.setItem(k, typeof v === "string" ? v : JSON.stringify(v));
if (!opt.keep) { localStorage.clear(); sessionStorage.clear(); }
if (opt.state !== "noconn") ls("helios:supabase-connection", { url: URLB, anonKey: "stub" });
if (opt.state !== "signedout" && opt.state !== "noconn") ls("sb-127-auth-token", session());
// ui: the shell reads prefs.ui. If the pref moves, change it here only.
ls("helios:prefs", { ui: opt.ui, uiRound: 1, theme: opt.theme, landing: "last", lastModule: opt.ui === "classic" && ["org", "today"].includes(opt.module) ? "pm" : opt.module, autoUpdate: false, ...JSON.parse(opt.prefs ?? "{}") });
ls("helios:ui", opt.ui);
ls("helios:lastView:__project__", opt.pm); ls(`helios:activeProject:${ME}`, (opt.project === "ev" ? projects[1] : projects[0])?.id ?? "");
ls("helios:purchasing:view", opt.agora);
const fresh = opt.state === "noconn"; // first run: nothing on this machine is set up yet
const none = fresh || opt.state === "empty" || opt.state === "blank";
if (!fresh) { ls("helios.vault.activeVaultId", VAULT); if (opt.state !== "nofolder") { ls("helios.vault.localFolder", ROOT); ls("helios.vault.downloadMode", { [VAULT]: opt.sync }); ls("helios.vault.downloadMode.welcomed", "true"); } ls("helios:kb:root", "/Users/maya/Amethyst"); }
ls("helios.app-state.v1", { version: 1, lastWorkspaceId: opt.ws, recentSessions: none ? [] : RUNS, viewStateBySession: {}, lapSelection: null, sessionMeta: {} });
if (!none) ls("helios.cfd.v2", cfdStudies());
if (opt.module === "org") ls("helios.next.sidebar.tools", true); // Admin is behind Tools
for (const [k, v] of opt.q) if (k.startsWith("ls.")) localStorage.setItem(k.slice(3), v); // ?ls.some:key=value
installDigest(); installNet(); installRealtime(); installNative();
if (opt.state === "offline" && !opt.after) window.__harness.offline();
if (opt.after) setTimeout(() => window.__harness.set(opt.state), opt.after);
window.__harness.misses = window.__misses;
await import("../../src/main.tsx");
// Admin and Today are not landing prefs: press their rail entry once it exists, the way a person would.
const LABEL = { org: "Admin", today: "Today" }[opt.module];
if (LABEL) { const t = setInterval(() => { const el = document.querySelector(`[data-module="${opt.module}"]`) ?? [...document.querySelectorAll("button, a, [role=option], [role=treeitem]")].find((b) => b.innerText?.trim().split("\n")[0] === LABEL); if (el) { clearInterval(t); el.click(); } }, 200); setTimeout(() => clearInterval(t), 15000); }
