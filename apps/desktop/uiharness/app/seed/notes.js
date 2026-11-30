// Amethyst: a small invented knowledge base. Returned as { path: text }.
const SUB = { suspension: "Suspension", brakes: "Brakes", engine: "Engine", aero: "Aero Design", business: "Operations", daq: "Data Acquisition" };
const n = (title, tags, body) => { const s = tags.map((t) => SUB[t]).find(Boolean); return `---\ntitle: ${title}\ncar: SDM27\n${s ? `subteam: ${s}\n` : ""}type: ${tags.includes("log") ? "test" : s ? "design" : "reference"}\ntags: [${tags.join(", ")}]\n---\n\n${body}\n`; };
export const notes = {
  "Home.md": n("Home", ["index"], "Start here. Open [[Suspension/Upright design]], [[Engine/Oil starvation]] or [[Testing/Autocross checklist]].\n\n- [ ] Move the old wiki pages\n- [x] Agree on the part number scheme, see [[Vault/Part numbers]]"),
  "Suspension/Upright design.md": n("Upright design", ["suspension", "design-review"], "# Upright design\n\nWall went from 2.5 to 3.0 mm after FEA. FOS 1.9 at 2.1 g lateral plus braking.\n\n| Case | Load | FOS |\n|---|---|---|\n| Cornering | 2.1 g | 1.9 |\n| Braking | 1.6 g | 2.4 |\n| Bump | 3.0 g | 2.1 |\n\nBearing bore is 47 H7. See [[Suspension/Kinematics rev 5]] and [[Brakes/Caliper clearance]]. #upright\n\n$$ F = m \\cdot a $$"),
  "Suspension/Kinematics rev 5.md": n("Kinematics rev 5", ["suspension"], "Pickup moved 2 mm. Roll center 38 mm, camber gain 0.6 deg per deg. Back to [[Suspension/Upright design]].\n\n![[upright-section.webp]]"),
  "Brakes/Caliper clearance.md": n("Caliper clearance", ["brakes"], "1.8 mm at full steer. Needs 1.5. Check bump next. #clearance"),
  "Engine/Oil starvation.md": n("Oil starvation in long lefts", ["engine", "daq"], "Pressure dips below 200 kPa in T6, run 4 lap 4. Not in run 3. Baffle idea in [[Engine/Oil pan baffle]].\n\n> Top up 0.3 L and repeat before cutting anything."),
  "Engine/Oil pan baffle.md": n("Oil pan baffle", ["engine"], "Two hinged doors. Hinge is in Agora. Related: [[Engine/Oil starvation]]."),
  "Testing/Autocross checklist.md": n("Autocross checklist", ["testing"], "1. Tire pressures 10.5 cold\n2. GPS fix before the out lap\n3. Wheel Speed RR sensor, it read 0 all day\n\nAfter: upload the logs, write what changed."),
  "Testing/2026-11-21 North Lot.md": n("2026-11-21 North Lot", ["testing", "log"], "Run 3 Tess 62.961, run 4 Sam 62.418. See [[Engine/Oil starvation]]."),
  "Vault/Part numbers.md": n("Part numbers", ["vault"], "27-SU-0310 is year, subteam, number. Assemblies start with A. See [[Home]]."),
  "Aero/Undertray layup.md": n("Undertray layup", ["aero"], "Four plies, 3K twill. Core stops 20 mm from the flange."),
  "Business/Cost report.md": n("Cost report", ["business"], "Export from Agora on Feb 1. Owners per subteam are in [[Home]]."),
};
