import { db } from "./db";
import { makeBlock, makeRideRollConfig, makeSetup, makeTrackMap, makeVehicle } from "../model/factory";
import { generateRacingLine } from "../model/trackline";
import type { Setup, TrackBlock, TrackMap } from "../model/types";

/** What the STANDARD SDM26 SETUP sheet states. Everything it leaves open stays empty. */
function standardSDM26(s: Setup): Setup {
  for (const k of ["fl", "fr", "rl", "rr"] as const) {
    const front = k === "fl" || k === "fr";
    s.corners[k] = { ...s.corners[k], spring_lbs_in: front ? 200 : 225, caster_deg: front ? 4.7 : null, kpi_deg: front ? 8.7 : null };
  }
  s.aero = { ...s.aero, front_wing_height_in: 2.25, r_wing_cfg: "4th hole from top", rear_wing_height_in: 47.5 };
  s.drivetrain = { ...s.drivetrain, diff_preload_nm: 0, ramp_angle: "40 / 50", sprocket_engine: 12, sprocket_diff: 36, final_drive: 3.0 };
  return s;
}

/** The SDM26, its standard setup, its ride and roll model and the 2026 autocross course. */
export async function startSDM26(): Promise<string> {
  const car = makeVehicle({ name: "SDM26", year: 2026, series: "Formula SAE" });
  const fresh = buildTraced2026Map();
  const map = (await db.track_maps.toArray()).find((m) => m.name === fresh.name) ?? fresh;
  const setup = standardSDM26(makeSetup(car.id, { label: "Standard", track_map_id: map.id, notes: "From the standard SDM26 setup sheet." }));
  await db.transaction("rw", [db.vehicles, db.setups, db.track_maps, db.rideroll_configs], async () => {
    await db.vehicles.add(car);
    await db.setups.add(setup);
    await db.track_maps.put(map);
    await db.rideroll_configs.add(makeRideRollConfig({ vehicle_id: car.id, name: "SDM26" }));
  });
  return car.id;
}

/** Earlier versions of Setup filled an empty screen with a made-up car, drivers and lap times. */
export const isExample = (car: { notes: string }): boolean => car.notes.startsWith("Sample vehicle seeded by the Setup module");

/** Digitized from the 2026 autocross plan view: green flag start ≈ 455',
 *  red line runs east along the top of the lot with weaves, a 25' box around
 *  ~985', more weaves/slaloms out to ~1620', a right-hand loop at the east
 *  end, then west along the bottom (box ~1205') to a hook and the black-flag
 *  finish ≈ 605'. Coordinates traced in feet off the plan's 100' grid, then
 *  converted to meters (y down = south). Hand-traced — nudge blocks against
 *  the satellite layer when the real lot coordinates are dialed in. */
export function buildTraced2026Map(): TrackMap {
  const FT = 0.3048;
  const g = (xFt: number, yFt: number, rot: number, name: string): TrackBlock =>
    makeBlock("gate", xFt * FT, yFt * FT, { name, rotation_deg: rot, width_m: 4.5 });
  const sl = (xFt: number, yFt: number, rot: number, name: string, spacing = 9, cones = 5): TrackBlock =>
    makeBlock("slalom", xFt * FT, yFt * FT, { name, rotation_deg: rot, spacing_m: spacing, cone_count: cones });
  const bx = (xFt: number, yFt: number, rot: number, name: string): TrackBlock =>
    makeBlock("box", xFt * FT, yFt * FT, { name, rotation_deg: rot });

  const blocks: TrackBlock[] = [
    // Top run, heading east from the green flag.
    g(505, 38, 10, "G1"),
    g(550, 58, -10, "G2"),
    sl(660, 46, 0, "SL1", 9.5),
    g(790, 38, 5, "G3"),
    g(855, 58, -5, "G4"),
    g(915, 42, 0, "G5"),
    bx(985, 48, 0, "B1"),
    g(1055, 40, 0, "G6"),
    sl(1150, 48, 0, "SL2", 9.0),
    g(1245, 40, 8, "G7"),
    g(1310, 58, -8, "G8"),
    g(1375, 40, 8, "G9"),
    g(1440, 58, -8, "G10"),
    g(1505, 42, 0, "G11"),
    g(1565, 55, 0, "G12"),
    // East-end loop, turning south then back west.
    g(1620, 50, 20, "G13"),
    g(1655, 90, 90, "G14"),
    g(1625, 128, 160, "G15"),
    // Bottom run, heading west.
    g(1560, 148, 185, "G16"),
    sl(1455, 145, 180, "SL3", 9.5),
    g(1350, 140, 175, "G17"),
    g(1285, 158, 185, "G18"),
    bx(1205, 148, 180, "B2"),
    g(1120, 142, 180, "G19"),
    g(1040, 158, 185, "G20"),
    g(955, 142, 175, "G21"),
    sl(860, 150, 180, "SL4", 9.0),
    g(770, 145, 185, "G22"),
    // Hook down to the black-flag finish.
    g(715, 158, 200, "G23"),
    g(665, 172, 215, "G24"),
  ];

  const map = makeTrackMap("autocross", {
    name: "2026 Autocross",
    blocks,
    start_line: { x: 455 * FT, y: 48 * FT, rotation_deg: 0, width_m: 5 },
    finish_line: { x: 605 * FT, y: 178 * FT, rotation_deg: 180, width_m: 5 },
    notes: "Traced from the 2026 plan view (green flag = start, black flag = finish, boxes 25'×25'). Verify against the lot with the satellite layer.",
  });
  map.racing_line = generateRacingLine(map);
  return map;
}
