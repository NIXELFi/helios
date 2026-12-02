import type { ActionHelp } from "../../model";

const S = ["sim"] as const;
const O = ["org"] as const;
const M = ["marketplace"] as const;
const N = ["amethyst"] as const;
const G = ["games"] as const;

/** Sim: runs, leaderboards, replays. */
export const SIM_ACTIONS: readonly ActionHelp[] = [
  { id: "sim.open", label: ["Open run", "Open leaderboard", "Runs"], in: S, text: "Opens the run, or the leaderboard of its course.", topic: "sim" },
  { id: "sim.logs", label: ["Open in Logs", "Beside yours in Logs"], in: S, text: "Opens the lap in Logs, with its channels.", topic: "logs" },
  { id: "sim.compare", label: ["Compare in Logs with", "Compare in Logs", "Nothing to compare with"], in: S, text: "Opens this lap in Logs beside another one: your best, the record, or another driver's." },
  { id: "sim.replay", label: ["Watch replay", "Watch against", "Watch it in the simulator"], in: S, text: "Plays the lap back in the simulator on this computer, alone or against another lap." },
  { id: "sim.drive", label: ["Drive against", "Drive it", /^Drive against .+/], in: S, text: "Starts the simulator with this lap as a ghost to drive against." },
  { id: "sim.delete", label: "Delete...", in: S, text: "Takes the run down. Only its driver can. It asks first." },
  { id: "sim.sectors", label: ["Your sectors", "Record sectors"], in: S, text: "The best time of each sector, to watch or to put beside yours." },
  { id: "sim.ranked", label: ["Only ranked", "Ranked by"], in: S, text: "Which runs the list shows, or how the board ranks them." },
  { id: "sim.picks", label: ["Your best", "The record", /^(This lap|Your best|The record), .+/], in: S, text: "The lap to drive against or compare with." },
  { id: "sim.another-lap", label: ["Another lap of this run", /^Lap \d+, .+/], in: S, text: "Compares with another lap of the same run." },
  { id: "sim.revision", label: [/^Now, revision .+/, /^Revision .+/], in: S, text: "Laps driven with this revision of the car's model. Times on an older one are kept apart." },
];

/** Admin. */
export const ADMIN_ACTIONS: readonly ActionHelp[] = [
  { id: "org.letin", label: "Let in...", in: O, text: "Gives a person who is waiting a role, so they can use Helios. A line asks which first.", topic: "org" },
  { id: "org.email", label: "Copy email", in: O, text: "Copies the person's email." },
  { id: "org.delete-account", label: "Delete account...", in: O, text: "Deletes the person's account. It asks first and says what goes with it." },
  { id: "org.add-role", label: "Add a role...", in: O, text: "Gives the person another role, in a subteam or everywhere.", topic: "roles" },
  { id: "org.show", label: /^Show [A-Z0-9][^]*$/, in: O, text: "Opens this in Admin." },
  { id: "org.rank", label: "Change rank...", in: O, text: "Changes the person's role in this subteam.", topic: "roles" },
  { id: "org.move", label: "Move to another subteam...", in: O, text: "Moves the person to another subteam." },
  { id: "org.cars", label: ["Both cars", "Combustion car", "Electric car"], in: O, text: "Which car this lead role covers." },
  { id: "org.takeaway", label: "Take it away...", in: O, text: "Takes this role from the person. A line asks first.", topic: "roles" },
  { id: "org.copy-caps", label: "Copy what it can do", in: O, text: "Copies the list of what this role can do." },
  { id: "org.delete-role", label: "Delete role", in: O, text: "Deletes the role. Dimmed while people hold it. Undo puts it back." },
  { id: "org.picture", label: ["Choose the file...", "Get the picture again", "Use the drawing"], in: O, text: "Chooses the car's picture: a file, the chosen file read again, or a plain drawing." },
  { id: "org.report", label: ["Copy as text", "Delete report..."], in: O, text: "Copies the report, or deletes it after asking." },
  { id: "org.in-pm", label: "Show in Projects", in: O, text: "Opens the subteam in Projects." },
  { id: "org.delete-subteam", label: "Delete subteam...", in: O, text: "Deletes the subteam. It asks first." },
  { id: "org.tabs", label: ["People", "Subteams", "Access", "Pulse", "Reports"], in: O, text: "The parts of Admin: people, subteams, what each role can do, how the servers are, and reports." },
];

/** Market. */
export const MARKET_ACTIONS: readonly ActionHelp[] = [
  { id: "market.open", label: [/^Open [A-Z0-9][^]*$/, "Open again"], in: M, text: "Opens the plugin.", topic: "marketplace" },
  { id: "market.install", label: [/^Install .+\.\.\.$/, "Install again..."], in: M, text: "Installs the plugin on this computer. It asks first and says what the plugin may do.", topic: "marketplace" },
  { id: "market.update", label: /^Update to .+\.\.\.$/, in: M, text: "Installs the newer version. It asks first if it may do more than before.", topic: "marketplace" },
  { id: "market.remove", label: ["Remove...", "Remove the preview..."], in: M, text: "Removes the plugin from this computer. It asks first." },
  { id: "market.show", label: "Show in Market", in: M, text: "Opens the plugin's page in Market." },
  { id: "market.pin", label: ["Keep it under Tools", "Keep it above Tools"], in: M, text: "Where the plugin sits in the sidebar." },
  { id: "market.takeback", label: ["Take it back...", "Pull it..."], in: M, text: "Take it back... withdraws a version still waiting for review. Pull it... takes an approved version out of Market. Both ask first." },
  { id: "market.id", label: "Copy id", in: M, text: "Copies the plugin's id." },
  { id: "market.lists", label: ["All plugins", "On this computer", /^Newer, \d+$/], in: M, text: "Which plugins the list shows." },
  { id: "market.close", label: "Close", in: M, text: "Closes the plugin." },
];

/** Amethyst. */
export const NOTES_ACTIONS: readonly ActionHelp[] = [
  { id: "notes.read", label: "Read", in: N, text: "Opens the note to read it.", topic: "amethyst" },
  { id: "notes.graph", label: "Show in the graph", in: N, text: "Finds the note in the graph of links." },
  { id: "notes.pin", label: ["Pin to the sidebar", "Unpin"], in: N, text: "Keeps the note in the sidebar, or takes it out." },
  { id: "notes.link", label: "Copy link to it", in: N, text: "Copies a link to the note, to paste into another note." },
  { id: "notes.folder", label: ["Choose another folder...", "Choose again...", "Forget this folder"], in: N, text: "Which folder of notes Amethyst reads. Forgetting leaves the files where they are." },
  { id: "notes.again", label: "Read it again", in: N, text: "Reads the folder again for notes that changed." },
  { id: "notes.list", label: "List what is in it", in: N, text: "Lists the notes of this folder." },
];

/** Games. */
export const GAMES_ACTIONS: readonly ActionHelp[] = [
  { id: "games.play", label: /^Play [A-Z0-9][^]*$/, in: G, text: "Starts the game." },
  { id: "games.standings", label: ["Show standings", "Standings"], in: G, text: "Who is ahead in this game." },
  { id: "games.kinds", label: ["Arcade", "Casino"], in: G, text: "The two kinds of games." },
];
