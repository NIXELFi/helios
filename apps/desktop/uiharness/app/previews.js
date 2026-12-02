// part_preview / cached_part_preview: pictures for invented parts, in the shape the Rust commands return.
// Honest ugliness on purpose: some files have no picture, drawings are sheets, some are plain gray SolidWorks screenshots.
import { shaMeta } from "./seed/vault.js";
const URLS = Object.fromEntries(Object.entries(import.meta.glob("./parts/*.webp", { eager: true, query: "?url", import: "default" })).map(([k, v]) => [k.slice(8, -5), v]));
const RULES = [[/master assembly|sdm2/i, "car"], [/A031|front left corner/i, "corner_hero"], [/A001|front suspension/i, "susp"], [/A002|rear suspension/i, "corner"], [/upright lf/i, "upright"], [/upright rf/i, "upright_rf"], [/upright/i, "upright_b"], [/rocker|bellcrank/i, "rocker"], [/hub_rear/i, "hub_r"], [/hub/i, "hub"], [/shim/i, "shim"], [/bearing cup|cup/i, "cup"], [/clevis/i, "clevis"], [/caliper_bracket|bracket/i, "bracket"], [/caliper|ear/i, "ear"], [/spindle/i, "spindle"], [/tab/i, "tab"], [/rod end/i, "rodend"], [/blade/i, "blade"], [/boss/i, "boss"], [/gusset|node/i, "gusset"], [/insert/i, "insert"], [/plate|flange|endplate/i, "plate"], [/sleeve|bush/i, "sleeve"], [/spacer|preload/i, "spacer"], [/stud/i, "stud"], [/steer|arm/i, "steer"], [/cap/i, "cap"], [/retainer/i, "sleeve"], [/hoop|frame/i, "hoop"], [/jaw|fixture|jig/i, "jig"], [/toe/i, "toebase"], [/rotor|hat|bobbin/i, "rotor"], [/mold|mount/i, "mold"], [/wing|flap|gurney|strake/i, "wing"], [/pedal/i, "pedal"], [/plenum|runner|muffler/i, "runner"], [/sprocket|carrier|tripod/i, "sprocket"], [/stay|damper/i, "arm"], [/.*/, "part"]];
const FALL = ["plate", "spacer", "bracket", "boss", "tab", "plate", "stock", "tube", "plug", "insert"];
const hash = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
export function shapeOf(name, version) { let k = RULES.find(([r]) => r.test(name))[1]; if (/upright lf\.sldprt/i.test(name) && version && version < 14) { for (let v = version; v > 0; v--) if (URLS["up_v" + v]) return "up_v" + v; } if (!URLS[k]) k = FALL[hash(name) % FALL.length]; return k; }
const cache = new Map();
const load = (url) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
async function cutout(shape, edge, plain) {
  const img = await load(URLS[shape]); const w = 560, h = Math.round((w * img.height) / img.width), c = new OffscreenCanvas(w, h), g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(img, 0, 0, w, h);
  // the renders carry a soft floor shadow; a SolidWorks picture does not
  const im = g.getImageData(0, 0, w, h), d = im.data; for (let i = 3; i < d.length; i += 4) d[i] = Math.max(0, Math.min(255, (d[i] - 160) * 2.9)); g.putImageData(im, 0, 0); let x0 = w, y0 = h, x1 = 0, y1 = 0, lum = 0, n = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; if (d[i + 3] > 130) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; lum += 0.21 * d[i] + 0.72 * d[i + 1] + 0.07 * d[i + 2]; n++; } }
  if (!n) { x0 = y0 = 0; x1 = w; y1 = h; } const pad = 3; x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); const cw = Math.min(w, x1 + pad) - x0, ch = Math.min(h, y1 + pad) - y0;
  const full = plain ? [640, 480] : [cw, ch], s = Math.min(1, edge / Math.max(...full)), W = Math.max(1, Math.round(full[0] * s)), H = Math.max(1, Math.round(full[1] * s)), o = new OffscreenCanvas(W, H), p = o.getContext("2d");
  if (plain) { const gr = p.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, "#c9ced6"); gr.addColorStop(1, "#f4f5f7"); p.fillStyle = gr; p.fillRect(0, 0, W, H); const k = Math.min((W * 0.66) / cw, (H * 0.66) / ch); p.drawImage(c, x0, y0, cw, ch, (W - cw * k) / 2, (H - ch * k) / 2, cw * k, ch * k); p.strokeStyle = "#c22"; p.beginPath(); p.moveTo(W * 0.06, H * 0.92); p.lineTo(W * 0.12, H * 0.92); p.stroke(); p.strokeStyle = "#2a2"; p.beginPath(); p.moveTo(W * 0.06, H * 0.92); p.lineTo(W * 0.06, H * 0.84); p.stroke(); }
  else p.drawImage(c, x0, y0, cw, ch, 0, 0, W, H);
  return { o, luma: n ? Math.round(lum / n) : 128 };
}
async function sheet(name, shape, edge) {
  const s = Math.min(1, edge / 620), W = Math.round(620 * s), H = Math.round(440 * s), o = new OffscreenCanvas(W, H), p = o.getContext("2d"); p.scale(s, s); p.fillStyle = "#e6e6dc"; p.fillRect(0, 0, 620, 440); p.strokeStyle = "#555"; p.strokeRect(14, 14, 592, 412); p.strokeRect(390, 346, 216, 80); p.beginPath(); for (const y of [366, 386, 406]) { p.moveTo(390, y); p.lineTo(606, y); } p.moveTo(500, 366); p.lineTo(500, 426); p.stroke();
  const img = (await cutout(shape, 640, false)).o; p.filter = "grayscale(1) contrast(1.5) brightness(1.15)"; const r = img.height / img.width, w1 = Math.min(240, 230 / r), w2 = Math.min(150, 190 / r); p.drawImage(img, 60, 50, w1, w1 * r); p.drawImage(img, 370, 90, w2, w2 * r); p.filter = "none";
  p.strokeStyle = "#333"; p.beginPath(); p.moveTo(80, 320); p.lineTo(270, 320); p.moveTo(80, 314); p.lineTo(80, 326); p.moveTo(270, 314); p.lineTo(270, 326); p.stroke(); p.fillStyle = "#222"; p.font = "11px sans-serif"; p.fillText("114.30", 158, 315); p.fillText(name.replace(/\.[^.]+$/, "").slice(0, 34), 396, 360); p.font = "9px sans-serif"; p.fillText("SCALE 1:2", 396, 380); p.fillText("SHEET 1 OF 2", 508, 420); return { o, luma: 226 };
}
const b64 = async (o) => { const b = new Uint8Array(await (await o.convertToBlob({ type: "image/png" })).arrayBuffer()); let s = ""; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return "data:image/png;base64," + btoa(s); };
export async function preview(sha, size = "full") {
  const m = shaMeta.get(sha); if (!m) return { status: "none", preview: null, sha256: sha };
  const name = m.name, h = hash(name), hero = /^(27-SU-|SDM27 M|hub_|caliper_b|toe_l|camber|Rear_R|BC-Tab)/.test(name);
  if (!/\.(sldprt|sldasm|slddrw)$/i.test(name) || (!hero && h % 13 === 0)) return { status: "none", preview: null, sha256: sha };
  const draw = /slddrw$/i.test(name), plain = !hero && !draw && h % 17 === 3, shape = shapeOf(name, m.version), edge = size === "thumb" ? 192 : 640, key = [shape, edge, draw ? name : "", plain].join("|");
  if (!cache.has(key)) cache.set(key, (async () => { const { o, luma } = draw ? await sheet(name, shape, edge) : await cutout(shape, edge, plain); return { url: await b64(o), width: o.width, height: o.height, kind: draw ? "sheet" : plain ? "plain" : "cutout", luma }; })());
  return { status: "ready", preview: await cache.get(key), sha256: sha };
}
// What this machine has pictured before: every file on disk, and about half of the rest.
export const seenBefore = (sha) => { const m = shaMeta.get(sha); return !!m && (m.seen || /upright lf/i.test(m.name) || hash(sha) % 2 === 0); };
export const partUrl = (name) => URLS[shapeOf(name)];
