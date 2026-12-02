import type { ActionHelp } from "../../model";

const L = ["logs"] as const;

/** Logs: runs, laps, panes, the map and math channels. Everything here stays on this computer. */
export const LOGS_ACTIONS: readonly ActionHelp[] = [
  // a lap
  { id: "logs.main", label: "Main lap", in: L, text: "Makes this the lap on screen, the one the others are measured against. [[m]] does the same.", topic: "logs" },
  { id: "logs.ref", label: "Reference lap", in: L, text: "Makes this the lap to compare with. The gap and the second line come from it. [[r]] does the same.", topic: "logs" },
  { id: "logs.overlay", label: ["Lay over", "Laid over"], in: L, text: "Draws this lap over the others too, without making it the reference." },
  { id: "logs.not-counted", label: "Not counted", in: L, text: "Marks the lap as not counted, such as an out lap. A tick means it is not counted." },
  { id: "logs.note", label: ["Add a note...", "Edit the note..."], in: L, text: "Writes a note on the lap." },
  { id: "logs.in-run", label: "Show it inside the whole run", in: L, text: "Shows the whole run, zoomed to this lap." },
  { id: "logs.sectors", label: /^\d+ sectors$/, in: L, text: "Splits each lap into this many sectors of equal distance." },
  { id: "logs.whole", label: "Whole run", in: L, text: "Shows the whole run by time, instead of one lap." },
  { id: "logs.howlaps", label: "How laps are found...", in: L, text: "Opens the run's details, where the start line and the rules for laps are set." },
  { id: "logs.swap", label: "Swap the two", in: L, text: "Makes the reference the main one, and the main one the reference. [[x]] does the same." },
  { id: "logs.clear-ref", label: ["Clear the reference", "Clear"], in: L, text: "Takes the comparison off. Only the main lap stays." },
  { id: "logs.compare", label: ["Compare", /^Compare with its .+/, "Compare the whole runs", "Compare the whole run with"], in: L, text: "Compares this run with the one on screen: its best lap against yours, or the whole runs by time." },
  // the map
  { id: "logs.mapcolor", label: ["Gap to the reference", "Speed", "Brake and pedal", "Another channel"], in: L, text: "What colors the track on the map." },
  { id: "logs.corners", label: "Corner names", in: L, text: "Shows the names of the corners on the map." },
  { id: "logs.startline", label: "Set the start line...", in: L, text: "Lets you press on the map where a lap starts. Laps are found again from it." },
  // a trace
  { id: "logs.moment", label: "Name this moment...", in: L, text: "Puts a marker with a name at this time. [[n]] does the same." },
  { id: "logs.marker", label: "Put a marker here", in: L, text: "Puts a marker at this time, to measure from. [[d]] does the same." },
  { id: "logs.unmark", label: ["Remove the marker", "Remove all markers"], in: L, text: "Takes the markers off." },
  { id: "logs.zoomout", label: "Zoom out one step", in: L, text: "Goes back one zoom. [[u]] does the same." },
  { id: "logs.wholelap", label: "Show the whole lap", in: L, text: "Zooms all the way out to the lap." },
  { id: "logs.add-channel", label: ["Add a channel below...", "Add a channel..."], in: L, text: "Finds a channel by name and adds a pane for it. [[a]] does the same." },
  { id: "logs.lay-channel", label: "Lay a channel over it...", in: L, text: "Draws another channel in the same pane, up to four." },
  { id: "logs.split", label: "One pane each", in: L, text: "Gives each channel of this pane a pane of its own." },
  { id: "logs.autoscale", label: "Automatic scale", in: L, text: "Lets the pane fit its scale to what is on screen again." },
  { id: "logs.taller", label: ["Taller", "Shorter"], in: L, text: "Makes the pane taller or shorter." },
  { id: "logs.axis", label: ["Distance along the lap", "Time", "Distance across"], in: L, text: "What runs along the bottom: distance, so laps line up corner by corner, or time." },
  { id: "logs.skim", label: "Skim with the pointer", in: L, text: "Moves the cursor with the pointer, without pressing." },
  // runs and layouts
  { id: "logs.details-run", label: "Details of this run", in: L, text: "Opens the run's details, and how its laps are found." },
  { id: "logs.open-log", label: "Open a log...", in: L, text: "Chooses a log file on this computer to read. [[Mod+O]] does the same.", topic: "logs" },
  { id: "logs.find", label: "Find the file...", in: L, text: "The file moved or was renamed. Choose where it is now." },
  { id: "logs.forget", label: "Remove from this list", in: L, text: "Takes the run off this list. The file on this computer stays." },
  { id: "logs.csv", label: ["Save as CSV...", "The run as CSV...", "The zoomed part as CSV..."], in: L, text: "Saves the run, or the zoomed part, as a CSV file you choose." },
  { id: "logs.kml", label: "The track as KML...", in: L, text: "Saves where the car went as a KML file, for maps." },
  { id: "logs.layout-file", label: ["Save to a file...", "Save this one...", "Save all...", "Open from a file..."], in: L, text: "Saves layouts to a file to share them, or opens layouts someone shared." },
  { id: "logs.layout-reset", label: "Put it back as it came", in: L, text: "Puts a layout that came with Helios back the way it came." },
  { id: "logs.layouts", label: "Layouts", in: L, text: "Sets of panes you can switch between with [[Mod+1]] to [[Mod+9]]." },
  { id: "logs.math-new", label: ["New math channel...", "Math channels..."], in: L, text: "A channel worked out from others with a formula, such as a ratio or a sum." },
  { id: "logs.math-show", label: "Show in the traces", in: L, text: "Adds a pane for this math channel." },
  { id: "logs.math-insert", label: ["Functions", "Over time", "Over a lap", "Operators", "Constants"], in: L, text: "Puts a function, operator or constant into the formula." },
  { id: "logs.fold", label: "Fold the track and laps", in: L, text: "Folds the map and the laps away for more room. [[f]] does the same." },
  { id: "logs.sun", label: "For bright sun", in: L, text: "More contrast, for a screen outside. [[Shift+S]] does the same." },
  { id: "logs.copy-picture", label: "Copy picture", in: L, text: "Copies a picture of what is on screen." },
  { id: "logs.classic-tiles", label: "Edit tiles in the classic view", in: L, text: "Tiles are edited in the classic look. Choose it in Settings, General, Interface." },
  { id: "logs.keys", label: "Keys", in: L, text: "Every key of Logs. [[?]] does the same.", topic: "keys" },
];
