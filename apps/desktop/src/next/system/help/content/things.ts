import type { ThingHelp } from "../model";

/**
 * What a menu is about. Found by `data-help` on the element, else by the
 * items the menu holds. More particular ones come first.
 */
export const THINGS: readonly ThingHelp[] = [
  // Vault
  { id: "vault.version", in: "vault", title: "A version", text: "One check in of the file, with who made it, when, and the note. Older versions stay in the history.", topic: "vault-versions", menuHas: ["Copy SHA", /^Put v\d+ back/] },
  { id: "vault.deleted", in: "vault", title: "Something in Deleted", text: "A file or folder someone deleted. It keeps its history and can be put back.", topic: "vault-deleted", menuHas: [/^Put (\d[\d,]* )?(files? |folders? )?back$/] },
  { id: "vault.lock", in: "vault", title: "A check out", text: "Someone has this file checked out. Nobody else can check it in until they check it in or give it back.", topic: "vault-locked", menuHas: ["Only yours", /^Only what .+ has$/] },
  { id: "vault.local", in: "vault", title: "A file only on this computer", text: "It is in the Helios folder but not in the vault, or it is in Deleted.", topic: "vault-add", menuHas: ["Add to the vault", "Add to the vault...", "Show in Deleted"] },
  { id: "vault.files", in: "vault", title: "Several files", text: "What you can do with every selected file at once. A plan lists what will and will not happen first.", topic: "vault-checkin", menuHas: ["Copy names"] },
  { id: "vault.file", in: "vault", title: "A file in the vault", text: "A file the team shares. Its marks say whether this computer has the newest version, and the face or gold mark says who has it.", topic: "vault-marks", menuHas: ["Versions", "Watch", "Check out", "Give back", "Throw away..."] },
  { id: "vault.folder", in: "vault", title: "A folder", text: "A folder of the vault. What you do here is done to every file in it.", topic: "vault", menuHas: ["Pin to the sidebar", "New folder in it...", "Check out everything in it..."] },
  { id: "vault.here", in: "vault", title: "This folder", text: "The folder on screen. What you do here is done to the files in it.", topic: "vault", menuHas: ["New folder...", "Check in everything of mine here...", "Look again"] },
  { id: "vault.title", in: "vault", title: "The vault", text: "Which vault is open, and its places: what changed, who has what, Deleted and settings.", topic: "vault", menuHas: ["Vault settings", "Changed lately"] },
  // Projects
  { id: "pm.task", in: "pm", title: "A task", text: "One piece of work with an owner, dates, a status and a subteam. Changes to your own save at once; changes that reach others ask first.", topic: "pm-done", menuHas: ["Status", "Priority", "Waiting on...", "Move dates"] },
  { id: "pm.subteam", in: "pm", title: "A subteam", text: "A group of the team with its own tasks.", topic: "pm-subteams", menuHas: ["Hide for me", "Show for me", "Edit subteam..."] },
  { id: "pm.day", in: "pm", title: "A day", text: "A day of the calendar.", topic: "pm-milestones", menuHas: ["New task due this day...", "New task starting this day..."] },
  { id: "pm.more", in: "pm", title: "More in Projects", text: "What is not a button in the bar: groups, events, milestones and the deadlines report.", topic: "pm", menuHas: ["Copy deadlines...", "Read everything again"] },
  { id: "pm.title", in: "pm", title: "What Projects shows", text: "The view, the subteam and the season.", topic: "pm", menuHas: ["Late, everyone", "Mine", "All subteams"] },
  // Agora
  { id: "agora.part", in: "agora", title: "A part", text: "Something the team asked for or bought. Its line says where it is: asked, sent, approved, ordered, shipped, delivered, in hand.", topic: "agora-request", menuHas: ["Copy request number", "Copy as spreadsheet rows", "Spread shipping and tax..."] },
  { id: "agora.reimb", in: "agora", title: "A paid back request", text: "Money someone spent of their own, with the receipt, to be paid back.", topic: "agora-paid-back", menuHas: ["Pay...", /^Pay \d+\.\.\.$/, "Show its part", "Approve..."] },
  { id: "agora.budget", in: "agora", title: "A budget line", text: "Money set for one subteam or purpose this season. What is spent and on order counts against it.", topic: "agora-budgets", menuHas: ["Its parts", "Set budgets..."] },
  { id: "agora.line", in: "agora", title: "A line of the statement", text: "Money that moved, from the bank or card statement. Each needs a category and a subteam.", topic: "agora-books", menuHas: ["Copy as text", "Open in the ledger", "Its balances"] },
  // Today
  { id: "today.file", in: "today", title: "A file", text: "A file of yours that needs something, or that you left open. Vault does the rest.", topic: "today", menuHas: ["Show in Vault"] },
  { id: "today.task", in: "today", title: "A task", text: "A task of yours, or one that waits on you.", topic: "today-waiting", menuHas: ["Open in Projects", "Copy title"] },
  // Logs
  { id: "logs.lap", in: "logs", title: "A lap", text: "One lap of a run. The main lap is on screen; the reference is what it is compared with.", topic: "logs", menuHas: ["Main lap", "Reference lap"] },
  { id: "logs.pane", in: "logs", title: "A pane of traces", text: "One or more channels over time or distance.", topic: "logs", menuHas: ["Put a marker here", "Add a channel below..."] },
  { id: "logs.run", in: "logs", title: "A run", text: "One log file, read on this computer.", topic: "logs", menuHas: ["Save as CSV...", "Remove from this list", "Find the file..."] },
  { id: "logs.layout", in: "logs", title: "A layout", text: "A set of panes you can switch to.", topic: "logs", menuHas: ["Save to a file...", "Put it back as it came"] },
  { id: "logs.more", in: "logs", title: "More in Logs", text: "Channels, math, comparing runs, export and layouts.", topic: "logs", menuHas: ["New math channel...", "Copy picture"] },
  // CFD
  { id: "cfd.run", in: "cfd", title: "A run", text: "One calculation of the design.", topic: "cfd", menuHas: ["Measure against this"] },
  { id: "cfd.study", in: "cfd", title: "A study", text: "Many runs with changed inputs, looking for the best.", topic: "cfd", menuHas: ["Copy trials as a table", "Copy of this study..."] },
  { id: "cfd.design", in: "cfd", title: "A design", text: "A file of the engine's inputs, on this computer.", topic: "cfd", menuHas: ["Open inputs", "Add to Compare", "Take off the list"] },
  // Paddock and Setup
  { id: "paddock.day", in: "paddock", title: "A test day", text: "One day of running, with the logs that were read for it.", topic: "paddock", menuHas: ["Read its folder again", "Add a run by hand"] },
  { id: "paddock.set", in: "paddock", title: "A set of tires", text: "Four tires that run together. Each has its own serial number and readings.", topic: "paddock-tires", menuHas: ["Measure", "Delete the set"] },
  { id: "setup.version", in: "setup", title: "A setup", text: "One version of how the car is set up.", topic: "setup", menuHas: ["New version from this one"] },
  // the rest
  { id: "sim.run", in: "sim", title: "A run", text: "One drive in the simulator, with its laps.", topic: "sim", menuHas: ["Watch replay", "Open run"] },
  { id: "org.person", in: "org", title: "A person", text: "Someone with an account, and their roles.", topic: "roles", menuHas: ["Copy email", "Let in...", "Change rank..."] },
  { id: "org.role", in: "org", title: "A role", text: "What people with it can do. It is chosen in Admin.", topic: "roles", menuHas: ["Copy what it can do"] },
  { id: "market.plugin", in: "marketplace", title: "A plugin", text: "A tool someone made for Helios.", topic: "marketplace", menuHas: ["Show in Market", /^Install /, /^Update to /] },
  { id: "notes.note", in: "amethyst", title: "A note", text: "A file of the notes folder.", topic: "amethyst", menuHas: ["Show in the graph", "Copy link to it"] },
  { id: "games.game", in: "games", title: "A game", text: "Play it, or see who is ahead.", topic: "games", menuHas: ["Show standings"] },
  { id: "search.result", in: "search", title: "A search result", text: "Something Search found. Enter opens it.", topic: "search", menuHas: ["Open"] },
  { id: "shell.car", in: "shell", title: "The car Helios is on", text: "Projects, Vault, Agora and Today show this car. Choose another to switch all of them; a vault that is sending files switches when it is done.", topic: "cars", menuHas: ["Keep the vault where it is", "Switch the vault now, closing what is open"] },
  { id: "shell.account", in: "shell", title: "You and Helios", text: "Settings, how it looks, help, and your account.", topic: "help", menuHas: ["Settings...", "Sign out"] },
  { id: "shell.place", in: "shell", title: "A place in the sidebar", text: "One part of Helios. The key beside it goes there from anywhere.", topic: "start", menuHas: [/^Open [A-Z0-9][^]*$/] },
];
