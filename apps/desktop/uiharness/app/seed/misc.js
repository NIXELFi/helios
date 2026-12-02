// Marketplace, games, sim, admin pulse. All invented.
import { uid, iso, day, people, subteams, st, rnd, DAY, ME } from "./org.js";
const now = Date.now();
const sha = (n) => n.toString(16).padStart(64, "0");
// ---- marketplace
export const PL = [["achilles.vd","Achilles","Suspension","0.6.0","Suspension kinematics: hardpoints, camber and toe curves, roll centers.","0.6.0",true],["chassis.coast","COAST","Chassis","0.2.0","Space frame design with torsional FEA and an optimizer.","0.1.0",true],["brakes.sdm","SDM Brakes","Brakes","0.1.0","Rotor thermal model, bias and pedal force.",null,false],["rf.aether","Aether","Data Acquisition","1.2.0","3D FDTD antenna simulator with KiCad import.",null,false],["aero.downforce","Downforce Calculator","Aero Design","1.2.0","Downforce and center of pressure from speed and coefficients.",null,true],["sus.ymd","YMD Explorer","Suspension","0.3.1","Yaw moment diagrams from tire and setup files.",null,false]];
const stid = (n) => (subteams.find((x) => x.name.startsWith(n.slice(0, 4))) ?? st("SUS")).id;
const manifest = (p) => ({ format: 1, id: p[0], name: p[1], version: p[3], description: p[4], subteam: p[2], entry: "dist/index.html", sdk: "^1.0.0", permissions: ["storage"] });
// ---- games
const G = ["snake","breakout","flappy","2048","tetris"], MG = ["plinko","blackjack"];
const base = { snake: 184, breakout: 9200, flappy: 61, 2048: 28400, tetris: 151000 };
const board = (k) => G.flatMap((g) => people.slice(0, 14).map((u, i) => ({ game_id: g, user_id: people[(i * 5 + g.length) % 28].id, display_name: people[(i * 5 + g.length) % 28].name, subteam: subteams[(i * 3) % 14].name, best: Math.round(base[g] * k * (1 - i * 0.06)) })));
const mboard = (k) => MG.flatMap((g) => people.slice(0, 12).map((u, i) => ({ game_id: g, user_id: u.id, display_name: u.name, subteam: subteams[i % 14].name, best: Math.round((5200 - i * 1100) * k) })));
// ---- sim
// ---- admin pulse
const od = (d) => { const wk = new Date(now + d * DAY).getUTCDay() % 6 === 0 ? 0.45 : 1; const g = 1 + (365 + d) / 365; const n = (b) => Math.round(b * wk * g * (0.75 + rnd() * 0.5)); return { day: day(d), users_total: Math.round(44 + (365 + d) * 0.16), users_new: rnd() < 0.2 ? 1 : 0, active_users: n(19), vault_actions: n(140), pm_actions: n(90), games_plays: n(45), notify_sent: n(22), notify_failed: 0, files_total: Math.round(2400 + (365 + d) * 6), versions_total: Math.round(7800 + (365 + d) * 31), content_bytes: 3.1e10 + (365 + d) * 9e7, storage_bytes: 3.1e10 + (365 + d) * 9e7, db_bytes: 4.1e8 + (365 + d) * 6e5, vault_files: { SDM27: 1400 + (365 + d) * 4, SDM27E: 600 + d }, computed_at: iso(0) }; };
export const series = Array.from({ length: 180 }, (_, i) => od(-180 + i));
export const overview = { as_of: iso(0), today: od(0), online_now: 31, active_7d: 74, active_30d: 96, users_new_7d: 2, users_new_30d: 7, sessions_live: 41, locks_active: 23, drafts_unpublished: 8, recycle_bin: 64, notify: { queued: 0, failed_24h: 0, sent_24h: 48, last_sent: iso(-0.01) }, games: { bets_24h: 120, scores_24h: 64, players_7d: 22, banned: 0 }, db: { bytes: 5.2e8, connections: 28, connections_active: 4, max_connections: 90, cache_hit_pct: 99.6, tables: [["pdm.versions",1.6e8,19200],["pdm.audit_log",9e7,61200],["pm.activity",4e7,22100],["pdm.refs",3.4e7,40100],["pm.tasks",1.2e7,1480]].map(([name, bytes, rows]) => ({ name, bytes, rows })) }, storage: { bytes: 6.4e10, objects: 18950 }, cron: [["notify-dispatch","* * * * *"],["gcal-sync","0 */6 * * *"],["ops-daily","5 0 * * *"]].map(([name, schedule]) => ({ name, schedule, active: true, last_status: "succeeded", last_start: iso(-0.005), last_ms: 84 })), vaults: [["SDM27",4660,13800,4.4e10,17,620],["SDM27E",1890,5150,2e10,6,180]].map(([name, files, versions, bytes, locks, actions_7d]) => ({ name, files, versions, bytes, locks, actions_7d })) };
export const opsPeople = people.map((u, i) => ({ user_id: u.id, email: u.email, display_name: u.name, subteam: subteams.find((x) => x.id === u.subteam_ids[0]).name, role: i === 0 ? "owner" : i < 4 ? "admin" : "editor", created_at: iso(-200 + i), last_sign_in_at: iso(-i * 0.3), last_active: iso(-i * 0.11), online: i < 9, vault_actions_30d: Math.round(rnd() * 300), pm_actions_30d: Math.round(rnd() * 140), games_30d: Math.round(rnd() * 60) }));
export const hourly = ["vault","pm","games"].flatMap((source) => Array.from({ length: 7 * 24 }, (_, k) => { const h = k % 24; return { source, dow: Math.floor(k / 24), hour: h, n: Math.max(0, Math.round((Math.sin((h - 12) / 24 * 6.28) + 0.6) * 18 * rnd())) }; }));
export const gameTables = {
  "games.leaderboard_alltime": board(1), "games.leaderboard_weekly": board(0.6), "games.leaderboard_money_alltime": mboard(1), "games.leaderboard_money_weekly": mboard(0.3),
  "games.leaderboard_subteams": G.flatMap((g) => subteams.map((x, i) => ({ subteam: x.name, game_id: g, subtotal: Math.round(base[g] * (3 - ((i * 3 + g.length) % 10) * 0.25)) }))),
  "games.leaderboard_budgets": subteams.map((x, i) => ({ subteam: x.name, balance: 52000 - i * 3400, staked: 90000 - i * 5000, returned: 84000 - i * 4000, bets: 320 - i * 21 })),
  "games.ledger_recent": Array.from({ length: 20 }, (_, i) => ({ id: String(i), subteam: subteams[i % 14].name, user_id: people[i].id, display_name: people[i].name, game_id: i % 2 ? "plinko" : "blackjack", stake: 200, payout: i % 3 ? 0 : 420, net: i % 3 ? -200 : 220, balance_after: 30000 - i * 90, detail: null, created_at: iso(-i / 40) })),
  "games.scores": [], "games.ratings": [{ user_id: ME, game_id: "blackjack", rating: 1240, hands_rated: 86 }],
};
export const marketRpc = {
  list_available_plugins: PL.map((p, i) => ({ id: p[0], name: p[1], subteam: stid(p[2]), is_recommended: p[6], version: p[3], manifest: manifest(p), permissions: ["storage"], installed_version: p[5], published_at: iso(-20 - i * 9) })),
  my_installed_plugins: PL.filter((p) => p[5]).map((p) => ({ plugin_id: p[0], name: p[1], subteam: stid(p[2]), is_recommended: p[6], installed_version: p[5], is_preview: false, installed_at: iso(-10), review_status: "approved", manifest: manifest(p), permissions: ["storage"], latest_version: p[3] })),
  my_published_plugins: [],
  review_queue: [{ plugin_id: "sus.ymd", name: "YMD Explorer", subteam: stid("Suspension"), version: "0.4.0", manifest: manifest(PL[5]), permissions: ["storage"], review_report: null, bundle_sha256: sha(9), bundle_bytes: 184320, published_by: people[8].id, published_at: iso(-1) }],
};
