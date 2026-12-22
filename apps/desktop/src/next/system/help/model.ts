/**
 * The shapes of help. Everything Help says is data in `content/`: topics,
 * words, what each menu item does and what each thing on screen is. Nothing
 * here names a person, a team or a role a team made: those come from the data.
 *
 * In any text, `[[Mod+E]]` or `[[search]]` (a name from KEYS) is drawn as keys,
 * and `{show}`, `{openPart}`, `{fileManager}` are the words this system uses.
 */
import type { MarkName } from "../../kit";
import type { ShellPlace } from "../../shell";

/** Where something is said: a place of the window, Search, or the frame around everything. */
export type HelpModule = ShellPlace | "search" | "shell";

export type Block =
  | { p: string }
  | { h: string }
  | { steps: readonly string[] }
  | { list: readonly string[] }
  /** A quiet line: a caveat or a rule. */
  | { note: string }
  /** These marks, each with its meaning from the words list. */
  | { marks: readonly MarkName[] }
  /** One group of the shortcut table, by its title. */
  | { keys: string };

/** Goes there. Never acts: a place, a list, a form that saves nothing until you press its button. */
export interface ShowMe {
  label: string;
  module: ShellPlace;
  place?: unknown;
}

/** Safe things Help can start for you. None of them changes anything on the server. */
export type TryIt =
  | { label: string; kind: "search"; query: string }
  | { label: string; kind: "whatsthis" }
  | { label: string; kind: "settings" }
  | { label: string; kind: "report" };

export type TopicKind = "start" | "task" | "idea" | "place";

export interface HelpTopic {
  id: string;
  title: string;
  /** The place it is about; `general` is about all of Helios. */
  module: HelpModule | "general";
  kind: TopicKind;
  /** One sentence, shown in lists and search. */
  summary: string;
  body: readonly Block[];
  /** Other words people use for it, for search only. */
  also?: string;
  show?: ShowMe;
  try?: TryIt;
  related?: readonly string[];
}

export interface GlossaryEntry {
  id: string;
  term: string;
  text: string;
  also?: string;
  topic?: string;
  mark?: MarkName;
}

/** What one menu item or button does. `label` is what it says, with numbers and names matched loosely by the patterns. */
export interface ActionHelp {
  id: string;
  label: string | RegExp | readonly (string | RegExp)[];
  text: string;
  /** Only in these places. Without it, anywhere. */
  in?: readonly HelpModule[];
  topic?: string;
}

/** A kind of thing on screen: a file row, a task, a part. */
export interface ThingHelp {
  id: string;
  title: string;
  text: string;
  in: HelpModule;
  topic?: string;
  /** Known from a menu that holds any of these labels. */
  menuHas?: readonly (string | RegExp)[];
}

export interface MarkHelp {
  name: MarkName;
  title: string;
  text: string;
  topic?: string;
}

export const MODULE_WORD: Record<HelpModule, string> = {
  today: "Today", pm: "Projects", agora: "Agora", logs: "Logs", vault: "Vault", cfd: "CFD", paddock: "Paddock", setup: "Setup", sim: "Sim", amethyst: "Amethyst",
  games: "Games", marketplace: "Market", org: "Admin", search: "Search", shell: "Helios",
};
