// Two invented autocross runs built from the studies' track and telemetry, encoded exactly like the load_csv command.
// Run 4, lap 4 has the oil pressure dip in T6; Wheel Speed RR reads 0; GPS has no fix for the first 22 s. Other paths get run 3.
import { tableFromArrays, tableToIPC } from "apache-arrow";
import FX from "./fx.js";
export const RUNS = FX.runs.map((r) => "/Users/maya/Logs/" + r.file);
// What docs/channels.yaml says: limits the findings read.
const LIM = { "engine.rpm": [13500, 14500], "engine.water_temp": [105, 115], "engine.oil_temp": [120, 135], "engine.oil_pressure": [200, 100] };
/** The head of the file on disk, with its units row. */
export const logHead = (path) => ['"Format","MoTeC CSV File",,"Workbook",""', '"Venue","North Lot",,"Vehicle","SDM27"', '"Log Date","21/11/2026",,"Driver","' + (/R3/.test(path) ? 'Tess Moreau' : 'Sam Whitlock') + '"', '', '"Time","Engine RPM","Throttle Position","Accelerator Pedal","Gear","Water Temp","Oil Temp","Oil Pressure","Fuel Pressure","Vehicle Speed","GPS Speed"', '"s","rpm","%","%","","C","C","kPa","kPa","km/h","m/s"', '', '"0","1"'].join('\n');
const HZ = 50, N = FX.track.length, [S1, S2] = FX.sectorsAt, cache = new Map();
export function buildEnvelope(path) {
  const run = FX.runs.find((r) => String(path).endsWith(r.file)) ?? FX.runs[1];
  if (cache.has(run.id)) return cache.get(run.id).slice(0);
  const hot = run.id === "R4" ? FX.traces.R4L4 : FX.traces.R3L5, calm = FX.traces.R3L5, best = run.id === "R4" ? 4 : 5;
  const K = ["speed", "rpm", "gear", "aps", "tps", "brakeF", "latG", "longG", "steer", "oilP", "water", "wheelRR"], c = Object.fromEntries(["t", "lat", "lon", "bea", "lam", "bat", "map", "ot", "fp", "fl", "fr", "rl", ...K].map((k) => [k, []]));
  let T = 0, z = 11; const rn = () => ((z = (z * 1664525 + 1013904223) >>> 0) / 4294967296 - 0.5), box = { t: 0 };
  const LAT = 33.4196, LON = -111.9312, XS = FX.track.map((p) => p[0]), YS = FX.track.map((p) => p[1]);
  for (const lap of run.laps) {
    const tr = lap.n === best ? hot : calm, own = [tr.t[S1], tr.t[S2], tr.t[N - 1] + 1 / Math.max(5, tr.speed[N - 1] / 3.6)];
    const want = lap.sectors ? [lap.sectors[0], lap.sectors[0] + lap.sectors[1], lap.time] : own.map((x) => (x / own[2]) * lap.time);
    const inv = (u) => { const a = [0, ...own], b = [0, ...want]; let k = 0; while (k < 2 && u > b[k + 1]) k++; return a[k] + ((u - b[k]) / (b[k + 1] - b[k])) * (a[k + 1] - a[k]); };
    let i = 0; const end = T + lap.time; box.t = T; // a sample exactly on the line, so lap times are exact
    while (box.t < end) {
      const u = inv(box.t - T); while (i < N - 2 && tr.t[i + 1] <= u) i++; const f = Math.max(0, Math.min(1, (u - tr.t[i]) / (tr.t[i + 1] - tr.t[i] || 1))), j = (i + 1) % N, slow = own[2] / want[2];
      for (const k of K) c[k].push(k === "gear" ? tr.gear[i] : tr[k][i] + (tr[k][j] - tr[k][i]) * f);
      const n = c.speed.length - 1; c.speed[n] *= slow; c.rpm[n] *= 0.4 + 0.6 * slow; c.water[n] = 78 + 20 * (1 - Math.exp(-box.t / 160)) + rn() * 0.3; if (lap.kind === "spin" && i > 620 && i < 660) { c.speed[n] *= 0.35; c.aps[n] = 0; }
      c.t.push(box.t); c.bea.push(box.t - T < 0.06 && lap.n > 0 ? 1 : 0);
      const fix = run.id !== "R4" || box.t > 22; c.lat.push(fix ? LAT + (YS[i] + (YS[j] - YS[i]) * f) / 111320 : NaN); c.lon.push(fix ? LON + (XS[i] + (XS[j] - XS[i]) * f) / (111320 * Math.cos(LAT * Math.PI / 180)) : NaN);
      c.lam.push(0.89 + rn() * 0.03 + (c.aps[n] < 5 ? 0.2 : 0)); c.bat.push(13.6 + rn() * 0.1); c.map.push(30 + c.tps[n] * 0.66 + rn()); c.ot.push(72 + 30 * (1 - Math.exp(-box.t / 260)) + rn() * 0.2); c.fp.push(301 + rn() * 4);
      const w = (c.speed[n] / 3.6 / (2 * Math.PI * 0.2032)) * 60; c.fl.push(w * (1 - c.steer[n] / 4000)); c.fr.push(w * (1 + c.steer[n] / 4000)); c.rl.push(w * (1 + c.aps[n] / 2600)); box.t += 1 / HZ;
    }
    T = end;
  }
  const ids = { "engine.rpm": [c.rpm, "Engine RPM", "rpm", "Engine", "#FFB800", 0, 0, 14000], "engine.tps": [c.tps, "Throttle Position", "%", "Engine", "#4FC3F7", 1, 0, 100], "engine.aps": [c.aps, "Accelerator Pedal", "%", "Engine", "#7E57C2", 1, 0, 100], "engine.gear": [c.gear, "Gear", "", "Engine", "#AED581", 0, 0, 6], "engine.water_temp": [c.water, "Water Temp", "°C", "Engine", "#66BB6A", 1, 0, 130], "engine.oil_temp": [c.ot, "Oil Temp", "°C", "Engine", "#FF8A65", 1, 0, 150], "engine.oil_pressure": [c.oilP, "Oil Pressure", "kPa", "Engine", "#FF6F00", 0, 0, 800], "engine.fuel_pressure": [c.fp, "Fuel Pressure", "kPa", "Engine", "#A1887F", 0, 0, 500], "engine.lambda": [c.lam, "Lambda", "lambda", "Engine", "#80DEEA", 3, 0.6, 1.4], "engine.map": [c.map, "MAP", "kPa", "Engine", "#90A4AE", 1, 0, 120], "engine.battery_voltage": [c.bat, "Battery Voltage", "V", "Engine", "#FFEE58", 2, 8, 16], "drivetrain.vehicle_speed": [c.speed, "Vehicle Speed", "km/h", "Drivetrain", "#EF5350", 1, 0, 120], "gps.speed": [c.speed.map((x) => x / 3.6 + rn() * 0.1), "GPS Speed", "m/s", "GPS", "#EF5350", 1, 0, 34], "gps.lat": [c.lat, "GPS Latitude", "°", "GPS", "#9CCC65", 6], "gps.lon": [c.lon, "GPS Longitude", "°", "GPS", "#9CCC65", 6], "chassis.steering_angle": [c.steer, "Steering Angle", "°", "Chassis", "#B0BEC5", 1, -140, 140], "imu.lat_g": [c.latG, "Lateral G", "g", "IMU", "#FFC627", 2, -2.5, 2.5], "imu.long_g": [c.longG, "Longitudinal G", "g", "IMU", "#26A69A", 2, -2, 2], "brake.front_pressure": [c.brakeF, "Front Brake Pressure", "kPa", "Brake", "#EF5350", 0, 0, 6000], "brake.rear_pressure": [c.brakeF.map((x) => x * 0.62), "Rear Brake Pressure", "kPa", "Brake", "#AB47BC", 0, 0, 6000], "drivetrain.wheel_speed_fl": [c.fl, "Wheel Speed FL", "rpm", "Drivetrain", "#4DB6AC", 0, 0, 1600], "drivetrain.wheel_speed_fr": [c.fr, "Wheel Speed FR", "rpm", "Drivetrain", "#81C784", 0, 0, 1600], "drivetrain.wheel_speed_rl": [c.rl, "Wheel Speed RL", "rpm", "Drivetrain", "#FFB74D", 0, 0, 1600], "drivetrain.wheel_speed_rr": [c.wheelRR, "Wheel Speed RR", "rpm", "Drivetrain", "#E57373", 0, 0, 1600], "system.beacon": [c.bea, "Beacon", "", "System", "#FFFFFF", 0, 0, 1] };
  const cols = { time_us: BigInt64Array.from(c.t, (x) => BigInt(Math.round(x * 1e6))) }, metas = [];
  for (const [id, [d, name, units, group, color, dec, min, max]] of Object.entries(ids)) { cols[id] = Float64Array.from(d); metas.push({ id, display_name: name, units, group, color, decimals: dec, data_type: "f32", source: "link_g4x", sample_rate_hz: HZ, ...(min !== undefined ? { min, max } : {}), ...(LIM[id] ? { warn: LIM[id][0], alarm: LIM[id][1] } : {}), source_header: name }); }
  const ipc = tableToIPC(tableFromArrays(cols), "stream");
  const head = new TextEncoder().encode(JSON.stringify({ rate_groups: [{ id: "rg_50", nominal_rate_hz: HZ, channel_metas: metas, ipc_offset: 0, ipc_len: ipc.byteLength }], warnings: ["Wheel Speed RR: every sample is 0"].slice(0, run.id === "R4" ? 1 : 0), duration_us: Math.round(T * 1e6) }));
  const out = new Uint8Array(4 + head.length + ipc.byteLength); new DataView(out.buffer).setUint32(0, head.length, true); out.set(head, 4); out.set(ipc, 4 + head.length); cache.set(run.id, out.buffer.slice(0)); return out.buffer;
}
