import { KEYS, keyText } from "../../kit";
import { VIEW_IDS, VIEW_WORD } from "../../projects/place";
import { carStore } from "../car/store";

/** Every key of the new look, in one place: Settings and Help draw this. Keys of a module work while it is on screen. */
export interface KeyRow {
  act: string;
  chords: string[];
  /** Listed only while this holds. */
  when?: () => boolean;
}
export interface KeyGroup {
  title: string;
  rows: KeyRow[];
}
const k = (act: string, ...chords: string[]): KeyRow => ({ act, chords });

export const KEY_GROUPS: KeyGroup[] = [
  {
    title: "Everywhere",
    rows: [
      k("Search, and what you can do here", KEYS.search),
      k("Today to Games", KEYS.module(1), KEYS.module(9)),
      k("Back", KEYS.back),
      k("Forward", KEYS.forward),
      k("Filter this list", KEYS.filter),
      k("Next pane", "F6"),
      k("Sidebar", KEYS.sidebar),
      { ...k("Switch car", KEYS.car), when: () => (carStore.get().cars?.length ?? 0) > 1 },
      k("Details", KEYS.inspector),
      k("Undo", KEYS.undo),
      k("Redo", KEYS.redo),
      k("Settings", KEYS.settings),
      k("Text bigger, smaller", "Mod+=", "Mod+-"),
      k("Text normal size", "Mod+0"),
      k("Help", "F1"),
      k("What's this?", "Shift+F1"),
      k("Close a line, panel or menu", "Escape"),
    ],
  },
  {
    title: "Lists",
    rows: [
      k("Open", "Enter"),
      k("Full window", " "),
      k("Select up or down", "ArrowUp", "ArrowDown"),
      k("Select more", "Shift+ArrowDown"),
      k("Refresh", KEYS.refresh),
    ],
  },
  {
    title: "Vault",
    rows: [
      k("List, Gallery, Assembly", "Mod+1", "Mod+2", "Mod+3"),
      k("Check out", "Mod+E"),
      k("Check in...", "Mod+Shift+E"),
      k("Move to the vault's Deleted place", KEYS.trash),
    ],
  },
  { title: "Projects", rows: [k("New task", "Mod+N"), k("Done", "Mod+Enter"), k(VIEW_IDS.map((v) => VIEW_WORD[v]).join(", "), "Mod+1", `Mod+${VIEW_IDS.length}`)] },
  {
    title: "Logs",
    rows: [
      k("Play", " "), k("Step", "ArrowLeft", "ArrowRight"), k("Lap before, lap after", "[", "]"), k("Main lap", "m"), k("Reference lap", "r"),
      k("Zoom out", "u"), k("Fold the map", "f"), k("Add a channel", "a"), k("Name a moment", "n"), k("Marker here", "d"), k("Sunlight", "Shift+S"), k("Layouts", "Mod+1", "Mod+9"), k("Open a log", "Mod+O"), k("All keys of Logs", "?"),
    ],
  },
  { title: "Agora", rows: [k("Approve", "y"), k("Decline", "n"), k("Clear the mark", "Delete")] },
  {
    title: "CFD",
    rows: [
      k("Curves, Waves, Studies, Lap, Inputs", "Mod+1", "Mod+5"), k("Run", "Mod+Enter"), k("Stop", "Mod+."), k("Save", "Mod+S"), k("Save a copy", "Mod+Shift+S"), k("Open a design", "Mod+O"),
      k("Play the waves", " "), k("Compare with", "r"),
    ],
  },
  { title: "Sim", rows: [k("Play the lap", " "), k("Open in Logs", "l"), k("Watch the replay", "w")] },
  {
    title: "Notes",
    rows: [
      k("Find a note", "Mod+O"), k("Filter the notes", "Mod+Shift+F"), k("Read, graph", "Mod+1", "Mod+2"), k("Find in the note", "Mod+F"), k("Next, previous found", "Mod+G", "Shift+Mod+G"), k("Read the notes again", "Mod+R"),
    ],
  },
];

/** The rows of a group that apply now. */
export const shownRows = (g: KeyGroup): KeyRow[] => g.rows.filter((r) => !r.when || r.when());

export const chordsText = (r: KeyRow): string[] => r.chords.map((c) => keyText(c));
/** `Mod+1` to `Mod+9` reads as a range, the arrows as two keys. */
export const isRange = (r: KeyRow): boolean => r.chords.length === 2 && /\d$/.test(r.chords[0]!) && /\d$/.test(r.chords[1]!);
