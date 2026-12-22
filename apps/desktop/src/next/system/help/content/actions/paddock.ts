import type { ActionHelp } from "../../model";

const P = ["paddock"] as const;
const S = ["setup"] as const;

/** Paddock: test days, tires, parts and problems. Its records are on this computer. */
export const PADDOCK_ACTIONS: readonly ActionHelp[] = [
  { id: "paddock.all-cars", label: "All cars", in: P, text: "Shows every car's test days and totals together." },
  { id: "paddock.add-day", label: "Add a test day by hand", in: P, text: "Adds a day with no logs, for testing that was not recorded." },
  { id: "paddock.add-run", label: "Add a run by hand", in: P, text: "Adds a run you type the distance of. It counts toward tires and parts like a logged one." },
  { id: "paddock.again", label: "Read its folder again", in: P, text: "Reads the day's folder for logs added since. A log already counted is not counted twice." },
  { id: "paddock.measure", label: "Measure", in: P, text: "Opens the four tires to type in tread depths and hardness. Nothing is saved until you press Save readings." },
  { id: "paddock.delete-set", label: "Delete the set", in: P, text: "Deletes these tires and their readings. Undo brings them back." },
  { id: "paddock.delete-reading", label: "Delete reading", in: P, text: "Deletes this measurement. The wear rate is worked out again without it. Undo brings it back." },
  { id: "paddock.log-problem", label: "Log a problem with it", in: P, text: "Starts a problem record that names this part." },
  { id: "paddock.count", label: ["Leave it out", "Count it"], in: P, text: "Whether this run adds to the day's distance, the tires and the parts." },
  { id: "paddock.where", label: ["On the car", "Spare", "Retired"], in: P, text: "Where these tires are now. Retired tires keep their history." },
  { id: "paddock.off", label: "Take it off today", in: P, text: "The part stops adding distance and hours from today." },
  { id: "paddock.on", label: "Put it back on", in: P, text: "The part adds distance and hours again." },
  { id: "paddock.follow-sheets", label: ["Follow the setup sheets", "Count every day"], in: P, text: "Clears the days you ticked or cleared by hand. A roll bar part then counts the days its setup sheet says the bar was connected." },
  { id: "paddock.typed", label: "A distance I type", in: P, text: "Uses your number for the distance up to a date. Days after it are added from the logs." },
  { id: "paddock.fixed", label: "Fixed today", in: P, text: "Marks the problem fixed, with today's date." },
  { id: "paddock.reopen", label: "Open it again", in: P, text: "Marks the problem as not fixed." },
  { id: "paddock.units", label: ["Kilometres", "Miles"], in: P, text: "How distances are shown. What is saved does not change." },
  { id: "paddock.season", label: "Season", in: P, text: "Goes to every test day and the totals." },
  { id: "paddock.save", label: "Save records to a file", in: P, text: "Saves every test day, tire, part and problem as one file, to keep or to give to someone." },
  { id: "paddock.open", label: "Open a Paddock file", in: P, text: "Adds the records of a saved file to the ones here. Of a record in both, the one changed last stays." },
  { id: "paddock.delete", label: "Delete", in: P, text: "Deletes the record. Undo brings it back. Logs in the vault are not touched." },
];

/** Setup: versions of the car's setup, the ride model and courses. Its records are on this computer. */
export const SETUP_ACTIONS: readonly ActionHelp[] = [
  { id: "setup.new-version", label: "New version from this one", in: S, text: "Adds a copy as the next version, ready to change. The original stays as it is." },
  { id: "setup.pin", label: "Compare all with this one", in: S, text: "Marks what differs from this setup, instead of from the version before. Choose it again to go back." },
  { id: "setup.add-car", label: "Add a car", in: S, text: "Adds a car with its own setups and ride model." },
  { id: "setup.save", label: "Save setups to a file", in: S, text: "Saves every car, setup, study and course as one file, to keep or to give to someone." },
  { id: "setup.open", label: "Open a setup file", in: S, text: "Adds the setups of a saved file to the ones here. Of a setup in both, the one changed last stays." },
  { id: "setup.delete-model", label: "Delete this car model", in: S, text: "Deletes these ride and roll numbers. The setups stay. Undo brings it back." },
  { id: "setup.delete-car", label: "Delete this car", in: S, text: "Deletes the car with its setups and ride model. Undo brings them back." },
  { id: "setup.units", label: ["Metric", "Inches and pounds"], in: S, text: "How the numbers are shown. What is saved does not change." },
  { id: "setup.no-name", label: "No name", in: S, text: "Has not been given a name yet. Type one at the right." },
  { id: "setup.gate", label: "Gate", in: S, text: "Adds two cones the car drives between." },
  { id: "setup.slalom", label: "Slalom", in: S, text: "Adds a row of cones to weave through." },
  { id: "setup.box", label: "Box, 25 ft square", in: S, text: "Adds a box of cones." },
  { id: "setup.line", label: ["Start line", "Finish line"], in: S, text: "Adds the line that starts or ends the lap. A course has one of each." },
  { id: "setup.new-course", label: "New course", in: S, text: "Adds an empty course to draw." },
  { id: "setup.delete-course", label: "Delete this course", in: S, text: "Deletes the course and the notes pinned on it. Undo brings them back." },
  { id: "setup.delete", label: "Delete", in: S, text: "Deletes it. Undo brings it back." },
];
