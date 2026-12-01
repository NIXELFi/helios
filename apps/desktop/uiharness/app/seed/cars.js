// Which invented file is which car, with a picture drawn here in code (never a real one).
// cars=off: a server without the table. cars=three: a third car, from the archived vault. cars=none: nothing chosen. cars=dark: a nearly black car.
import { opt } from "../query.js";
import { files, versions, VAULT, VAULT_EV, VAULT_OLD, shaMeta } from "./vault.js";
import { projects, uid, iso, ME } from "./org.js";
const mode = opt.q.get("cars") ?? "some";
export const carProjects = mode === "three" || mode === "dark" ? [{ id: uid("c", 3), name: "SDM26", description: "last year", car_code: "SDM26", status: "active", program: "ic", created_at: iso(-500), updated_at: iso(-500) }] : [];
// A cutout as SolidWorks would leave one: no floor, cropped to the thing.
function draw(body, w, h, tall) {
  const c = document.createElement("canvas"); c.width = w; c.height = h; const g = c.getContext("2d"); g.lineJoin = "round";
  const shade = g.createLinearGradient(0, 0, 0, h); shade.addColorStop(0, body[0]); shade.addColorStop(1, body[1]);
  const r = h * (tall ? 0.2 : 0.27), y = h - r - 1;
  g.fillStyle = shade; g.beginPath(); g.moveTo(4, y); g.lineTo(w * 0.12, y - r * 0.5); g.lineTo(w * 0.36, h * 0.42); g.lineTo(w * 0.5, h * (tall ? 0.1 : 0.04)); g.lineTo(w * 0.6, h * 0.34); g.lineTo(w * 0.94, h * 0.4); g.lineTo(w - 4, y); g.closePath(); g.fill(); g.strokeStyle = body[2]; g.lineWidth = 3; g.stroke();
  for (const x of [r + w * 0.12, w - r - w * 0.06]) { g.fillStyle = "#26262a"; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); g.fillStyle = "#9a9aa2"; g.beginPath(); g.arc(x, y, r * 0.55, 0, 7); g.fill(); g.fillStyle = "#55555c"; g.beginPath(); g.arc(x, y, r * 0.16, 0, 7); g.fill(); }
  return c.toDataURL("image/png").split(",")[1];
}
const assembly = (v, re) => files.filter((f) => f.vault_id === v && /\.sldasm$/i.test(f.name)).sort((a, b) => Number(re.test(b.name)) - Number(re.test(a.name)))[0];
const row = (i, f, pic, old) => { const vs = versions.filter((v) => v.file_id === f?.id).sort((a, b) => b.version_num - a.version_num); if (f && vs[0]) { const m = shaMeta.get(vs[0].sha256); if (m) m.seen = false; } return { project_id: (projects[i] ?? carProjects[0]).id, file_id: f?.id ?? null, picture_sha: pic ? (vs[old ? 1 : 0] ?? vs[0])?.sha256 ?? null : null, picture: pic ?? null, picture_kind: "cutout", set_by: ME, created_at: iso(-3), updated_at: iso(-3) }; };
const dim = mode === "dark";
export const projectCars = mode === "off" ? null : mode === "none" ? [] : [
  row(0, assembly(VAULT, /master|car|SDM27/i), draw(dim ? ["#2c2c30", "#17171a", "#101012"] : ["#b8453c", "#7c2a24", "#5a1d19"], 560, 230)),
  row(1, assembly(VAULT_EV, /master|car|SDM27/i) ?? assembly(VAULT, /rear/i), mode === "some" ? null : draw(dim ? ["#33343a", "#1c1d20", "#111"] : ["#c9cdd4", "#8c929c", "#5d626b"], 480, 250)),
  ...(carProjects.length ? [row(2, assembly(VAULT_OLD, /master|car|SDM26/i) ?? assembly(VAULT, /front/i), draw(["#e0b13a", "#9c7620", "#6f5214"], 470, 330, true))] : []),
];
