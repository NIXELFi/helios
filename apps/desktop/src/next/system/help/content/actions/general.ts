import type { ActionHelp } from "../../model";

/** Today. */
export const TODAY_ACTIONS: readonly ActionHelp[] = [
  { id: "today.show-vault", label: ["Show in Vault", "Open the Vault"], in: ["today"], text: "Opens the file in Vault, where you can check it out or in.", topic: "vault" },
  { id: "today.checkout", label: "Check out...", in: ["today"], text: "Opens the file in Vault with its details, where Check out is one press away. Nothing is checked out from Today.", topic: "vault-checkout" },
  { id: "today.checkin", label: "Check in...", in: ["today"], text: "Opens the file in Vault with the check in line, to write what changed. Nothing is sent until you press it there.", topic: "vault-checkin" },
  { id: "today.open-pm", label: "Open in Projects", in: ["today"], text: "Opens the task in Projects, with its details.", topic: "pm" },
  { id: "today.copy-title", label: "Copy title", in: ["today"], text: "Copies the task's name." },
  { id: "today.ask", label: ["Ask...", "Ask again..."], in: ["today"], text: "On a task, adds a comment for its owner and posts it in the team Slack. On a file, copies a message for the person who has it.", topic: "today-waiting" },
  { id: "today.give", label: ["Give...", "Someone else..."], in: ["today"], text: "Puts a task with nobody on it on someone in its subteam. A line says what is posted in the team Slack before it is saved.", topic: "today-waiting" },
  { id: "today.take", label: "Take it...", in: ["today"], text: "Puts a task with nobody on it on you. A line says what is posted in the team Slack before it is saved.", topic: "today-waiting" },
  { id: "today.nobody", label: "Nobody is in this subteam", in: ["today"], text: "The directory lists nobody in this subteam, so there is nobody to give it to." },
  { id: "today.request", label: "Request...", in: ["today"], text: "Opens a new request in Agora. Nothing is saved until you press Save.", topic: "agora-request" },
  { id: "today.all", label: /^All \d+$/, in: ["today"], text: "Opens the whole list where it lives." },
  { id: "today.open-in", label: ["Open in Logs", "Open in Agora"], in: ["today"], text: "Opens it in its own place." },
  { id: "today.countdown-set", label: ["Set countdown...", "Change countdown..."], in: ["today"], text: "Sets the countdown under the date, such as 42 days to Competition, for everyone on this car. A line says who sees it before it is saved. Roles that may plan the season set it.", topic: "today" },
  { id: "today.countdown-remove", label: "Remove countdown...", in: ["today"], text: "Takes the countdown away from Today for everyone on this car. A line asks first, and Undo puts it back.", topic: "today" },
  { id: "today.reload", label: ["Reload", "Reloading"], in: ["today"], text: "Reads it again from the server." },
];

/** The frame around everything: the account menu, the sidebar, the window. */
export const SHELL_ACTIONS: readonly ActionHelp[] = [
  { id: "shell.settings", label: "Settings...", in: ["shell"], text: "Opens Settings: how Helios looks, its keys, and each module's own settings." },
  { id: "shell.appearance", label: "Appearance", in: ["shell"], text: "Light, dark, or as the system is. Only on this computer." },
  { id: "shell.classic", label: "Switch to the classic look...", in: ["shell"], text: "Opens Settings, where you can go back to the classic look. It asks first." },
  { id: "shell.help", label: "Help", in: ["shell"], text: "Opens Help on the place you are in.", topic: "help" },
  { id: "shell.report", label: "Report a problem...", in: ["shell"], text: "Opens a form to tell the people who build Helios what went wrong. Nothing is sent until you press Send report.", topic: "report" },
  { id: "shell.update", label: [/^Restart (Helios for|to update to) .+/, "Getting the update...", "Installing the update..."], in: ["shell"], text: "A new version of Helios is ready. Restarting puts it in; it says first what it waits for." },
  { id: "shell.reports", label: "Reports from people", in: ["shell"], text: "Everyone's reports of problems, for those who answer them." },
  { id: "shell.password", label: "Change password...", in: ["shell"], text: "Changes the password of your account." },
  { id: "shell.signout", label: "Sign out", in: ["shell"], text: "Signs out of this computer. If something is still being sent, it asks first." },
  { id: "shell.forget", label: "Forget this server...", in: ["shell"], text: "Signs out and forgets which server this Helios talks to. It asks first." },
  { id: "shell.open-place", label: /^Open [A-Z0-9][^]*$/, in: ["shell"], text: "Opens this place. The key at the right goes there from anywhere." },
  { id: "shell.window", label: ["Restore", "Maximize", "Minimize", "Close"], in: ["shell"], text: "The window's own buttons." },
  { id: "shell.car-keep", label: "Keep the vault where it is", text: "The car stays switched, the vault does not: it stops waiting and stays on the vault that is open, also after a restart. Choosing the car again goes back to its vault.", topic: "cars" },
  { id: "shell.car-now", label: "Switch the vault now, closing what is open", text: "Opens the car's vault now and closes what is open in the Vault: a check in line, a plan or a question. A check in note you typed comes back when you open that line again. It still waits for files being sent or got.", topic: "cars" },
];

/** Search. */
export const SEARCH_ACTIONS: readonly ActionHelp[] = [
  { id: "search.open", label: "Open", in: ["search"], text: "Opens the result where it lives. Enter does the same.", topic: "search" },
  { id: "search.copy", label: "Copy name", in: ["search"], text: "Copies the result's name.", topic: "search" },
];

/** Words that mean the same everywhere. A place can say more with its own entry. */
export const COMMON_ACTIONS: readonly ActionHelp[] = [
  { id: "any.show-file", label: [/^Show in (File Explorer|Finder)$/], text: "Opens the folder on this computer with it selected. Nothing changes." },
  { id: "any.copy", label: [/^Copy\b/], text: "Copies it, to paste elsewhere. Nothing changes." },
  { id: "any.undo", label: ["Undo", "Undo..."], text: "Takes back what was just done. When it would reach someone else, it asks first." },
  { id: "any.open", label: "Open", text: "Opens it." },
  { id: "any.rename", label: "Rename...", text: "Gives it another name." },
  { id: "any.moveupdown", label: ["Move up", "Move down"], text: "Moves it one place up or down in the list." },
  { id: "any.duplicate", label: "Duplicate", text: "Makes a copy of it beside it." },
  { id: "any.remove", label: "Remove", text: "Takes it out of this list. Nothing on the server changes." },
  { id: "any.try-again", label: "Try again", text: "Tries the same thing once more." },
  { id: "any.look-again", label: "Look again", text: "Looks again for what changed. Nothing is sent." },
  { id: "any.details", label: "Details", text: "Shows its details at the right." },
  { id: "any.settings", label: "Settings", text: "Opens the settings of this." },
  { id: "any.export", label: "Export", text: "Saves it as a file somewhere you choose." },
  { id: "any.view", label: "View", text: "How this place shows what it holds." },
  { id: "any.home", label: "Home", text: "Goes to the start of this place." },
  { id: "any.nothing", label: "Nothing", text: "Leaves it empty." },
  { id: "any.delete", label: ["Delete...", "Delete"], text: "Deletes it. A line or a dialog asks first, and says what is lost." },
];
