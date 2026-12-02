import type { ActionHelp } from "../../model";

const C = ["cfd"] as const;

/** CFD: designs, runs, studies, laps and compare. Designs are files on this computer. */
export const CFD_ACTIONS: readonly ActionHelp[] = [
  // a run
  { id: "cfd.measure", label: "Measure against this", in: C, text: "Makes this run the one the curves are measured against. [[r]] does the same." },
  { id: "cfd.draw-too", label: "Draw it too", in: C, text: "Draws this run's curve beside the one on screen." },
  { id: "cfd.use-inputs", label: ["Use these inputs", /^Use .+/], in: C, text: "Puts this run's inputs into the design. Nothing is saved until you save the design." },
  { id: "cfd.export", label: ["Export", /^.+, (CSV|JSON)\.\.\.$/, "Export every result..."], in: C, text: "Saves results as a file you choose." },
  { id: "cfd.report", label: ["Report...", "Report of its runs..."], in: C, text: "Makes a report of the runs, to read or share." },
  { id: "cfd.stop", label: "Stop", in: C, text: "Stops the run while it is running. [[Mod+.]] does the same." },
  { id: "cfd.delete", label: "Delete", in: C, text: "Deletes the run or study." },
  // inputs
  { id: "cfd.same-pipes", label: "Same for every pipe here", in: C, text: "Gives every pipe of this group the values of this one. Undo takes it back." },
  { id: "cfd.dup-pipe", label: "Duplicate", in: C, text: "Adds a copy of this pipe after it." },
  { id: "cfd.remove-pipe", label: "Remove", in: C, text: "Takes this pipe out of the design." },
  { id: "cfd.file", label: "The file", in: C, text: "The design file this came from." },
  // laps
  { id: "cfd.lap-csv", label: ["Lap channels, CSV...", "This crank angle, CSV..."], in: C, text: "Saves the numbers as a CSV file you choose." },
  { id: "cfd.review", label: "Design review page...", in: C, text: "Saves a page for a design review, with the curve and the lap." },
  { id: "cfd.picture", label: "Picture of the map...", in: C, text: "Saves a picture of the map as a PNG file you choose." },
  // designs
  { id: "cfd.new-copy", label: [/^Copy of .+\.\.\.$/, "Make a copy...", "Copy of this study..."], in: C, text: "Starts a new one from a copy of this. The original stays as it is." },
  { id: "cfd.template", label: /^.+\.\.\.$/, in: C, text: "Starts a new design from this template." },
  { id: "cfd.open-design", label: ["Open a design...", "Open inputs", "All designs", "All inputs"], in: C, text: "Opens a design, or its inputs. [[Mod+O]] chooses a design file." },
  { id: "cfd.add-compare", label: "Add to Compare", in: C, text: "Puts the design's last finished run in Compare." },
  { id: "cfd.forget", label: "Take off the list", in: C, text: "Takes the design off this list. The file stays. Delete its runs first." },
  { id: "cfd.bring-in", label: "Bring in results...", in: C, text: "Reads results someone saved to a file." },
  { id: "cfd.save", label: "Save", in: C, text: "Saves the design's inputs to its file. [[Mod+S]] does the same." },
  { id: "cfd.discard", label: "Put the file's inputs back", in: C, text: "Throws away the changes to the inputs since the last save." },
  // studies
  { id: "cfd.copy-trials", label: ["Copy trials as a table", "Copy its inputs"], in: C, text: "Copies the numbers as a table, to paste into a spreadsheet." },
  { id: "cfd.narrow", label: ["Narrow around the best", /^Narrow, up to \d+ rounds$/], in: C, text: "Runs a new, closer study around the best trial. More rounds stop when a round gains less than half a percent." },
  { id: "cfd.speed", label: /^\d+(\.\d+)?x$/, in: ["cfd", "logs"], text: "How fast it plays." },
];
